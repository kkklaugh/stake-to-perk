import {KoiosProvider, TxBuilder, type TxWallet, type UTxO} from "@meshsdk/core";
import {Subscription, stakeIdentity, type PlanManifest} from "../src/subscription.js";
import {findSettingsUtxo} from "../src/contract.js";
import {launchSettings, settingsRefFor, type SettingsDeployment} from "../src/settings.js";
import {PreprodHistory} from "../src/snapshot.js";
import {launchGate} from "../src/launch-gate.js";

type Env = {CREATOR_ORIGIN?:string; CREATOR_PASSWORD?:string; ASSETS?:{fetch(request:Request):Promise<Response>}};
type SettingsReceipt = {deployment:SettingsDeployment; txHash:string};
const network = "preprod";
const headers = {"Cache-Control":"no-store","Content-Security-Policy":"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'","X-Content-Type-Options":"nosniff"};
const json = (body:unknown,status=200) => Response.json(body,{status,headers});
const hex = (x:unknown, size:number) => typeof x==="string"&&x.length===size&&/^[0-9a-f]+$/.test(x);
const hash = (s:string) => crypto.subtle.digest("SHA-256",new TextEncoder().encode(s));
async function verifySettingsReceipt(provider:KoiosProvider,setup:SettingsReceipt) {
 const ref=settingsRefFor(setup.deployment,0),unit=ref.policyId+ref.tokenName;
 const outputs=await provider.fetchUTxOs(setup.txHash);
 if(!outputs.some(u=>u.output.address===ref.address&&u.output.amount.some(a=>a.unit===unit&&a.quantity==="1")))
  throw Error("The supplied Settings transaction did not create this Settings NFT.");
 return ref;
}
async function authorized(req:Request, env:Env) {
 if(!env.CREATOR_ORIGIN||!env.CREATOR_PASSWORD||!/^[0-9a-f]{64}$/.test(env.CREATOR_PASSWORD)) return false;
 const url = new URL(req.url);
 if(url.protocol!=="https:"||url.origin!==env.CREATOR_ORIGIN) return false;
 const credential = "Basic "+btoa("creator:"+env.CREATOR_PASSWORD);
 const [a,b] = await Promise.all([hash(req.headers.get("Authorization")??""),hash(credential)]);
 return new Uint8Array(a).reduce((diff,v,i)=>diff|(v^new Uint8Array(b)[i]),0)===0;
}
function whole(x:unknown,min:number,max:number) {
 if(typeof x!=="number"||!Number.isSafeInteger(x)||x<min||x>max)throw Error("Invalid plan terms.");
 return x;
}
async function body(req:Request) {
 if(req.headers.get("Content-Type")!=="application/json"||!req.body)throw Error("JSON body required.");
 const reader=req.body.getReader(), decoder=new TextDecoder();
 let size=0, data="";
 for(;;){
  const {value,done}=await reader.read();
  if(done)break;
  size+=value.length;
  if(size>140000){await reader.cancel();throw Error("Request too large.");}
  data+=decoder.decode(value,{stream:true});
 }
 const value=JSON.parse(data+decoder.decode());
 if(!value||typeof value!=="object"||Array.isArray(value))throw Error("JSON object required.");
 return value;
}
async function walletIdentity(w:Record<string,unknown>) {
 if(w?.networkId!==0||typeof w.changeAddress!=="string"||!hex(w.changeAddress,114)||!w.changeAddress.startsWith("00"))
  throw Error("Use a dedicated Preprod key/key account.");
 const {changeAddress}=await new TxBuilder({network,evaluator:null}).readPayer({changeAddress:w.changeAddress,utxos:[]});
 const identity=stakeIdentity(changeAddress);
 return {changeAddress,identity};
}
export async function fundingWallet(w:Record<string,unknown>,changeAddress:string,provider:Pick<KoiosProvider,"fetchAddressUTxOs">):Promise<TxWallet> {
 const items=w.utxos;
 if(!Array.isArray(items)||items.length>16||items.some(x=>typeof x!=="string"||!x.length||x.length%2||x.length>16000||!hex(x,x.length)))
  throw Error("Invalid or oversized CIP-30 output list.");
 if(!items.length)throw Error("The wallet reports no spendable outputs. Check Preprod and wait for any recent deposit to appear.");
 const p=await new TxBuilder({network,evaluator:null}).readPayer({changeAddress,utxos:items});
 const current=p.utxos.filter(u=>u.address===changeAddress);
 if(!current.length)throw Error("The wallet reports outputs at other addresses. Fund the current change address with a separate pure tADA output.");
 let live:UTxO[];
 try{live=await provider.fetchAddressUTxOs(changeAddress);}
 catch{throw Error("Unable to check Preprod outputs. Try again after the chain provider recovers.");}
 const byRef=new Map(current.map(u=>[u.txHash+"#"+u.outputIndex,u]));
 const matching=live.filter(u=>u.output.address===changeAddress&&byRef.has(u.input.txHash+"#"+u.input.outputIndex));
 if(!matching.length)throw Error("The wallet’s outputs at this address are not confirmed unspent on Preprod. Check the deposit network and wait for indexing or refresh the wallet.");
 const pure=matching.filter(u=>u.output.amount.length===1&&u.output.amount[0].unit==="lovelace"&&
  !u.output.dataHash&&!u.output.plutusData&&!u.output.scriptHash&&!u.output.scriptRef);
 if(!pure.length)throw Error("Confirmed outputs at this address contain other assets or script data. Create a separate output with only tADA.");
 const owned=pure.filter(u=>{
  const reported=byRef.get(u.input.txHash+"#"+u.input.outputIndex)!;
  return Object.keys(reported.value).length===1&&reported.value.lovelace===BigInt(u.output.amount[0].quantity)&&reported.value.lovelace>0n;
 });
 if(!owned.length)throw Error("The wallet and Preprod provider disagree about the output value. Refresh before continuing.");
 return {getNetworkId:async()=>0,getChangeAddress:async()=>changeAddress,getUtxos:async()=>owned};
}
function settingsReceipt(raw:SettingsReceipt, owner:string) {
 if(!raw||!hex(raw.txHash,64)||!hex(raw.deployment?.seedUtxo?.txHash,64)||
  raw.deployment.authKeyHash!==owner||raw.deployment.applyDelay!==0)throw Error("This wallet’s Settings receipt is required.");
 whole(raw.deployment.seedUtxo.outputIndex,0,65535);
 return raw;
}

