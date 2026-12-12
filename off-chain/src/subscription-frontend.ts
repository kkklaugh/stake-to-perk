import {createServer,type IncomingMessage,type ServerResponse} from "node:http";
import {readFile} from "node:fs/promises";
import {existsSync,readFileSync} from "node:fs";
import {resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {TxBuilder,type BuiltTx,type TxWallet,type UTxO} from "@meshsdk/core";
import {preprodProvider} from "./node.js";
import {paymentKeyHash,findSettingsUtxo,type SettingsRef} from "./contract.js";
import {Subscription,hybridAddress,stakeStatus,stakeIdentity,planState,getPlanScripts,type PlanManifest} from "./subscription.js";
import {PreprodHistory,assess} from "./snapshot.js";
import {publicPlans} from "./public-plans.js";
import {launchSettings,settingsRefFor,decodeSettings,ProtocolSettings,type SettingsDeployment} from "./settings.js";

const network="preprod" as const,provider=preprodProvider(),history=new PreprodHistory(process.env.KOIOS_TOKEN||undefined);
const web=resolve("web-subscription");
const previewOnly=process.env.PREVIEW_ONLY==="1";
const file=resolve("../deployments/preprod-subscription.json");
const evidence=existsSync(file)?JSON.parse(readFileSync(file,"utf8")):null;
if(evidence&&evidence.network!==network)throw Error("Only Preprod evidence allowed.");
const publishedPlan:PlanManifest|undefined=evidence?.plan;

let plan:PlanManifest|undefined=publishedPlan;
let settingsDeployment:SettingsDeployment|undefined=evidence?.settingsDeployment;
let settings:SettingsRef|undefined=settingsDeployment?settingsRefFor(settingsDeployment,0):undefined;
let settingsTx:string|undefined=evidence?.settingsTx;
let latestTx:string|undefined;
let pending:{id:string;built:BuiltTx;apply:()=>void;expires:number}|undefined;
let submitting=false;
const hex=(x:unknown,max:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&x.length%2===0&&/^[a-f0-9]+$/i.test(x);
function safe(e:unknown){
 let m=e instanceof Error?e.message:"Request failed";
 for(const v of [process.env.BLOCKFROST_PROJECT_ID,process.env.KOIOS_TOKEN])if(v)m=m.replaceAll(v,"[redacted]");
 return m.slice(0,280);
}
// Browser wallet inputs are public CIP-30 data, not keys. For exit, do not
// require ordinary wallet UTxOs or creator/indexer eligibility. Only the
// exact hybrid UTxOs confirmed by the Preprod provider are used by exitAll.
async function walletView(raw:unknown,exit=false,allowEmpty=false){
 const w=raw as {networkId:number;changeAddress:string;utxos:string[]};
 if(!w||w.networkId!==0||!hex(w.changeAddress,256)||(parseInt(w.changeAddress.slice(0,2),16)&15)!==0)throw Error("Switch to an independent Preprod test wallet. Mainnet is disabled.");
 if(!Array.isArray(w.utxos)||w.utxos.length>100||!w.utxos.every(u=>hex(u,50000)))throw Error("Invalid wallet snapshot.");
 if(!exit&&!allowEmpty&&w.utxos.length===0)throw Error("Ordinary wallet fee/collateral UTxOs required.");
 const snap=await new TxBuilder({network,provider}).readPayer({changeAddress:w.changeAddress,utxos:exit?[]:w.utxos});
 if(!snap.changeAddress.startsWith("addr_test1"))throw Error("Testnet address required.");
 const verified:UTxO[]=[];
 const addresses=[...new Set(snap.utxos.map(u=>u.address))];
 if(addresses.length>20||addresses.some(a=>!a.startsWith("addr_test1")))throw Error("Use a simple test account.");
 for(const a of addresses){
  const chain=await provider.fetchAddressUTxOs(a);
  for(const u of snap.utxos.filter(x=>x.address===a)){
   const found=chain.find(x=>x.input.txHash===u.txHash&&x.input.outputIndex===u.outputIndex);
   if(!found)throw Error("Wallet UTxOs not confirmed on Preprod. Switch network or refresh.");
   verified.push(found);
  }
 }
 const wallet:TxWallet={getNetworkId:async()=>0,getChangeAddress:async()=>snap.changeAddress,getUtxos:async()=>verified};
 return {wallet,address:snap.changeAddress,payment:paymentKeyHash(snap.changeAddress),verified:verified.length>0};
}
async function state(){
 const out:Record<string,unknown>={network,previewOnly,settings,settingsTx,plan,latestTx,evidence,settingsStatus:"missing",paused:null,registry:null,tip:null};
 try{out.tip=await history.tip();}catch{}
 if(settings)try{const u=await findSettingsUtxo(provider,settings);if(u?.output.plutusData){out.settingsStatus="live";const s=decodeSettings(u.output.plutusData).state;out.paused=s.paused;out.pendingSettings=s.pending;}else out.settingsStatus="pending";}catch{out.settingsStatus="unavailable";}
 if(plan){
  out.scripts=getPlanScripts(plan,network);
  out.stakeStatus=await stakeStatus(provider,plan.terms.stake);
  try{out.registry=(await planState(provider,network,plan)).state;}catch{}
 }
 return out;
}
async function member(body:Record<string,unknown>){
 const w=await walletView(body.wallet,false,true);
 let ownStake=null;try{ownStake=await stakeStatus(provider,stakeIdentity(w.address).stake);}catch{}
 if(!plan)return {address:w.address,payment:w.payment,verified:w.verified,ownStake};
 const hybrid=hybridAddress(w.payment,plan.terms.stake),period=Number(body.period);
 let current:string|null=null;
 try{const u=await provider.fetchAddressUTxOs(hybrid);current=u.reduce((n,x)=>n+BigInt(x.output.amount.find(a=>a.unit==="lovelace")?.quantity??0),0n).toString();}catch{}
 const eligibility=await assess(plan.terms,period,hybrid,history);
 return {address:w.address,payment:w.payment,verified:w.verified||Boolean(current&&BigInt(current)>0n),ownStake,hybrid,current,eligibility,
  rights:{principalPaymentKey:w.payment,delegationRewardsStakeKey:plan.terms.stake,governance:"stake credential controls applicable voting delegation; payment key controls UTxOs"}};
}
const whole=(x:unknown,max:number)=>{const v=Number(x);if(!Number.isSafeInteger(v)||v<1||v>max)throw Error("Invalid whole number.");return v;};
async function build(body:Record<string,unknown>){
 if(submitting)throw Error("Submission in progress.");pending=undefined;
 const action=String(body.action),w=await walletView(body.wallet,action==="exit");
 const sub=new Subscription({provider,network,wallet:w.wallet});
 let built:BuiltTx,apply=()=>{},summary="";
 if(action==="register"||action==="delegate"){
  const pool=await history.latestPool();
  built=action==="register"?await sub.registerAndDelegate(pool):await sub.delegate(pool);
  summary="Creator's dedicated stake credential → register/delegate to observed Preprod pool "+pool+"; voting delegation: Always Abstain.";
 }else if(action==="settings"){
  if(settings)throw Error("Settings already selected; initialize a new session first.");
  const launch=await launchSettings({provider,network,wallet:w.wallet,applyDelay:0});
  built=launch.built;apply=()=>{settingsDeployment=launch.deployment;settings=settingsRefFor(launch.deployment,0);settingsTx=built.txHash;};
  summary="Publish real ContractsLibrary Settings. It gates entitlement grants/redemption only, never principal return.";
 }else if(action==="publish"){
  if(!settings||plan)throw Error("Confirm Settings and use an empty plan session.");
  const tip=await history.tip();
  const terms={minimum:(BigInt(whole(body.minAda,1000000))*1_000_000n).toString(),firstHeight:tip.height+Math.max(6,whole(body.startIn,10000)),periodBlocks:whole(body.periodBlocks,10000),periods:whole(body.periods,12)};
  const pub=await sub.publish(terms,settings);built=pub.built;apply=()=>{plan=pub.plan;};
  summary="Immutable plan: "+body.minAda+" tADA minimum; first opening #"+terms.firstHeight+"; "+terms.periods+" periods × "+terms.periodBlocks+" blocks. Stake key: "+pub.plan.terms.stake;
 }else if(action==="pause"||action==="unpause"||action==="apply-settings"){
  if(!settingsDeployment)throw Error("No Settings deployment.");
  const s=new ProtocolSettings({provider,network,wallet:w.wallet,deployment:settingsDeployment});
  if(action==="apply-settings"){built=await s.apply();summary="Apply confirmed pending Settings change.";}
  else{const p=await s.proposePaused(action==="pause");built=p.built;summary="Propose pause="+(action==="pause")+"; earliest apply "+new Date(p.applyAfter).toISOString()+". Principal exit is independent.";}
 }else{
  if(!plan)throw Error("Publish or load a plan.");
  const period=Number(body.period);
  if(action==="join"){
   const amount=BigInt(whole(body.amountAda,1000000))*1_000_000n;
   const joined=await sub.join(plan,amount);built=joined.built;
   summary="Member principal: "+amount+" lovelace → "+joined.address+". Payment key stays "+w.payment+". Creator stake key "+plan.terms.stake+" controls delegation/rewards and applicable vote delegation. No creator custody.";
  }else if(action==="grant"){
   const target=String(body.memberAddress??"").trim();
   if(!target.startsWith("addr_test1"))throw Error("Enter the member's testnet payment address.");
   const grant=await sub.grant(plan,paymentKeyHash(target),period,history);built=grant.built;
   summary="Historical opening #"+grant.entry.height+" confirmed balance "+grant.entry.balance+" lovelace; creator attests one member-period entitlement.";
  }else if(action==="redeem"){
   built=await sub.redeem(plan,period);summary="Consume this member's granted entitlement once for studio access; no principal input.";
  }else if(action==="exit"){
   const exit=await sub.exitAll(plan);built=exit.built;
   summary="Spend ALL confirmed hybrid UTxOs ("+exit.principal+" lovelace) to member change address "+w.address+" minus network fee. No creator/Settings/eligibility signature.";
  }else if(action==="rewards"){
   built=await sub.rewards(plan);summary="Withdraw only the plan stake account's actual available test rewards. No principal inputs.";
  }else throw Error("Unknown action.");
 }
 const id=randomUUID();pending={id,built,apply,expires:Date.now()+300000};
 return {id,tx:built.tx,txHash:built.txHash,fee:built.fee.toString(),action,summary,previewOnly};
}
async function submit(body:Record<string,unknown>){
 if(previewOnly)throw Error("Preview-only: signing/submission disabled.");
 const p=pending;if(!p||p.id!==body.id||p.expires<Date.now()||submitting||!hex(body.witness,100000))throw Error("Preview expired or invalid witness.");
 submitting=true;
 try{await p.built.addWitnesses(body.witness);await p.built.submit();p.apply();latestTx=p.built.txHash;pending=undefined;return {txHash:latestTx};}finally{submitting=false;}
}
function json(res:ServerResponse,data:unknown,status=200){res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});res.end(JSON.stringify(data));}
async function read(req:IncomingMessage){const chunks:Buffer[]=[];let n=0;for await(const c of req){n+=c.length;if(n>2000000)throw Error("Request too large");chunks.push(c);}const p=JSON.parse(Buffer.concat(chunks).toString());if(!p||typeof p!=="object"||Array.isArray(p))throw Error("JSON object required");return p as Record<string,unknown>;}
const assets:Record<string,[string,string]>={
 "/":[resolve(web,"index.html"),"text/html"],"/app.mjs":[resolve(web,"app.mjs"),"text/javascript"],
 "/wallet.mjs":[resolve("web/wallet.mjs"),"text/javascript"],"/style.css":[resolve(web,"style.css"),"text/css"],
 "/creator-demo":[resolve(web,"creator-demo.html"),"text/html"],"/creator-demo.mjs":[resolve(web,"creator-demo.mjs"),"text/javascript"],
};
const server=createServer(async(req,res)=>{
 res.setHeader("X-Content-Type-Options","nosniff");res.setHeader("Content-Security-Policy","default-src 'self'; connect-src 'self'; script-src 'self' chrome-extension: moz-extension:; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'");
 try{
  const path=new URL(req.url??"/","http://localhost").pathname;
  if(path==="/v1/plans"||path.startsWith("/v1/plans/")){
   const source=publishedPlan?{
    manifest:publishedPlan,id:getPlanScripts(publishedPlan,network).policyId,
    read:async()=>{
     const [{state:registry},{height:blockHeight}]=await Promise.all([planState(provider,network,publishedPlan),history.tip()]);
     return {registry,blockHeight};
    },
   }:undefined;
   const answer=await publicPlans(req.method,path,source);
   if(answer){
    if(answer.status===405)res.setHeader("Allow","GET");
    return json(res,answer.body,answer.status);
   }
  }
  if(req.method==="GET"&&path==="/api/state")return json(res,await state());
  if(req.method==="POST"){
   if(req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)return json(res,{error:"Origin refused"},403);
   if(path==="/api/member")return json(res,await member(await read(req)));
   if(path==="/api/build")return json(res,await build(await read(req)));
   if(path==="/api/submit"){if(previewOnly)return json(res,{error:"Preview only"},403);return json(res,await submit(await read(req)));}
   if(path==="/api/new-session"){
    if(submitting)throw Error("Submission pending.");
    pending=undefined;plan=undefined;settings=undefined;settingsDeployment=undefined;settingsTx=undefined;latestTx=undefined;
    return json(res,{ok:true});
   }
  }
  if(req.method==="GET"&&assets[path]){const [f,m]=assets[path];res.writeHead(200,{"Content-Type":m+"; charset=utf-8","Cache-Control":"no-store"});return res.end(await readFile(f));}
  return json(res,{error:"Not found"},404);
 }catch(e){return json(res,{error:safe(e)},400);}
});
const host=process.env.FRONTEND_HOST||"127.0.0.1";
if(!["127.0.0.1","localhost","::1"].includes(host))throw Error("This unauthenticated test frontend is loopback-only.");
const port=Number(process.env.FRONTEND_PORT||4173);
server.listen(port,host,()=>console.log("Dyad Stake Subscription • Preprod • "+(previewOnly?"preview only • ":"")+"http://"+host+":"+port));
