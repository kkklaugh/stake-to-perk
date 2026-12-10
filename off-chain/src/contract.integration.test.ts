import { YaciProvider, type BuiltTx } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { PerkContract, findLiveTicket, getTicketScripts, hasBundledBlueprint, ESCROW } from "./contract.js";
import { resolveDevnetNetwork, testWallet, wait, waitForTx, waitUntil } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";

const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
const adminUrl = (process.env.YACI_ADMIN_URL ?? "http://localhost:10000").trim();
const canRun = indexerUrl !== "" && hasBundledBlueprint();
const required = Boolean(process.env.CARDANO_INIT_REQUIRE_DEVNET);

if (required && !canRun) {
  it("requires a real devnet and blueprint", () => { throw new Error("Required devnet or blueprint missing."); });
}

async function submit(built: BuiltTx, provider: YaciProvider) {
  await built.sign(); await built.submit();
  await waitForTx(provider, built.txHash);
  return built.txHash;
}

(canRun ? describe : describe.skip)("Real Yaci membership claim + ContractsLibrary Settings", () => {
  it("issues to a different member, honors pause, claims once and returns the creator escrow", async () => {
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(indexerUrl)) throw new Error("Integration test only uses local Yaci.");
    const provider = new YaciProvider(indexerUrl, adminUrl);
    const creator = await testWallet(provider);
    const member = await testWallet(provider);
    const creatorAddress = await creator.getChangeAddress(), memberAddress = await member.getChangeAddress();
    expect(creatorAddress).not.toBe(memberAddress);
    for (const [address, amounts] of [[creatorAddress, ["10", "100", "100"]], [memberAddress, ["10", "100"]]] as const) {
      for (const amount of amounts) await provider.addressTopup(address, amount);
      for (let i = 0; i < 60 && (await provider.fetchAddressUTxOs(address)).length < amounts.length; i++) await wait(1000);
      expect((await provider.fetchAddressUTxOs(address)).length).toBeGreaterThanOrEqual(amounts.length);
    }
    const network = await resolveDevnetNetwork(provider);
    const input = { provider, wallet: creator, network };
    const launch = await launchSettings({ ...input, applyDelay: 0 });
    await submit(launch.built, provider);
    const settings = new ProtocolSettings({ ...input, deployment: launch.deployment });
    expect(await settings.read()).toEqual({ paused: false, pending: null });

    const issuer = new PerkContract({ ...input, settings: settings.ref });
    const claimant = new PerkContract({ provider, network, wallet: member, settings: settings.ref });
    const issued = await issuer.issue("StudioAccess", memberAddress);
    await submit(issued.built, provider);
    const ticket = issued.ticket;
    expect(await findLiveTicket(provider, network, ticket)).toBeDefined();
    // The creator is not the issued member.
    await expect(issuer.claim(ticket)).rejects.toThrow(/not eligible/);

    const setPaused = async (paused: boolean) => {
      const proposal = await settings.proposePaused(paused, undefined, 45_000);
      await submit(proposal.built, provider);
      await waitUntil(provider, proposal.applyAfter);
      await submit(await settings.apply(), provider);
      expect(await settings.read()).toEqual({ paused, pending: null });
    };
    await setPaused(true);
    await expect(claimant.claim(ticket)).rejects.toThrow();
    await setPaused(false);

    const claim = await claimant.claim(ticket);
    const hash = await submit(claim, provider);
    const outputs = await provider.fetchUTxOs(hash);
    expect(outputs.some(u => u.output.address === creatorAddress &&
      u.output.amount.some(a => a.unit === "lovelace" && a.quantity === ESCROW.toString()))).toBe(true);
    for (let i = 0; i < 30 && await findLiveTicket(provider, network, ticket); i++) await wait(1000);
    expect(await findLiveTicket(provider, network, ticket)).toBeUndefined();
    await expect(claimant.claim(ticket)).rejects.toThrow(/No live ticket/);
    console.log("Yaci real issue:", ticket.issueTxHash, "claim:", hash, "policy:", getTicketScripts(ticket, network).policyId);
  }, 600_000);
});
