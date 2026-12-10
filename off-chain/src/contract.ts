import {
  applyParamsToScript, builtinByteString, type BuiltTx, deserializeAddress,
  guard, type IFetcher, type ISubmitter, mConStr0, mConStr1, mint,
  type NetworkInput, networkConfig, output, outputReference, referenceInput,
  resolveScriptHash, spend, stringToHex, TxBuilder, type TxWallet, type UTxO,
} from "@meshsdk/core";
import { bundledBlueprint } from "./blueprint.generated.js";

export const LANGUAGE_VERSION = "V3" as const;
export type Blueprint = {
  validators: { title: string; compiledCode: string; [key: string]: unknown }[];
  [key: string]: unknown;
};
export type SeedUtxo = { txHash: string; outputIndex: number };
export type SettingsRef = { policyId: string; tokenName: string; address: string };
export type PerkProvider = IFetcher & ISubmitter;

// Public campaign manifest, never a secret. One issued ticket = one campaign
// entitlement; the issuer attests that the payment key is eligible (demo data).
export type TicketParams = {
  tokenName: string;
  seedUtxo: SeedUtxo;
  memberKeyHash: string;
  creatorAddress: string;
  settings: SettingsRef;
};
export type PerkTicket = TicketParams & { issueTxHash: string };
export type TicketScripts = {
  mintScript: string; policyId: string; redeemScript: string;
  redeemAddress: string; unit: string;
};
export const ESCROW = 5_000_000n; // creator's test lovelace; returned on claim

export function findValidator(blueprint: Blueprint, suffix: string): string {
  const validator = blueprint.validators.find(
    (v) => v.title === suffix || v.title.endsWith("." + suffix),
  );
  if (!validator) throw new Error("Validator not found: " + suffix);
  return validator.compiledCode;
}
export { bundledBlueprint };
export function hasBundledBlueprint(): boolean {
  return bundledBlueprint !== null;
}
export function getBundledValidators() {
  if (!bundledBlueprint) throw new Error("No blueprint. Run just build.");
  return {
    giftCard: findValidator(bundledBlueprint, "gift_card.mint"),
    redeem: findValidator(bundledBlueprint, "redeem.spend"),
  };
}

export function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!/^[0-9a-f]{56}$/.test(pubKeyHash)) throw new Error("A payment key address is required.");
  return pubKeyHash;
}

export function assertTestNetwork(network: NetworkInput) {
  if (networkConfig(network).networkId !== 0) throw new Error("Testnet only. Mainnet is disabled.");
}

export function getTicketScripts(ticket: TicketParams, network: NetworkInput): TicketScripts {
  assertTestNetwork(network);
  const { giftCard, redeem } = getBundledValidators();
  const nameHex = stringToHex(ticket.tokenName);
  if (!nameHex || nameHex.length > 64 ||
      !/^[0-9a-f]{56}$/.test(ticket.memberKeyHash) ||
      !/^[0-9a-f]{64}$/.test(ticket.seedUtxo.txHash) ||
      !Number.isSafeInteger(ticket.seedUtxo.outputIndex) || ticket.seedUtxo.outputIndex < 0 ||
      !ticket.creatorAddress.startsWith("addr_test1")) {
    throw new Error("Invalid ticket parameters.");
  }
  const creator = paymentKeyHash(ticket.creatorAddress);
  const mintScript = applyParamsToScript(giftCard, [
    builtinByteString(nameHex),
    outputReference(ticket.seedUtxo.txHash, ticket.seedUtxo.outputIndex),
    builtinByteString(creator),
  ], "JSON");
  const policyId = resolveScriptHash(mintScript, LANGUAGE_VERSION);
  const redeemScript = applyParamsToScript(redeem, [
    nameHex, policyId, ticket.settings.policyId, ticket.settings.tokenName,
    ticket.memberKeyHash, creator,
  ]);
  return {
    mintScript, policyId, redeemScript,
    redeemAddress: new TxBuilder({ network }).scriptAddress({ code: redeemScript, version: LANGUAGE_VERSION }),
    unit: policyId + nameHex,
  };
}

export async function findSettingsUtxo(fetcher: IFetcher, settings: SettingsRef): Promise<UTxO | undefined> {
  const utxos = await fetcher.fetchAddressUTxOs(settings.address, settings.policyId + settings.tokenName);
  return utxos.find(u => u.output.plutusData !== undefined && u.output.amount.some(a => a.unit === settings.policyId + settings.tokenName && a.quantity === "1"));
}

