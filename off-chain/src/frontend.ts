import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync as readSync, existsSync as exists } from "node:fs";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { TxBuilder, type TxWallet, type BuiltTx, type UTxO } from "@meshsdk/core";
import { preprodProvider } from "./node.js";
import { PerkContract, findLiveTicket, findSettingsUtxo, getTicketScripts, type PerkTicket, type SettingsRef } from "./contract.js";
import { decodeSettings, launchSettings, settingsRefFor, type SettingsDeployment } from "./settings.js";

const network = "preprod" as const;
const provider = preprodProvider();
const web = resolve("web");
const deploymentFile = resolve("../deployments/preprod.json");
let settings: SettingsRef | undefined;
let settingsTxHash: string | undefined;
let ticket: PerkTicket | undefined;
let claimTxHash: string | undefined;

// The public, project-owned deployment contains only script identifiers and
// chain transactions. Browser-issued test tickets are kept in this process,
// never in a key file or a public repo.
if (exists(deploymentFile)) {
  const deployed = JSON.parse(readSync(deploymentFile, "utf8")) as {
    network: string; settingsDeployment: SettingsDeployment; settingsTxHash: string;
  };
  if (deployed.network !== "preprod") throw new Error("Only Preprod deployments accepted.");
  settings = settingsRefFor(deployed.settingsDeployment, 0);
  settingsTxHash = deployed.settingsTxHash;
}

let pending: { id: string; built: BuiltTx; action: string; apply: () => void; expires: number } | undefined;
let submitting = false;
const hex = (s: unknown, max: number): s is string =>
  typeof s === "string" && s.length > 0 && s.length <= max && s.length % 2 === 0 && /^[0-9a-f]+$/i.test(s);
function redact(error: unknown) {
  let message = error instanceof Error ? error.message : "Request failed.";
  for (const value of [process.env.BLOCKFROST_PROJECT_ID, process.env.KOIOS_TOKEN]) {
    if (value) message = message.replaceAll(value, "[redacted]");
  }
  return message.slice(0, 280);
}

async function confirmedWallet(raw: unknown): Promise<{ wallet: TxWallet; address: string }> {
  if (!raw || typeof raw !== "object") throw new Error("Wallet snapshot required.");
  const w = raw as { networkId: number; changeAddress: string; utxos: string[] };
  if (w.networkId !== 0 || !hex(w.changeAddress, 256) || (parseInt(w.changeAddress.slice(0, 2), 16) & 15) !== 0) {
    throw new Error("Switch to Preprod testnet; mainnet is disabled.");
  }
  if (!Array.isArray(w.utxos) || !w.utxos.length) throw new Error("No wallet UTxOs; fund a Preprod test wallet.");
  if (w.utxos.length > 100 || !w.utxos.every(u => hex(u, 50_000))) throw new Error("Invalid or oversized demo wallet snapshot.");
  const builder = new TxBuilder({ network, provider });
  const snap = await builder.readPayer({ changeAddress: w.changeAddress, utxos: w.utxos });
  if (!snap.changeAddress.startsWith("addr_test1")) throw new Error("Not a testnet address.");

  // CIP-30 reports only network id 0 for both Preview and Preprod. Confirm
  // the exact references against the Preprod provider and use its UTxO data.
  const verified: UTxO[] = [];
  const addresses = [...new Set(snap.utxos.map(u => u.address))];
  if (addresses.length > 20 || addresses.some(a => !a.startsWith("addr_test1"))) {
    throw new Error("Use a simple Preprod test account.");
  }
  for (const address of addresses) {
    const chain = await provider.fetchAddressUTxOs(address);
    for (const u of snap.utxos.filter(v => v.address === address)) {
      const match = chain.find(v => v.input.txHash === u.txHash && v.input.outputIndex === u.outputIndex);
      if (!match) throw new Error("Wallet UTxOs not found on Preprod. Check network or refresh after confirmation.");
      verified.push(match);
    }
  }
  const wallet: TxWallet = {
    async getNetworkId() { return 0; },
    async getChangeAddress() { return snap.changeAddress; },
    async getUtxos() { return verified; },
  };
  return { wallet, address: snap.changeAddress };
}

