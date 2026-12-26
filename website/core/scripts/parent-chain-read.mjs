// Stage-only relay for parent browser ledger guards. Public Preprod chain data
// only; cannot call a caller URL, forward credentials, or submit/sign/write.
import {exactNativeParentStage} from './native-terms-scope.mjs';
import {evergreenAutopayScope} from './autopay-scope.mjs';
const BASE='https://preprod.koios.rest/api/v1/';
export const parentChainReadPath='/api/v2/chain-read';
export const nativeEvergreenRoute=/^\/api\/v2\/evergreen\/(?:native-terms|native-stake-quote)$/;
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const ref=v=>typeof v==='string'&&/^[a-f0-9]{64}#(0|[1-9][0-9]{0,4})$/.test(v)&&Number(v.split('#')[1])<=65535;
const address=v=>typeof v==='string'&&/^addr_test1q[02-9ac-hj-np-z]{97}$/.test(v);
const unique=(xs,max,check)=>Array.isArray(xs)&&xs.length>=1&&xs.length<=max&&xs.every(check)&&new Set(xs).size===xs.length;
const shape=(obj,keys)=>!!obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k));
const fail=()=>{throw Error('parent-chain-read-denied');};const require=x=>{if(!x)fail();};
const headers={'cache-control':'no-store, private','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const response=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const basic=['_tx_hashes','_inputs','_assets','_scripts'];
const full=[...basic,'_metadata','_withdrawals','_certs','_governance'];
async function boundedJson(body,limit){
 const reader=body?.getReader();require(reader);let size=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();fail();}chunks.push(value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));}
 finally{reader.releaseLock();}
}
export function parentChainReadScope(env,origin){
 if(!exactNativeParentStage(env,origin)||env.DYAD_NATIVE_PARENT_CHAIN_READ_ENABLED!=='1')return false;
 const scope=evergreenAutopayScope(env,origin);return scope.allowed===true&&scope.walletV3?.mode==='preview'&&scope.walletV3.uiEnabled===true;
}
export function nativeStakeQuoteScope(env,origin,walletConfig){
 return exactNativeParentStage(env,origin)&&env.DYAD_NATIVE_STAKE_QUOTE_ENABLED==='1'&&walletConfig?.mode==='preview'&&walletConfig.uiEnabled===true&&walletConfig.writesEnabled===true;
}
export function readRequestShape(x){
 require(shape(x,['path','body'])&&typeof x.path==='string'&&x.path.length<=150);
 const {path,body}=x;let maxRows=0;
 if(body===null){if(path==='tip'||/^epoch_params\?_epoch_no=(0|[1-9][0-9]{0,5})$/.test(path))maxRows=1;}
 else if(path==='tx_info'){const keys=shape(body,basic)?basic:shape(body,full)?full:null;require(keys&&unique(body._tx_hashes,32,hash)&&keys.slice(1).every(k=>body[k]===true));maxRows=body._tx_hashes.length;}
 else if(path==='utxo_info'){require(shape(body,['_utxo_refs','_extended'])&&unique(body._utxo_refs,32,ref)&&typeof body._extended==='boolean');maxRows=body._utxo_refs.length;}
 else if(/^address_txs\?order=block_height\.desc,tx_hash\.asc&limit=100&offset=(0|100|200)$/.test(path)){
  // Public owner base-address history only, bounded pages. No app session secret or
  // private data is accessed. Browser still checks exact input/output proof.
  require(shape(body,['_addresses','_after_block_height'])&&unique(body._addresses,1,address)&&integer(body._after_block_height)&&body._after_block_height<=1000000000);maxRows=100;
 }
 require(maxRows>0);return {path,body,maxRows};
}
export function createParentChainRead({env=process.env,fetcher=fetch}={}){
 return async req=>{
  const u=new URL(req.url);
  if(u.pathname!==parentChainReadPath||u.search||!parentChainReadScope(env,u.origin))return response({code:'parent-chain-read-paused'},503);
  if(req.method!=='POST'||req.headers.get('origin')!==u.origin||req.headers.get('sec-fetch-site')!=='same-origin'||req.headers.get('sec-fetch-mode')!=='cors'||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')??''))return response({code:'parent-chain-read-denied'},403);
  let x;try{const length=req.headers.get('content-length');if(length!==null)require(/^\d+$/.test(length)&&Number(length)<=16384);x=readRequestShape(await boundedJson(req.body,16384));}catch{return response({code:'parent-chain-read-denied'},400);}
  try{
   const {path,body,maxRows}=x;
   const upstream=await fetcher(BASE+path,{method:body===null?'GET':'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000),headers:{accept:'application/json',...(body===null?{}:{'content-type':'application/json'})},...(body===null?{}:{body:JSON.stringify(body)})});
   require(upstream.ok&&/^application\/json(?:\s*;|$)/i.test(upstream.headers.get('content-type')??''));const len=upstream.headers.get('content-length');if(len!==null)require(/^\d+$/.test(len)&&Number(len)<=2097152);
   const rows=await boundedJson(upstream.body,2097152);require(Array.isArray(rows)&&rows.length<=maxRows);
   // No response substitution or inferred absence. Existing browser verifier
   // checks exact reference identities, datum, source amounts and freshness.
   return response(rows);
  }catch{return response({code:'parent-chain-read-unavailable'},503);}
 };
}
