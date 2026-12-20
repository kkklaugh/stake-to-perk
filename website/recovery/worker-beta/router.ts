import {assembleWalletWitness,buildUnsignedExit,buildUnsignedJoin,WorkerBuildError,
 type ChainTip,type PlanWindow,type PreprodReads,type Preview} from "./unsigned-preprod.js";
export type RuntimeConfig={origin:string;key:Uint8Array<ArrayBuffer>;policy:string;plan:PlanWindow;verifiedJoin(tip:ChainTip):Promise<boolean>};
const encoder=new TextEncoder(),decoder=new TextDecoder(),maxBody=230_000;
const reply=(data:unknown,status=200)=>Response.json(data,{status,headers:{"cache-control":"no-store","x-content-type-options":"nosniff"}});
const b64=(bytes:Uint8Array)=>btoa(Array.from(bytes,b=>String.fromCharCode(b)).join("")).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
function unb64(s:string){return Uint8Array.from(atob(s.replaceAll("-","+").replaceAll("_","/")),x=>x.charCodeAt(0));}
const key=(bytes:Uint8Array<ArrayBuffer>)=>crypto.subtle.importKey("raw",bytes,{name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);
async function read(req:Request){
 if(!req.body)throw Error("Body required.");
 const reader=req.body.getReader();const parts:Uint8Array[]=[];let length=0;
 for(;;){const {done,value}=await reader.read();if(done)break;
  length+=value.length;if(length>maxBody){await reader.cancel();throw Error("Body too large.");}
  parts.push(value);
 }
 const bytes=new Uint8Array(length);let pos=0;
 for(const p of parts){bytes.set(p,pos);pos+=p.length;}
 const data=JSON.parse(decoder.decode(bytes));
 if(!data||typeof data!=="object"||Array.isArray(data))throw Error("Expected object.");
 return data;
}
type Ticket={v:1;policy:string;exp:number;prepared:Pick<Preview,"network"|"txHash"|"expiresAtSlot"|"previewRecord">};
async function seal(config:RuntimeConfig,p:Preview){
 const prepared={network:p.network,txHash:p.txHash,expiresAtSlot:p.expiresAtSlot,previewRecord:p.previewRecord};
 const payload:Ticket={v:1,policy:config.policy,exp:Date.now()+120_000,prepared};
 const body=b64(encoder.encode(JSON.stringify(payload)));
 if(body.length>200_000)throw Error("Preview exceeds the limit.");
 const sig=await crypto.subtle.sign("HMAC",await key(config.key),encoder.encode(body));
 return body+"."+b64(new Uint8Array(sig));
}
async function open(config:RuntimeConfig,raw:unknown){
 if(typeof raw!=="string"||raw.length>200_044||!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(raw))throw Error("Invalid preview.");
 const [body,sig]=raw.split(".");
 if(!await crypto.subtle.verify("HMAC",await key(config.key),unb64(sig),encoder.encode(body)))throw Error("Invalid preview signature.");
 const ticket=JSON.parse(decoder.decode(unb64(body))) as Ticket;
 if(ticket.v!==1||ticket.policy!==config.policy||!Number.isSafeInteger(ticket.exp)||Date.now()>=ticket.exp)throw Error("Expired or mismatched preview.");
 return ticket.prepared;
}
export function makeBetaAPI(chainFactory:()=>PreprodReads,config?:RuntimeConfig){
 return async (request:Request)=>{
  const url=new URL(request.url),action=url.pathname;
  const receipt=/^\/api\/wallet-beta\/receipt\/([a-f0-9]{64})$/.exec(action);
 if(!receipt&&!["/api/wallet-beta/status","/api/wallet-beta/unsigned","/api/wallet-beta/assemble"].includes(action))return reply({error:"Not found"},404);
  if(!config)return reply({network:"preprod",status:"awaiting-active-plan"},503);
  if(url.origin!==config.origin)return reply({error:"Use the configured HTTPS beta origin."},403);
  if(receipt&&request.method==="GET"){
   try{
    const hash=receipt[1],r=await fetch("https://preprod.koios.rest/api/v1/tx_info",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({_tx_hashes:[hash]}),signal:AbortSignal.timeout(8000)});
    if(!r.ok)throw Error();
    const rows=await r.json() as {tx_hash:string;block_height:number;valid_contract?:boolean}[];
    if(!Array.isArray(rows)||rows.length>1)throw Error();
    if(rows.length===0)return reply({network:"preprod",txHash:hash,status:"awaiting-index"});
    const row=rows[0];
    if(row.tx_hash!==hash||!Number.isSafeInteger(row.block_height)||row.block_height<1||row.valid_contract===false)throw Error();
    return reply({network:"preprod",txHash:hash,status:"included",block:row.block_height});
   }catch{return reply({network:"preprod",status:"unavailable"},503);}
  }
  if(action.endsWith("/status")&&request.method==="GET"){
   try{const chain=chainFactory();const tip=await chain.tip();return reply({network:"preprod",canJoin:await config.verifiedJoin(tip),policy:config.policy,minimumLovelace:config.plan.minimumLovelace,lastOpeningBlock:config.plan.lastOpeningHeight,observedAtBlock:tip.height});}
   catch{return reply({network:"preprod",status:"unavailable"},503);}
  }
  if(receipt||request.method!=="POST")return reply({error:"Method not allowed."},405);
  if(request.headers.get("origin")!==config.origin||request.headers.get("content-type")?.split(";")[0]!=="application/json")return reply({error:"Browser origin refused."},403);
  let stage="request";
  try{
   const input=await read(request),chain=chainFactory();
   if(action.endsWith("/assemble")){
    stage="ticket";const prepared=await open(config,input.ticket);
    stage="tip";const tip=await chain.tip();
    if(tip.slot>=prepared.expiresAtSlot)return reply({code:"preview-expired",error:"Preview has expired."},409);
    stage="witness";return reply(await assembleWalletWitness(prepared,input.witness));
   }
   const tip=await chain.tip();
   let preview:Preview;
   if(input.action==="join"){
    if(!await config.verifiedJoin(tip))return reply({error:"No verified open Preprod plan."},409);
    preview=await buildUnsignedJoin(chain,{...config.plan,joinVerified:true},input.wallet,input.lovelace);
   }else if(input.action==="exit"){preview=await buildUnsignedExit(chain,config.plan,input.wallet);}
   else return reply({error:"Unknown beta action."},400);
   const {previewRecord,...summary}=preview;
   return reply({...summary,ticket:await seal(config,preview)});
  }catch(e){
   if(action.endsWith("/assemble")){
    if(e instanceof WorkerBuildError){
     const allowed=["witness-format","witness-mismatch","witness-incomplete","assembly-crypto","assembly-preview"];
     const code=allowed.includes(e.code)?e.code:"assembly-"+stage;
     console.warn("preprod-assembly",code);
     return reply({code,error:"Preprod assembly failed."},stage==="tip"?503:400);
    }
    console.warn("preprod-assembly","assembly-"+stage);
    return reply({code:"assembly-"+stage,error:"Preprod assembly failed."},stage==="tip"?503:400);
   }
   if(e instanceof WorkerBuildError)return reply({code:e.code,error:e.message},e.code.startsWith("chain-")?503:400);
   return reply({error:"Unable to validate the Preprod request."},400);
  }
 };
}
