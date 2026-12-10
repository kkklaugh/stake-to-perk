import { describe, expect, it, vi } from "vitest";
import { discoverWallets, paymentKeyFromHex, WalletSession } from "../web/wallet.mjs";

const address = "60" + "12".repeat(28);
const api = (network = 0, utxos: string[] | null = ["abcd"], addr = address) => ({
  getNetworkId: vi.fn().mockResolvedValue(network),
  getChangeAddress: vi.fn().mockResolvedValue(addr),
  getUtxos: vi.fn().mockResolvedValue(utxos),
  signTx: vi.fn().mockResolvedValue("witness"),
});
const injected = (wallet: ReturnType<typeof api>) => ({ typhoncip30: { name: "Typhon", enable: vi.fn().mockResolvedValue(wallet) } });

describe("CIP-30 connect and preview", () => {
  it("connects to testnet and reads public data without signing", async () => {
    const w = api(), s = new WalletSession();
    expect(discoverWallets(injected(w))).toEqual([{ id: "typhoncip30", name: "Typhon" }]);
    expect((await s.connect(injected(w), "typhoncip30")).state).toBe("connected");
    expect((await s.snapshot()).changeAddress).toBe(address);
    expect(paymentKeyFromHex(address)).toBe("12".repeat(28));
    expect(w.signTx).not.toHaveBeenCalled();
  });
  it("handles connection refusal without retaining a session", async () => {
    const s = new WalletSession();
    const wallets = { typhoncip30: { enable: vi.fn().mockRejectedValue({ code: -3 }) } };
    expect((await s.connect(wallets, "typhoncip30")).state).toBe("denied");
    expect(s.current).toBeNull();
  });
  it("rejects mainnet before reading UTxOs", async () => {
    const w = api(1), s = new WalletSession();
    expect((await s.connect(injected(w), "typhoncip30")).state).toBe("wrong-network");
    expect(w.getUtxos).not.toHaveBeenCalled();
  });
  it("shows empty wallets and does not build a transaction", async () => {
    const s = new WalletSession();
    expect((await s.connect(injected(api(0, null)), "typhoncip30")).state).toBe("empty");
    await expect(s.snapshot()).rejects.toThrow(/No test UTxOs/);
    expect((await s.snapshot({allowEmpty:true})).utxos).toEqual([]); // hybrid exit discovery is independent
  });
  it("clears stale state on account switch and reconnects freshly", async () => {
    const w = api(), s = new WalletSession();
    await s.connect(injected(w), "typhoncip30");
    w.getChangeAddress.mockResolvedValue("60" + "23".repeat(28));
    await expect(s.snapshot()).rejects.toThrow(/Reconnect/);
    expect(s.current).toBeNull();
    expect((await s.connect(injected(w), "typhoncip30")).state).toBe("connected");
    s.disconnect();
    expect(s.current).toBeNull();
  });
  it("does not accept a connection resolving after disconnect", async () => {
    const s = new WalletSession();
    let finish!: (v: ReturnType<typeof api>) => void;
    const waiting = s.connect({ wallet: { enable: () => new Promise(resolve => { finish = resolve; }) } }, "wallet");
    s.disconnect(); finish(api());
    expect((await waiting).state).toBe("cancelled");
    expect(s.current).toBeNull();
  });
});