// Historical outputs are not proof of a live ticket. Query the current UTxO
// set, match its unique asset AND the published issue transaction.
export async function findLiveTicket(fetcher: IFetcher, network: NetworkInput, ticket: PerkTicket) {
  const scripts = getTicketScripts(ticket, network);
  const utxos = await fetcher.fetchAddressUTxOs(scripts.redeemAddress, scripts.unit);
  return utxos.find(u =>
    u.input.txHash === ticket.issueTxHash &&
    u.output.amount.some(a => a.unit === scripts.unit && a.quantity === "1"),
  );
}

export class PerkContract {
  private readonly builder: TxBuilder;
  constructor(private readonly input: {
    provider: PerkProvider; network: NetworkInput; wallet: TxWallet; settings: SettingsRef;
  }) {
    assertTestNetwork(input.network);
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
  }

  // Eligibility is a creator-attested TEST snapshot. No staking rewards are
  // queried, no delegation or user principal is moved.
  async issue(tokenName: string, memberAddress: string): Promise<{ built: BuiltTx; ticket: PerkTicket }> {
    const { wallet, settings, network } = this.input;
    if (!memberAddress.startsWith("addr_test1")) throw new Error("Member must use a testnet address.");
    const memberKeyHash = paymentKeyHash(memberAddress);
    const { utxos, changeAddress } = await this.builder.readPayer(wallet);
    const creator = paymentKeyHash(changeAddress);
    const seed = utxos.find(u => u.address === changeAddress &&
      (u.value.lovelace ?? 0n) >= ESCROW);
    if (!seed) throw new Error("Creator needs a funded testnet payment UTxO.");
    const params: TicketParams = {
      tokenName,
      seedUtxo: { txHash: seed.txHash, outputIndex: seed.outputIndex },
      memberKeyHash, creatorAddress: changeAddress, settings,
    };
    const s = getTicketScripts(params, network);
    const nameHex = stringToHex(tokenName);
    const built = await this.builder.build([
      spend.pubKey({ utxo: seed, label: "issuer seed" }),
      guard.pubKey({ keyHash: creator }),
      mint.plutus({
        script: { code: s.mintScript, version: LANGUAGE_VERSION },
        redeemer: { data: mConStr0([]) }, assets: { [nameHex]: 1n },
      }),
      output({
        address: s.redeemAddress, value: { lovelace: ESCROW, [s.unit]: 1n },
        datum: { type: "inline", data: mConStr0([memberKeyHash]) },
        label: "one-time membership ticket",
      }),
    ], { payer: wallet });
    return { built, ticket: { ...params, issueTxHash: built.txHash } };
  }

  async claim(ticket: PerkTicket): Promise<BuiltTx> {
    const { provider, wallet, network, settings } = this.input;
    if (ticket.settings.policyId !== settings.policyId ||
        ticket.settings.tokenName !== settings.tokenName || ticket.settings.address !== settings.address) {
      throw new Error("Ticket belongs to a different campaign Settings instance.");
    }
    const payer = await this.builder.readPayer(wallet);
    if (paymentKeyHash(payer.changeAddress) !== ticket.memberKeyHash) {
      throw new Error("This payment key is not eligible for this ticket.");
    }
    const live = await findLiveTicket(provider, network, ticket);
    if (!live) throw new Error("No live ticket: already claimed, or issuance not yet confirmed.");
    const settingsUtxo = await findSettingsUtxo(provider, settings);
    if (!settingsUtxo) throw new Error("Campaign Settings is not deployed on this network.");
    const s = getTicketScripts(ticket, network);
    const escrow = live.output.amount.find(a => a.unit === "lovelace");
    if (!escrow) throw new Error("Ticket deposit is missing.");
    return this.builder.build([
      spend.plutus({
        utxo: live, script: { code: s.redeemScript, version: LANGUAGE_VERSION },
        redeemer: { data: mConStr0([]) }, label: "claim ticket",
      }),
      guard.pubKey({ keyHash: ticket.memberKeyHash }),
      mint.plutus({
        script: { code: s.mintScript, version: LANGUAGE_VERSION },
        redeemer: { data: mConStr1([]) }, assets: { [stringToHex(ticket.tokenName)]: -1n },
      }),
      referenceInput({ utxo: settingsUtxo, label: "campaign settings" }),
      output({
        address: ticket.creatorAddress, value: { lovelace: BigInt(escrow.quantity) },
        datum: { type: "inline", data: s.policyId }, label: "creator escrow return",
      }),
    ], { payer: wallet });
  }
}
