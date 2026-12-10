import { cst } from "@meshsdk/core";
import { describe, expect, it, vi } from "vitest";
import { findLiveTicket, getTicketScripts, hasBundledBlueprint, getBundledValidators, type PerkTicket, type PerkProvider } from "./contract.js";
import { settingsRefFor } from "./settings.js";

const seed = { txHash: "00".repeat(32), outputIndex: 0 };
const creatorKey = "11".repeat(28), memberKey = "22".repeat(28);
const ticket: PerkTicket = {
  tokenName: "StudioPerk", seedUtxo: seed, memberKeyHash: memberKey,
  creatorAddress: cst.serializeAddress({ pubKeyHash: creatorKey }, 0),
  settings: settingsRefFor({ seedUtxo: seed, authKeyHash: creatorKey, applyDelay: 0 }, 0),
  issueTxHash: "33".repeat(32),
};

describe.runIf(hasBundledBlueprint())("Stake to Perk bindings", () => {
  it("loads the two own validators from the generated blueprint", () => {
    const v = getBundledValidators();
    expect(v.giftCard.length).toBeGreaterThan(0);
    expect(v.redeem.length).toBeGreaterThan(0);
  });
  it("binds the script to a unique seed, creator, member, and Settings instance", () => {
    const a = getTicketScripts(ticket, "preprod");
    expect(a.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(a.redeemAddress).toMatch(/^addr_test1/);
    expect(getTicketScripts({ ...ticket, memberKeyHash: "44".repeat(28) }, "preprod").redeemAddress).not.toBe(a.redeemAddress);
    expect(getTicketScripts({ ...ticket, seedUtxo: { ...seed, outputIndex: 1 } }, "preprod").policyId).not.toBe(a.policyId);
    const settings = settingsRefFor({ seedUtxo: { ...seed, outputIndex: 2 }, authKeyHash: creatorKey, applyDelay: 0 }, 0);
    expect(getTicketScripts({ ...ticket, settings }, "preprod").redeemAddress).not.toBe(a.redeemAddress);
    expect(() => getTicketScripts(ticket, "mainnet")).toThrow(/Testnet only/);
  });
  it("uses the unspent ticket, not historical transaction outputs", async () => {
    const s = getTicketScripts(ticket, "preprod");
    const fetchAddressUTxOs = vi.fn().mockResolvedValueOnce([{
      input: { txHash: ticket.issueTxHash, outputIndex: 0 },
      output: { address: s.redeemAddress, amount: [{ unit: s.unit, quantity: "1" }] },
    }]).mockResolvedValueOnce([]);
    const provider = { fetchAddressUTxOs } as unknown as PerkProvider;
    expect(await findLiveTicket(provider, "preprod", ticket)).toBeDefined();
    expect(await findLiveTicket(provider, "preprod", ticket)).toBeUndefined();
    expect(fetchAddressUTxOs).toHaveBeenCalledWith(s.redeemAddress, s.unit);
  });
});