export default {async fetch(req:Request,env:Env) {
 if(!await authorized(req,env)) return new Response("Creator access required",{status:401,headers:{...headers,"WWW-Authenticate":'Basic realm="Preprod Creator", charset="UTF-8"'}});
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&["/","/app.js"].includes(path)&&env.ASSETS){
  const asset=await env.ASSETS.fetch(req);
  return new Response(asset.body,{status:asset.status,headers:{...Object.fromEntries(asset.headers),...headers}});
 }
 if(req.method!=="POST"||path!=="/creator"||req.headers.get("Origin")!==env.CREATOR_ORIGIN)return json({error:"Request refused"},403);
 try{
  const input=await body(req), provider=new KoiosProvider(network,undefined as unknown as string), history=new PreprodHistory();
  const {changeAddress,identity}=await walletIdentity(input.wallet);
  if(input.action==="progress"){
   const r=await fetch("https://preprod.koios.rest/api/v1/account_info",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({_stake_addresses:[identity.rewardAddress]}),signal:AbortSignal.timeout(10000)
   });
   if(!r.ok)throw Error("Preprod stake status unavailable.");
   const rows=await r.json();
   if(!Array.isArray(rows)||rows.length>1||(rows.length===1&&
    (rows[0]?.stake_address!==identity.rewardAddress||!["registered","deregistered"].includes(rows[0]?.status))))throw Error("Unverifiable Preprod stake status.");
   const registered=rows[0]?.status==="registered";
   const delegated=registered&&typeof rows[0].delegated_pool==="string"&&rows[0].delegated_pool.startsWith("pool1");
   let settingsConfirmed=false;
   if(input.settings){
    const setup=settingsReceipt(input.settings,identity.creator);
    const heights=await history.receiptHeights([setup.txHash]);
    if(heights.has(setup.txHash)){
     const ref=await verifySettingsReceipt(provider,setup);
     settingsConfirmed=!!await findSettingsUtxo(provider,ref);
    }
   }
   return json({network,registered,delegated,settingsConfirmed});
  }
  if(input.action==="confirm"){
   const plan=input.plan as PlanManifest;
   const setup=settingsReceipt(input.settings,identity.creator);
   const ref=await verifySettingsReceipt(provider,setup);
   if(plan?.terms.creator!==identity.creator||plan.terms.stake!==identity.stake||
     plan.settings.policyId!==ref.policyId||plan.settings.address!==ref.address||plan.settings.tokenName!==ref.tokenName)throw Error("Plan does not match this wallet and Settings.");
   const [proof,receipts]=await Promise.all([launchGate(provider,history,plan),history.receiptHeights([setup.txHash])]);
   const settingsBlock=receipts.get(setup.txHash);
   if(!proof.canJoin||!proof.registryChecked||!settingsBlock||settingsBlock>proof.publicationBlock)throw Error("Plan and Settings must be confirmed, unpaused and open for joining.");
   return json({network,plan,planPolicyId:proof.planPolicy,settingsDeployment:setup.deployment,settingsTx:setup.txHash,verification:{...proof,settingsBlock}});
  }
  const wallet=await fundingWallet(input.wallet,changeAddress,provider);
  const sub=new Subscription({wallet,provider,network});
  if(input.action==="register"||input.action==="delegate"){
   const pool=await history.latestPool();
   const tx=input.action==="register"?await sub.registerAndDelegate(pool):await sub.delegate(pool);
   return json({unsignedCbor:tx.tx,txHash:tx.txHash,feeLovelace:String(tx.fee),pool});
  }
  if(input.action==="settings"){
   const {built,deployment}=await launchSettings({provider,network,wallet,applyDelay:0});
   return json({unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:String(built.fee),settings:{deployment,txHash:built.txHash}});
  }
  if(input.action==="publish"){
   const setup=settingsReceipt(input.settings,identity.creator);
   const [tip, receipts]=await Promise.all([history.tip(),history.receiptHeights([setup.txHash])]);
   if(!receipts.get(setup.txHash))throw Error("Await the Settings confirmation before publication.");
   const now=Date.now();
   const estimateMs=20000;
   const offset=Math.round((whole(input.startAt,1,8_640_000_000_000_000)-now)/estimateMs);
   const duration=Math.round(whole(input.periodMinutes,1,10000)*60_000/estimateMs);
   const terms={minimum:String(BigInt(whole(input.minimum,2,1000000))*1000000n),
    firstHeight:tip.height+whole(offset,15,10000),periodBlocks:whole(duration,1,10000),periods:whole(input.periods,1,12)};
   const {built,plan}=await sub.publish(terms,await verifySettingsReceipt(provider,setup));
   return json({unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:String(built.fee),plan,estimatedStart:now+offset*estimateMs,estimatedEnd:now+(offset+duration*terms.periods)*estimateMs});
  }
  return json({error:"Unknown creator action."},400);
 }catch(error){
  console.error("Creator request failed",error instanceof Error?error.name:"Unknown error");
  return json({error:error instanceof Error?error.message.slice(0,220):"Creator request failed"},409);
 }
}};