async function state() {
  const snapshot: Record<string, unknown> = { network, settings, settingsTxHash, ticket, claimTxHash,
    settingsStatus: "missing", ticketLive: false, claimed: false, paused: false };
  if (settings) {
    try {
      const utxo = await findSettingsUtxo(provider, settings);
      if (utxo?.output.plutusData) {
        snapshot.settingsStatus = "live";
        snapshot.paused = decodeSettings(utxo.output.plutusData).state.paused;
      } else snapshot.settingsStatus = "pending";
    } catch { snapshot.settingsStatus = "unavailable"; }
  }
  if (ticket) {
    const scripts = getTicketScripts(ticket, network);
    snapshot.policyId = scripts.policyId;
    snapshot.validatorAddress = scripts.redeemAddress;
    try {
      snapshot.ticketLive = Boolean(await findLiveTicket(provider, network, ticket));
      if (claimTxHash && !snapshot.ticketLive) {
        snapshot.claimed = (await provider.fetchUTxOs(claimTxHash)).length > 0;
      }
    } catch { /* unavailable is not evidence of a confirmed claim */ }
  }
  return snapshot;
}

async function build(body: Record<string, unknown>) {
  if (submitting) throw new Error("A previous transaction is being submitted.");
  pending = undefined;
  const { wallet, address } = await confirmedWallet(body.wallet);
  const action = body.action;
  let built: BuiltTx, apply: () => void, summary: string;
  if (action === "initialize") {
    if (settings) throw new Error("A campaign Settings instance is already selected.");
    const launch = await launchSettings({ wallet, provider, network, applyDelay: 0 });
    built = launch.built;
    const ref = settingsRefFor(launch.deployment, 0);
    apply = () => { settings = ref; settingsTxHash = built.txHash; };
    summary = "Launch the ContractsLibrary Settings NFT on Preprod. Admin: this test wallet.";
  } else if (action === "issue") {
    if (!settings || !await findSettingsUtxo(provider, settings)) throw new Error("Wait for campaign Settings confirmation first.");
    if (ticket) throw new Error("One ticket per demo campaign. This session cannot reissue.");
    if (body.attest !== true) throw new Error("Confirm the demo membership snapshot first.");
    const memberAddress = typeof body.memberAddress === "string" && body.memberAddress.trim() ? body.memberAddress.trim() : address;
    const issuer = new PerkContract({ provider, network, wallet, settings });
    const issued = await issuer.issue("StudioAccess", memberAddress);
    built = issued.built;
    apply = () => { ticket = issued.ticket; };
    summary = "Creator locks 5 tADA in a unique ticket for the attested member. The deposit returns to the creator on claim.";
  } else if (action === "claim") {
    if (!settings || !ticket || claimTxHash) throw new Error("No unclaimed demo ticket in this session.");
    built = await new PerkContract({ provider, network, wallet, settings }).claim(ticket);
    apply = () => { claimTxHash = built.txHash; };
    summary = "Burn one pass and return exactly its 5 tADA escrow to the creator. The member pays testnet fees; no staking/principal transfer.";
  } else throw new Error("Unknown action.");
  const id = randomUUID();
  pending = { id, built, action: action as string, apply, expires: Date.now() + 300_000 };
  return { id, tx: built.tx, txHash: built.txHash, fee: built.fee.toString(), action, summary };
}

async function submit(body: Record<string, unknown>) {
  const tx = pending;
  if (!tx || tx.id !== body.id || tx.expires < Date.now() || submitting) throw new Error("Preview expired. Build a fresh one.");
  if (!hex(body.witness, 100_000)) throw new Error("Invalid wallet witness.");
  submitting = true;
  try {
    await tx.built.addWitnesses(body.witness);
    await tx.built.submit();
    tx.apply();
    pending = undefined;
    return { txHash: tx.built.txHash };
  } finally { submitting = false; }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 2_000_000) throw new Error("Request too large.");
    chunks.push(chunk);
  }
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("JSON object required.");
  return parsed;
}
const mime: Record<string, string> = { "/": "text/html", "/style.css": "text/css", "/app.mjs": "text/javascript", "/wallet.mjs": "text/javascript" };
function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(value));
}
const server = createServer(async (req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'self'; connect-src 'self'; script-src 'self' chrome-extension: moz-extension:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
  try {
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/api/state") return json(res, await state());
    if (req.method === "POST") {
      if (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return json(res, { error: "Cross-origin request refused." }, 403);
      if (url.pathname === "/api/build") return json(res, await build(await readJson(req)));
      if (url.pathname === "/api/submit") return json(res, await submit(await readJson(req)));
    }
    if (req.method === "GET" && mime[url.pathname]) {
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      res.writeHead(200, { "Content-Type": mime[url.pathname] + "; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(await readFile(resolve(web, file)));
    }
    return json(res, { error: "Not found." }, 404);
  } catch (error) {
    return json(res, { error: redact(error) }, 400);
  }
});
const host = process.env.FRONTEND_HOST || "127.0.0.1";
const port = Number(process.env.FRONTEND_PORT || 4173);
server.listen(port, host, () => console.log("Stake to Perk • Preprod testnet only • http://" + host + ":" + port));
