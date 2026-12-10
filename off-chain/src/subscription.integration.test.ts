import { readFileSync } from "node:fs";
import { join as joinPath } from "node:path";
import { YaciProvider, resolvePoolId, type BuiltTx, type UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";
import { assertTestNetwork, paymentKeyHash, hasBundledBlueprint } from "./contract.js";
import { Subscription, hybridAddress, stakeIdentity, stakeStatus, planState, getPlanScripts } from "./subscription.js";
import { FixtureHistory, assess, retainedEpochSnapshots, type HistoryEvent, type EntryOutput } from "./snapshot.js";
import { resolveDevnetNetwork, testWallet, wait, waitForTx, waitUntil } from "./node.js";
import { launchSettings, ProtocolSettings } from "./settings.js";
const indexer=(process.env.INDEXER_URL??"").trim();
const admin=(process.env.YACI_ADMIN_URL??"http://localhost:10000").trim();
const canRun=indexer!==""&&hasBundledBlueprint();
if(process.env.CARDANO_INIT_REQUIRE_DEVNET&&!canRun)it("requires real devnet",()=>{throw Error("Missing devnet or blueprint.");});

async function until<T>(read:()=>Promise<T>,ok:(x:T)=>boolean,tries=45){
 let error:unknown; for(let i=0;i<tries;i++){try{const x=await read();if(ok(x))return x;}catch(e){error=e;} await wait(1000);}
 throw Error("Expected devnet state not observed. "+(error instanceof Error?error.message:""));
}
(canRun?describe:describe.skip)("Real Yaci dual-credential principal + finite subscription",()=>{
 it("registers/delegates, publishes, joins, grants and redeems once, exits under paused Settings, and does not renew",async()=>{
  if(!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(indexer))throw Error("Only local Yaci is supported.");
  const provider=new YaciProvider(indexer,admin),network=await resolveDevnetNetwork(provider);
  assertTestNetwork(network);
  const creator=await testWallet(provider),member=await testWallet(provider);
  const creatorAddress=await creator.getChangeAddress(), memberAddress=await member.getChangeAddress();
  const id=stakeIdentity(creatorAddress),memberKey=paymentKeyHash(memberAddress);
  const creatorSub=new Subscription({provider,network,wallet:creator}), memberSub=new Subscription({provider,network,wallet:member});
  for(const [address,amounts] of [[creatorAddress,["10","100","100"]],[memberAddress,["10","100"]]] as const){
    for(const amount of amounts)await provider.addressTopup(address,amount);
    await until(()=>provider.fetchAddressUTxOs(address),u=>u.length>=amounts.length);
  }
  const submit=async(tx:BuiltTx,signer?:typeof member)=>{
    if(signer)await tx.sign({signers:signer,partial:false}); else await tx.sign();
    await tx.submit(); await waitForTx(provider,tx.txHash); console.log("Confirmed local tx",tx.txHash); return tx.txHash;
  };
  let pools:unknown[]=[];
  try{const p=await provider.get("pools");if(Array.isArray(p))pools=p;}catch{}
  const latest=await provider.get("blocks/latest");
  let pool=[...pools,latest.slot_leader].map(p=>typeof p==="string"?p:(p as any)?.pool_id??(p as any)?.pool).find(p=>typeof p==="string"&&p.startsWith("pool1"));
  // Yaci's Blockfrost pool endpoint may omit the bootstrapped pool. Its own
  // public Shelley genesis explicitly registers it; never read private keys.
  if(!pool&&process.env.YACI_CLI_HOME){
   const genesis=JSON.parse(readFileSync(joinPath(process.env.YACI_CLI_HOME,"local-clusters/default/node/genesis/shelley-genesis.json"),"utf8"));
   const hash=Object.keys(genesis.staking?.pools??{}).find(h=>/^[0-9a-f]{56}$/.test(h));
   if(hash)pool=resolvePoolId(hash);
  }
  if(!pool)throw Error("No registered local pool from indexer or public genesis.");
  const delegationTx=await submit(await creatorSub.registerAndDelegate(pool));
  await until(()=>stakeStatus(provider,id.stake),s=>s.known&&s.registered&&!!s.pool);
  const settingsLaunch=await launchSettings({provider,network,wallet:creator,applyDelay:0});
  await submit(settingsLaunch.built);
  const settings=new ProtocolSettings({provider,network,wallet:creator,deployment:settingsLaunch.deployment});
  expect((await settings.read()).paused).toBe(false);
  const terms={minimum:"5000000",firstHeight:100,periodBlocks:10,periods:2};
  const pub=await creatorSub.publish(terms,settings.ref);
  await submit(pub.built);
  const plan=pub.plan,scripts=getPlanScripts(plan,network);
  await until(()=>planState(provider,network,plan),x=>x.state.entitlements.length===0);
  const join=await memberSub.join(plan,8_000_000n);
  expect(join.address).toBe(hybridAddress(memberKey,id.stake));
  const joinHash=await submit(join.built,member);
  const live=await until(()=>provider.fetchAddressUTxOs(join.address),u=>u.some(x=>x.input.txHash===joinHash));
  expect(live.reduce((n,u)=>n+BigInt(u.output.amount.find(a=>a.unit==="lovelace")?.quantity??"0"),0n)).toBe(8_000_000n);
  // Real transaction references/values; heights and epochs below deliberately
  // form a deterministic subscription fixture, not claimed devnet history.
  const outputs:EntryOutput[]=live.map(u=>({txHash:u.input.txHash,outputIndex:u.input.outputIndex,address:join.address,lovelace:u.output.amount.find(a=>a.unit==="lovelace")!.quantity}));
  const joinEvent:HistoryEvent={txHash:joinHash,height:95,index:0,inputs:[],outputs};
  const points=[{height:100,hash:"ab".repeat(32),epoch:42,slot:1000},{height:110,hash:"cd".repeat(32),epoch:43,slot:1100}];
  const source=new FixtureHistory(points,[joinEvent]);
  expect(await assess(terms,0,join.address,source)).toMatchObject({status:"eligible"});
  const low=new FixtureHistory(points,[{...joinEvent,outputs:outputs.map(o=>({...o,lovelace:"4000000"}))}]);
  await expect(creatorSub.grant(plan,memberKey,0,low)).rejects.toThrow(/below-minimum/);
  await expect(memberSub.grant(plan,memberKey,0,source)).rejects.toThrow(/Only the plan creator/);
  const granted=await creatorSub.grant(plan,memberKey,0,source);
  const grantHash=await submit(granted.built);
  await until(()=>planState(provider,network,plan),x=>x.state.entitlements.length===1);
  await expect(creatorSub.grant(plan,memberKey,0,source)).rejects.toThrow(/already granted/);
  const claimHash=await submit(await memberSub.redeem(plan,0),member);
  await until(()=>planState(provider,network,plan),x=>x.state.entitlements[0]?.redeemed===true);
  await expect(memberSub.redeem(plan,0)).rejects.toThrow(/already redeemed/);
  const proposal=await settings.proposePaused(true,undefined,45_000);
  await submit(proposal.built);await waitUntil(provider,proposal.applyAfter);await submit(await settings.apply());
  await until(()=>settings.read(),s=>s.paused===true);
  await expect(creatorSub.grant(plan,memberKey,1,source)).rejects.toThrow();
  // The creator's stake key does not control the member's principal.
  await expect(creatorSub.exitAll(plan,live)).rejects.toThrow(/exact hybrid/);
  await expect(memberSub.rewards(plan)).rejects.toThrow(/Only the plan stake key/);
  const out=await memberSub.exitAll(plan);
  expect(out.principal).toBe("8000000");
  const exitHash=await submit(out.built,member);
  const returned=await provider.fetchUTxOs(exitHash);
  expect(returned.filter(u=>u.output.address===memberAddress).reduce((n,u)=>n+BigInt(u.output.amount.find(a=>a.unit==="lovelace")?.quantity??"0"),0n)).toBe(8_000_000n-out.built.fee);
  await until(()=>provider.fetchAddressUTxOs(join.address),u=>u.length===0);
  const exitEvent:HistoryEvent={txHash:exitHash,height:105,index:0,inputs:outputs,outputs:[]};
  const after=new FixtureHistory(points,[joinEvent,exitEvent]);
  expect(await assess(terms,0,join.address,after)).toMatchObject({status:"eligible"});
  expect(await assess(terms,1,join.address,after)).toMatchObject({status:"below-minimum"});
  await expect(creatorSub.grant(plan,memberKey,1,after)).rejects.toThrow(/below-minimum/);
  expect(retainedEpochSnapshots([{epoch:42,lovelace:"8000000"},{epoch:43,lovelace:"0"}],42).length).toBe(1);
  console.log("Yaci delegation",delegationTx,"plan",pub.plan.publicationTxHash,"join",joinHash,"grant",grantHash,"redeem",claimHash,"exit",exitHash,"policy",scripts.policyId);
 },600_000);
});
