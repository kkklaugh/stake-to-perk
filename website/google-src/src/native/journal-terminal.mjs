// Independent server-side Preprod proof for terminal signed-body reservations.
// A missing lookup is NOT enough: require TTL+120, known exact sources and a
// second monotonic tip/exact query. Ambiguity leaves the row fenced.
import {Serialization} from '@cardano-sdk/core';
const base='https://preprod.koios.rest/api/v1/';
const hex64=/^[a-f0-9]{64}$/;
const int=v=>Number.isSafeInteger(v)&&v>=0;
const check=x=>{if(!x)throw Error('pending-chain-proof');};
const empty=x=>Array.isArray(x)&&x.length===0;
const applied=x=>x&&(!Object.hasOwn(x,'valid_contract')||x.valid_contract===true)&&Array.isArray(x.plutus_contracts)&&Array.isArray(x.collateral_inputs)&&Object.hasOwn(x,'collateral_output')&&Array.isArray(x.native_scripts)&&(empty(x.plutus_contracts)?empty(x.collateral_inputs)&&x.collateral_output===null&&empty(x.native_scripts):x.plutus_contracts.every(s=>s?.valid_contract===true)&&x.collateral_inputs.length>0);
const failed=x=>x&&Array.isArray(x.plutus_contracts)&&x.plutus_contracts.length>0&&x.plutus_contracts.every(s=>typeof s?.valid_contract==='boolean')&&x.plutus_contracts.some(s=>s.valid_contract===false)&&Array.isArray(x.collateral_inputs)&&x.collateral_inputs.length>0&&Object.hasOwn(x,'collateral_output')&&(!Object.hasOwn(x,'valid_contract')||x.valid_contract===false);
const ref=i=>String(i.transactionId())+'#'+String(i.index());
export function nativeJournalTerminal(fetcher=fetch,now=Date.now){
 async function query(path,body){
  check(['genesis','tip','tx_info','utxo_info'].includes(path)||/^address_txs\?order=block_height\.desc,tx_hash\.asc&limit=100&offset=(0|100|200)$/.test(path));
  const r=await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  check(r.ok);const rows=await r.json();check(Array.isArray(rows));return rows;
 }
 async function tip(){const rows=await query('tip'),x=rows[0];check(rows.length===1&&int(x.block_no)&&int(x.abs_slot)&&int(x.block_time)&&now()/1000-x.block_time>=-10&&now()/1000-x.block_time<=120);return {height:x.block_no,slot:x.abs_slot};}
 const txInfo=ids=>query('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true,_metadata:true,_withdrawals:true,_certs:true,_governance:true});
 function confirmed(x,head,h){return x?.tx_hash===h&&int(x.block_height)&&head.height-x.block_height>=6&&int(x.absolute_slot)&&x.absolute_slot<=head.slot;}
 async function spentByOther(source,head,hash){
  const seen=new Set();let prev=null;
  for(let offset=0;offset<300;offset+=100){
   const rows=await query('address_txs?order=block_height.desc,tx_hash.asc&limit=100&offset='+offset,{_addresses:[source.address],_after_block_height:source.height});
   check(rows.length<=100);
   for(const r of rows){check(hex64.test(r.tx_hash)&&int(r.block_height)&&r.block_height>=source.height&&r.block_height<=head.height&&!seen.has(r.tx_hash)&&(!prev||r.block_height<prev.block_height||r.block_height===prev.block_height&&r.tx_hash>prev.tx_hash));seen.add(r.tx_hash);prev=r;}
   const selected=rows.filter(r=>head.height-r.block_height>=6&&r.tx_hash!==source.txHash&&r.tx_hash!==hash);
   for(let i=0;i<selected.length;i+=20){const batch=selected.slice(i,i+20),history=await txInfo(batch.map(x=>x.tx_hash));check(history.length===batch.length&&new Set(history.map(x=>x.tx_hash)).size===batch.length);
    for(const row of batch){const t=history.find(x=>x.tx_hash===row.tx_hash);check(confirmed(t,head,row.tx_hash)&&t.block_height===row.block_height);if(applied(t)&&Array.isArray(t.inputs)&&t.inputs.some(x=>x.tx_hash===source.txHash&&x.tx_index===source.index&&x.payment_addr?.bech32===source.address))return true;}}
   if(rows.length<100)break;
  }
  return false;
 }
 return async record=>{
  try{
   check(hex64.test(record.hash)&&typeof record.unsigned==='string'&&record.unsigned.length<=90000);
   const tx=Serialization.Transaction.fromCbor(record.unsigned),b=tx.body(),ttl=b.ttl();check(tx.getId()===record.hash&&int(ttl));
   const genesis=await query('genesis');check(genesis.length===1&&String(genesis[0].networkmagic)==='1'&&genesis[0].networkid==='Testnet'&&Number(genesis[0].systemstart)===1654041600);
   const head=await tip(),history=await txInfo([record.hash]);check(history.length<=1);
   if(history.length){
    if(!confirmed(history[0],head,record.hash))return null;
    if(applied(history[0]))return 'confirmed';
    if(failed(history[0]))return 'confirmed-invalid';
    return null;
   }
   if(head.slot<=ttl+120)return null;
   const refs=b.inputs().values().map(ref);check(refs.length>=1&&refs.length<=32&&new Set(refs).size===refs.length);
   const sources=[];const ids=[...new Set(refs.map(x=>x.split('#')[0]))];
   for(let i=0;i<ids.length;i+=20){const batch=ids.slice(i,i+20),rows=await txInfo(batch);check(rows.length===batch.length&&new Set(rows.map(x=>x.tx_hash)).size===batch.length);
    for(const id of batch){const t=rows.find(x=>x.tx_hash===id);check(confirmed(t,head,id)&&applied(t)&&Array.isArray(t.outputs));for(const r of refs.filter(x=>x.startsWith(id+'#'))){const index=Number(r.split('#')[1]),o=t.outputs.filter(x=>x.tx_index===index);check(o.length===1&&/^addr_test1/.test(o[0].payment_addr?.bech32??''));sources.push({txHash:id,index,address:o[0].payment_addr.bech32,height:t.block_height});}}}
   const rows=await query('utxo_info',{_utxo_refs:refs,_extended:false});check(rows.length===refs.length&&new Set(rows.map(x=>x.tx_hash+'#'+x.tx_index)).size===refs.length&&sources.length===refs.length);
   const spent=[];
   for(const s of sources){const r=rows.find(x=>x.tx_hash===s.txHash&&x.tx_index===s.index);check(typeof r?.is_spent==='boolean');if(r.is_spent)spent.push(s);}
   if(spent.length){let conflict=false;for(const s of spent){try{if(await spentByOther(s,head,record.hash)){conflict=true;break;}}catch{}}check(conflict);}
   const fresh=await tip();check(fresh.height>=head.height&&fresh.slot>=head.slot&&fresh.slot>ttl+120);
   const again=await txInfo([record.hash]);check(again.length<=1);if(again.length)return null;
   return 'expired-unconfirmed';
  }catch{return null;}
 };
}
