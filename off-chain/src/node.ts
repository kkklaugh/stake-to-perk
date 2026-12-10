import { existsSync } from "node:fs";
import { config as loadDotenv } from "dotenv";
import { BlockfrostProvider, customNetwork, KoiosProvider, MeshWallet, type NetworkInput, YaciProvider } from "@meshsdk/core";
import type { PerkProvider } from "./contract.js";
import { chainTime } from "./settings.js";

export type ChainProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

// Secrets are read only from this project's ignored local files or process env.
// Neither a wallet seed nor a provider key is logged or embedded in web assets.
export function loadLocalEnv() {
  for (const path of ["../.env.local", ".env.local"]) {
    if (existsSync(path)) loadDotenv({ path, override: false });
  }
}

export function preprodProvider(): BlockfrostProvider | KoiosProvider {
  loadLocalEnv();
  const projectId = (process.env.BLOCKFROST_PROJECT_ID ?? "").trim();
  if (projectId) {
    if (!projectId.startsWith("preprod")) throw new Error("Use a preprod Blockfrost project ID only.");
    return new BlockfrostProvider(projectId);
  }
  // Koios offers anonymous preprod reads/submission with rate limits. An
  // external free token is supported and stays in the server process.
  const token = (process.env.KOIOS_TOKEN ?? "").trim();
  // The 2.0.1 runtime supports an omitted token (no Authorization header), although the type declares string.
  return new KoiosProvider("preprod", token || (undefined as unknown as string));
}

export async function resolveDevnetNetwork(provider: YaciProvider): Promise<NetworkInput> {
  let slotLengthMs = 1000, epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch { /* indexer may not implement /genesis */ }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot), time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) throw new Error("No local chain tip.");
  return customNetwork({ name: "devnet", magic, systemStart: time * 1000 - slot * slotLengthMs, slotLengthMs, epochLength });
}

// Fresh throwaway wallet, only in process memory. Never read a mnemonic from the
// user or write one to disk. Always networkId 0; callers supply devnet/preprod.
export async function testWallet(provider: ChainProvider): Promise<MeshWallet> {
  const brewed = MeshWallet.brew();
  const words = Array.isArray(brewed) ? brewed : String(brewed).split(" ");
  const wallet = new MeshWallet({ networkId: 0, fetcher: provider, submitter: provider, key: { type: "mnemonic", words } });
  await wallet.init();
  return wallet;
}

export const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export async function waitForTx(provider: PerkProvider, txHash: string, timeoutMs = 180_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { if ((await provider.fetchUTxOs(txHash)).length > 0) return; } catch { /* not indexed yet */ }
    await wait(2000);
  }
  throw new Error("Transaction not confirmed yet: " + txHash);
}
export async function waitUntil(provider: PerkProvider, time: number, timeoutMs = 600_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("Chain time did not advance.");
    await wait(2000);
  }
}
