// One-time disposable wallets, preprod only; no seed or key is written.
// Public confirmations are recorded immediately. Pending historical/reward
// data is never simulated on Preprod.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { output, spend, TxBuilder, type BuiltTx, type MeshWallet } from "@meshsdk/core";
import { paymentKeyHash, findSettingsUtxo } from "./contract.js";
import { Subscription, stakeIdentity, stakeStatus, planState, getPlanScripts } from "./subscription.js";
import { PreprodHistory, assess, type Assessment } from "./snapshot.js";
import { preprodProvider, testWallet, wait, waitForTx } from "./node.js";
import { launchSettings, settingsRefFor } from "./settings.js";

async function main(){
 const path=resolve("../deployments/preprod-subscription.json");
 if(existsSync(path))throw Error("Public subscription evidence already exists; do not overwrite it.");
 const provider=preprodProvider(),network="preprod" as const,history=new PreprodHistory(process.env.KOIOS_TOKEN||undefined);
 const creator=await testWallet(provider),member=await testWallet(provider);
 const creatorAddress=await creator.getChangeAddress(),memberAddress=await member.getChangeAddress();
 const id=stakeIdentity(creatorAddress),memberKey=paymentKeyHash(memberAddress);
 const defaultFaucet="addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw";
 const returnAddress=process.env.PREPROD_RETURN_ADDRESS?.trim()||defaultFaucet;
 if(!returnAddress.startsWith("addr_test1"))throw Error("Return address must be a Preprod testnet key address.");
 paymentKeyHash(returnAddress);
 const minutes=Number(process.env.PREPROD_FUNDING_WAIT_MINUTES||15);
 if(!Number.isSafeInteger(minutes)||minutes<1||minutes>30)throw Error("Funding wait must be 1–30 minutes.");
 console.log("Preprod disposable creator test address (free faucet or explicitly authorized independent test wallet):\n"+creatorAddress);
 console.log("Waiting up to "+minutes+" minutes for test ADA; no keys persisted. Unused funds return to the declared testnet source.");
 const deadline=Date.now()+minutes*60_000;
 let fundingInputTxs:string[]=[];
 while(true){
  try{const incoming=await provider.fetchAddressUTxOs(creatorAddress);const balance=incoming.reduce((n,u)=>n+BigInt(u.output.amount.find(a=>a.unit==="lovelace")?.quantity??0),0n);if(balance>=60_000_000n){fundingInputTxs=[...new Set(incoming.map(u=>u.input.txHash))];break;}}catch{}
  if(Date.now()>deadline)throw Error("Faucet funds not confirmed; no deployment.");
  await wait(6000);
 }
 const submit=async(built:BuiltTx,wallet:MeshWallet,label:string)=>{
  await built.sign({signers:wallet,partial:false});await built.submit();await waitForTx(provider,built.txHash,300_000);
  console.log(label+": "+built.txHash);return built.txHash;
 };
 const record:Record<string,unknown>={network,stage:"funded",snapshotSource:"preprod-koios-history",memberPaymentKey:memberKey,creatorPaymentKey:id.creator,creatorStakeKey:id.stake,creatorStakeAddress:id.rewardAddress,fundingInputTxs,unusedTestAdaReturnAddress:returnAddress};
 mkdirSync(resolve("../deployments"),{recursive:true});
 writeFileSync(path,JSON.stringify(record,null,2)+"\n",{flag:"wx"});
 const save=()=>writeFileSync(path,JSON.stringify(record,null,2)+"\n");
 const prep=await new TxBuilder({network,provider}).build([
  output({address:creatorAddress,value:{lovelace:10_000_000n}}),
  output({address:memberAddress,value:{lovelace:10_000_000n}}),
  output({address:memberAddress,value:{lovelace:30_000_000n}}),
 ],{payer:creator});
 record.fundingTx=await submit(prep,creator,"funding split");save();
 for(let i=0;i<30&&(await provider.fetchAddressUTxOs(memberAddress)).length<2;i++)await wait(2000);
 const creatorSub=new Subscription({provider,network,wallet:creator}),memberSub=new Subscription({provider,network,wallet:member});
 const pool=await history.latestPool();
 record.stakeRegistrationDelegationTx=await submit(await creatorSub.registerAndDelegate(pool),creator,"stake registration + pool + vote delegation");
 record.stakePool=pool;record.stage="stake-certificate-confirmed";save();
 for(let i=0;i<45;i++){const s=await stakeStatus(provider,id.stake);if(s.known&&s.registered&&s.pool){record.stakeStatus=s;break;}await wait(2000);}
 if(!record.stakeStatus)throw Error("Delegation certificate confirmed, but provider account view is not yet confirmed. Cannot publish plan.");
 const launch=await launchSettings({provider,network,wallet:creator,applyDelay:0});
 record.settingsTx=await submit(launch.built,creator,"ContractsLibrary Settings");
 record.settingsDeployment=launch.deployment;save();
 const settings=settingsRefFor(launch.deployment,0);
 const first=(await history.tip()).height+8;
 const terms={minimum:"5000000",firstHeight:first,periodBlocks:12,periods:2};
 const pub=await creatorSub.publish(terms,settings);
 await submit(pub.built,creator,"immutable subscription plan");
 const plan=pub.plan,scripts=getPlanScripts(plan,network);
 record.plan=plan;record.planPolicyId=scripts.policyId;record.membershipAddress=scripts.stateAddress;
 record.stage="plan-published";save();
 const join=await memberSub.join(plan,8_000_000n);
 record.hybridAddress=join.address;
 record.joinTx=await submit(join.built,member,"member joins hybrid address (8 tADA)");
 record.stage="joined";save();
 let result:Assessment={status:"pending",reason:"Opening block not reached."};
 try{
  const until=Date.now()+360_000;
  while(Date.now()<until){
   result=await assess(terms,0,join.address,history);
   if(result.status!=="pending")break;
   await wait(8000);
  }
  record.period0=result;save();
  if(result.status==="eligible"){
   const grant=await creatorSub.grant(plan,memberKey,0,history);
   record.grantTx=await submit(grant.built,creator,"historical snapshot entitlement grant");save();
   const claim=await memberSub.redeem(plan,0);
   record.redeemTx=await submit(claim,member,"one-time period redemption");
   record.stage="redeemed";save();
  }else console.log("Period 0: "+result.status+"; no entitlement fabricated.");
 }catch(error){
  let message=error instanceof Error?error.message:"Entitlement path not confirmed.";
  for(const key of [process.env.BLOCKFROST_PROJECT_ID,process.env.KOIOS_TOKEN])if(key)message=message.replaceAll(key,"[redacted]");
  record.entitlementError=message;save();
  console.log("Entitlement stage incomplete; continuing principal exit.");
 }finally{
  const exit=await memberSub.exitAll(plan);
  record.exitTx=await submit(exit.built,member,"member-only principal withdrawal");
  record.principal=exit.principal;record.exitFee=exit.built.fee.toString();
  const remaining=await provider.fetchAddressUTxOs(join.address);
  record.hybridEmptyAfterExit=remaining.length===0;
  record.stage="principal-return-confirmed";save();
 }
 // Do not wait for real epochs or invent renewal. Verify the next real
 // subscription block if already available; otherwise label pending.
 record.period1=await assess(terms,1,join.address,history);
 const reward=await stakeStatus(provider,id.stake);
 record.rewardStatus=reward;
 if(reward.known&&reward.availableRewards&&BigInt(reward.availableRewards)>0n){
  record.rewardWithdrawalTx=await submit(await creatorSub.rewards(plan),creator,"test reward withdrawal");
 }else record.rewardWithdrawal="pending: no confirmed withdrawable rewards; no epoch waited";
 save();
 console.log("Recorded evidence:",path);
 // Return disposable test change to the declared Preprod funding source; registry and
 // registration deposits remain as published testnet evidence.

 const returned:string[]=[];
 for(const [wallet,address] of [[creator,creatorAddress],[member,memberAddress]] as const){
  try{
   const u=await provider.fetchAddressUTxOs(address);
   if(!u.length)continue;
   const sweep=await new TxBuilder({network,provider}).build(u.map(x=>spend.pubKey({utxo:x})),{payer:{changeAddress:returnAddress,utxos:[]}});
   returned.push(await submit(sweep,wallet,"unused tADA returned to declared testnet source"));
  }catch{console.log("Unused test fund return not confirmed; core deployment evidence retained.");}
 }
 record.unusedTestAdaReturnTxs=returned;save();
}
main().catch(error=>{
 let msg=error instanceof Error?error.message:"Preprod deployment failed.";
 for(const key of [process.env.BLOCKFROST_PROJECT_ID,process.env.KOIOS_TOKEN])if(key)msg=msg.replaceAll(key,"[redacted]");
 console.error(msg);process.exitCode=1;
});
