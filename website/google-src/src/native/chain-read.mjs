// Read-only exact Cardano Preprod gateway for an independently authenticated
// signer. No submission, external URL, headers or caller-selected method.
import {Cardano} from '@cardano-sdk/core';
import {isAddress,isExactObject} from './passkey-protocol.mjs';
const BASE='https://preprod.koios.rest/api/v1/';
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const pool=x=>typeof x==='string'&&/^pool1[0-9a-z]{51}$/.test(x);
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const epoch=/^(0|[1-9][0-9]{0,5})$/;
const ref=x=>typeof x==='string'&&/^[0-9a-f]{64}#(0|[1-9][0-9]{0,4})$/.test(x)&&Number(x.split('#')[1])<=65535;
const unique=(xs,max,test)=>Array.isArray(xs)&&xs.length>=1&&xs.length<=max&&xs.every(test)&&new Set(xs).size===xs.length;
const fail=()=>{throw Error('native-chain-read-denied');};
const req=x=>{if(!x)fail();};
const bech=x=>Cardano.Address.fromBytes(x).toBech32();
const reward=x=>bech('e0'+x.slice(58));
const basic=['_tx_hashes','_inputs','_assets','_scripts'];
const full=[...basic,'_metadata','_withdrawals','_certs','_governance'];
const maxResponse=2*1024*1024;
async function boundedRows(response,maxRows){
 req(response.ok&&/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''));
 const len=response.headers.get('content-length');
 if(len!==null)req(/^\d+$/.test(len)&&Number(len)<=maxResponse);
 const reader=response.body?.getReader();req(reader);
 let size=0;const chunks=[];
 try{
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxResponse){await reader.cancel();fail();}chunks.push(value);}
  const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));
  req(Array.isArray(rows)&&rows.length<=maxRows);return rows;
 }finally{reader.releaseLock();}
}
export function nativeChainRead({fetcher=fetch,merchantTerms}={}){
 return async({path,body,address})=>{
  req(isAddress(address)&&typeof path==='string'&&path.length<=160);
  const owner=bech(address);let maxRows=1,allowed=false;
  if(body===null){
   allowed=path==='genesis'||path==='tip';
   const epochPath=/^epoch_(params|info)\?_epoch_no=([^&]+)$/.exec(path);
   if(epochPath)allowed=epoch.test(epochPath[2]);
   const poolPath=/^pool_history\?_pool_bech32=([^&]+)&epoch_no=lte\.([^&]+)&order=epoch_no\.desc&limit=6$/.exec(path);
   if(poolPath){allowed=pool(poolPath[1])&&epoch.test(poolPath[2]);maxRows=6;}
  }else{
   if(path==='address_info')allowed=isExactObject(body,['_addresses'])&&Array.isArray(body._addresses)&&body._addresses.length===1&&body._addresses[0]===owner;
   if(/^address_txs\?order=block_height\.desc,tx_hash\.asc&limit=100&offset=(0|100|200)$/.test(path)){
    allowed=isExactObject(body,['_addresses','_after_block_height'])&&Array.isArray(body._addresses)&&body._addresses.length===1&&body._addresses[0]===owner&&integer(body._after_block_height);
    maxRows=100;
   }
   if(path==='tx_info'){
    const shape=isExactObject(body,basic)?basic:isExactObject(body,full)?full:null;
    allowed=!!shape&&unique(body._tx_hashes,32,hash)&&shape.slice(1).every(k=>body[k]===true);
    maxRows=allowed?body._tx_hashes.length:0;
   }
   if(path==='utxo_info'){
    allowed=isExactObject(body,['_utxo_refs','_extended'])&&unique(body._utxo_refs,32,ref)&&typeof body._extended==='boolean';maxRows=allowed?body._utxo_refs.length:0;
   }
   if(path==='pool_info')allowed=isExactObject(body,['_pool_bech32_ids'])&&unique(body._pool_bech32_ids,1,pool);
   if(path==='account_info'&&isExactObject(body,['_stake_addresses'])&&Array.isArray(body._stake_addresses)&&body._stake_addresses.length===1){
    const stake=body._stake_addresses[0];req(typeof stake==='string'&&/^stake_test1[0-9a-z]{39,64}$/.test(stake));
    if(stake===reward(address))allowed=true;
    else{
     req(typeof merchantTerms==='function');
     const data=await merchantTerms();req(Array.isArray(data?.listings)&&data.listings.length<=80);
     allowed=data.listings.some(x=>isAddress(x?.stakeRecipientAddress)&&reward(x.stakeRecipientAddress)===stake);
    }
   }
  }
  req(allowed);
  const response=await fetcher(BASE+path,{method:body===null?'GET':'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),headers:{accept:'application/json',...(body===null?{}:{'content-type':'application/json'})},...(body===null?{}:{body:JSON.stringify(body)})});
  return boundedRows(response,maxRows);
 };
}
