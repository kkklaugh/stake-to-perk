// Testnet-only deployment. The two independent signing wallets exist only in
// this process. Do not paste a mnemonic or use a personal wallet. Only public
// confirmed deployment details are written.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { output, TxBuilder, type BuiltTx } from "@meshsdk/core";
import { PerkContract, getTicketScripts, findLiveTicket, type PerkTicket } from "./contract.js";
import { launchSettings, settingsRefFor, type SettingsDeployment } from "./settings.js";
import { preprodProvider, testWallet, wait, waitForTx } from "./node.js";

async function main() {
  const path = resolve("../deployments/preprod.json");
  if (existsSync(path)) throw new Error("A Preprod deployment record already exists. Do not replace it.");
  const provider = preprodProvider();
  const network = "preprod" as const;
  const creator = await testWallet(provider), member = await testWallet(provider);
  const creatorAddress = await creator.getChangeAddress(), memberAddress = await member.getChangeAddress();
  console.log("Preprod only. Send free test ADA to the one-time creator address:");
  console.log(creatorAddress);
  console.log("Official faucet: https://docs.cardano.org/cardano-testnet/tools/faucet/");
  console.log("Waiting up to 15 minutes for confirmed tADA. No keys are persisted.");
  const deadline = Date.now() + 900_000;
  while (true) {
    try {
      const balance = (await provider.fetchAddressUTxOs(creatorAddress)).reduce((total, u) =>
        total + BigInt(u.output.amount.find(a => a.unit === "lovelace")?.quantity ?? "0"), 0n);
      if (balance >= 60_000_000n) break;
    } catch { /* not funded or provider temporarily unavailable */ }
    if (Date.now() > deadline) throw new Error("Preprod faucet funds not observed; no deployment performed.");
    await wait(6000);
  }
  console.log("Faucet funds confirmed. Preparing test collateral and member.");
  const submit = async (tx: BuiltTx) => {
    await tx.sign(); await tx.submit(); await waitForTx(provider, tx.txHash, 300_000);
    console.log("Confirmed:", tx.txHash); return tx.txHash;
  };
  await submit(await new TxBuilder({ network, provider }).build([
    output({ address: creatorAddress, value: { lovelace: 10_000_000n } }),
    output({ address: memberAddress, value: { lovelace: 10_000_000n } }),
    output({ address: memberAddress, value: { lovelace: 20_000_000n } }),
  ], { payer: creator }));
  for (let i = 0; i < 25 && (await provider.fetchAddressUTxOs(memberAddress)).length < 2; i++) await wait(2000);
  const launch = await launchSettings({ provider, network, wallet: creator, applyDelay: 0 });
  const settingsTxHash = await submit(launch.built);
  const settings = settingsRefFor(launch.deployment, 0);
  const record: { network: "preprod"; settingsDeployment: SettingsDeployment; settingsTxHash: string; settings: typeof settings; example?: { ticket: PerkTicket; policyId: string; validatorAddress: string; claimTxHash?: string } } = {
    network, settingsDeployment: launch.deployment, settingsTxHash, settings,
  };
  mkdirSync(resolve("../deployments"), { recursive: true });
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
  console.log("Settings confirmed:", settings.address, "policy:", settings.policyId);
  const issuer = new PerkContract({ provider, network, wallet: creator, settings });
  const claimant = new PerkContract({ provider, network, wallet: member, settings });
  const issued = await issuer.issue("StudioAccess", memberAddress);
  await submit(issued.built);
  const scripts = getTicketScripts(issued.ticket, network);
  record.example = { ticket: issued.ticket, policyId: scripts.policyId, validatorAddress: scripts.redeemAddress };
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
  console.log("Ticket confirmed:", scripts.redeemAddress, "policy:", scripts.policyId);
  const claim = await claimant.claim(issued.ticket);
  const claimTxHash = await submit(claim);
  for (let i = 0; i < 30 && await findLiveTicket(provider, network, issued.ticket); i++) await wait(2000);
  if (await findLiveTicket(provider, network, issued.ticket)) throw new Error("Claim confirmed but ticket consumption not yet observable.");
  record.example.claimTxHash = claimTxHash;
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n");
  console.log("One-time Preprod claim confirmed. Public deployment record:", path);
  console.log("The demonstration wallets are disposable; no recovery phrase is recorded.");
}
main().catch(error => {
  // Do not print a provider's headers or credentials in an error object.
  const message = error instanceof Error ? error.message : "Deployment failed.";
  console.error(message.replaceAll(process.env.BLOCKFROST_PROJECT_ID || "\0", "[redacted]").replaceAll(process.env.KOIOS_TOKEN || "\0", "[redacted]"));
  process.exitCode = 1;
});
