// Independent Preprod terminal proof, no submit/network mutation. Parent
// stores only exact original refs and validity bounds, not signed CBOR.
const base='https://preprod.koios.rest/api/v1/';
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const ref=x=>typeof x==='string'&&/^[a-f0-9]{64}#(?:0|[1-9][0-9]{0,4})$/.test(x)&&Number(x.split('#')[1])<=65535;
const need=x=>{if(!x)throw Error('native-terminal-unknown');};
const unique=(xs,max,check)=>Array.isArray(xs)&&xs.length<=max&&xs.every(check)&&new Set(xs).size===xs.length;
export function validNativeInputScope(x){
 return !!x&&unique(x.normalRefs,32,ref)&&x.normalRefs.length>=1&&unique(x.collateralRefs,32,ref)&&
 x.normalRefs.length+x.collateralRefs.length<=32&&new Set([...x.normalRefs,...x.collateralRefs]).size===x.normalRefs.length+x.collateralRefs.length&&
 (x.validFromSlot===null||int(x.validFromSlot))&&int(x.expiresAtSlot)&&(x.validFromSlot===null||x.validFromSlot<x.expiresAtSlot);
}
const exactRefs=(rows,expected)=>Array.isArray(rows)&&rows.length===expected.length&&rows.every(x=>hash(x?.tx_hash)&&int(x.tx_index)&&x.tx_index<=65535)&&new Set(rows.map(x=>x.tx_hash+'#'+x.tx_index)).size===expected.length&&rows.every(x=>expected.includes(x.tx_hash+'#'+x.tx_index));
const empty=x=>Array.isArray(x)&&x.length===0;
function applied(x){
 return x&&(!Object.hasOwn(x,'valid_contract')||x.valid_contract===true)&&Array.isArray(x.plutus_contracts)&&Array.isArray(x.collateral_inputs)&&Object.hasOwn(x,'collateral_output')&&empty(x.native_scripts)&&
 (empty(x.plutus_contracts)?empty(x.collateral_inputs)&&x.collateral_output===null:x.plutus_contracts.every(s=>s?.valid_contract===true)&&x.collateral_inputs.length>0);
}
function failed(x){
 return x&&(!Object.hasOwn(x,'valid_contract')||x.valid_contract===false)&&Array.isArray(x.plutus_contracts)&&x.plutus_contracts.length>0&&x.plutus_contracts.every(s=>typeof s?.valid_contract==='boolean')&&x.plutus_contracts.some(s=>s.valid_contract===false)&&Array.isArray(x.collateral_inputs)&&x.collateral_inputs.length>0&&Object.hasOwn(x,'collateral_output')&&empty(x.native_scripts);
}
async function boundedRows(res,max){
 need(res.ok&&/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??''));
 const reader=res.body?.getReader();need(reader);const chunks=[];let size=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>2_097_152){await reader.cancel();throw Error('native-terminal-unknown');}chunks.push(value);}const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks,size)));need(Array.isArray(rows)&&rows.length<=max);return rows;}
 finally{reader.releaseLock();}
}
export function createNativeOwnerTerminal({fetcher=fetch,now=Date.now}={}){
 async function query(path,body,max){
  need(['genesis','tip','tx_info','utxo_info'].includes(path));
  const res=await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(8000),headers:{accept:'application/json',...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  return boundedRows(res,max);
 }
 async function tip(){const rows=await query('tip',null,1),x=rows[0];need(rows.length===1&&int(x.block_no)&&int(x.abs_slot)&&int(x.block_time)&&now()/1000-x.block_time>=-10&&now()/1000-x.block_time<=120);return {height:x.block_no,slot:x.abs_slot};}
 const txInfo=ids=>query('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true,_metadata:true,_withdrawals:true,_certs:true,_governance:true},ids.length);
 const confirmed=(x,head,id)=>x?.tx_hash===id&&int(x.block_height)&&head.height-x.block_height>=6&&int(x.absolute_slot)&&x.absolute_slot<=head.slot;
 async function unspent(refs,wanted){
  if(!refs.length)return true;
  const rows=await query('utxo_info',{_utxo_refs:refs,_extended:false},refs.length);
  return exactRefs(rows,refs)&&rows.every(x=>x.is_spent===wanted);
 }
 function inclusion(x,head,row){
  if(!confirmed(x,head,row.txHash)||x.absolute_slot>=row.expiresAtSlot||(row.validFromSlot!==null&&x.absolute_slot<row.validFromSlot)||!exactRefs(x.collateral_inputs,row.collateralRefs))return null;
  if(applied(x)&&exactRefs(x.inputs,row.normalRefs))return 'confirmed';
  // Koios may expose original ordinary inputs for invalid txs or no applied
  // input list. Either requires exact collateral list and explicit script
  // failure. The separate collateral-spent proof follows below.
  if(failed(x)&&(empty(x.inputs)||exactRefs(x.inputs,row.normalRefs))&&row.collateralRefs.length)return 'confirmed-invalid';
  return null;
 }
 async function sourceExistence(refs,head){
  const ids=[...new Set(refs.map(x=>x.split('#')[0]))];
  for(let i=0;i<ids.length;i+=16){
   const batch=ids.slice(i,i+16),rows=await txInfo(batch);need(rows.length===batch.length&&new Set(rows.map(x=>x.tx_hash)).size===batch.length);
   for(const id of batch){const x=rows.find(y=>y.tx_hash===id);need(confirmed(x,head,id));
    let outputs;if(applied(x)&&Array.isArray(x.outputs))outputs=x.outputs;else if(failed(x)&&x.collateral_output&&typeof x.collateral_output==='object'&&!Array.isArray(x.collateral_output))outputs=[x.collateral_output];else throw Error('native-terminal-unknown');
    for(const r of refs.filter(y=>y.startsWith(id+'#'))){const index=Number(r.split('#')[1]),matches=outputs.filter(o=>o.tx_index===index);need(matches.length===1&&/^addr_test1/.test(matches[0].payment_addr?.bech32??''));}
   }
  }
 }
 return async row=>{
  try{
   need(hash(row?.txHash)&&validNativeInputScope(row));
   const g=await query('genesis',null,1);need(g.length===1&&String(g[0].networkmagic)==='1'&&g[0].networkid==='Testnet'&&Number(g[0].systemstart)===1654041600);
   const head=await tip(),first=await txInfo([row.txHash]);need(first.length<=1);
   if(first.length){
    const state=inclusion(first[0],head,row);if(!state)return null;
    if(state==='confirmed-invalid')need(await unspent(row.collateralRefs,true));
    const fresh=await tip();need(fresh.height>=head.height&&fresh.slot>=head.slot);
    const second=await txInfo([row.txHash]);need(second.length===1&&inclusion(second[0],fresh,row)===state&&second[0].block_height===first[0].block_height&&second[0].absolute_slot===first[0].absolute_slot);
    if(state==='confirmed-invalid')need(await unspent(row.collateralRefs,true));
    return {state,txHash:row.txHash,verified:true,observedAtSlot:fresh.slot,block:second[0].block_height,confirmedDepth:fresh.height-second[0].block_height,collateralSpent:state==='confirmed-invalid'};
   }
   if(head.slot<=row.expiresAtSlot+120)return null;
   const refs=[...row.normalRefs,...row.collateralRefs];await sourceExistence(refs,head);need(await unspent(refs,false));
   const fresh=await tip();need(fresh.height>=head.height&&fresh.slot>=head.slot&&fresh.slot>row.expiresAtSlot+120);
   const again=await txInfo([row.txHash]);need(again.length===0&&await unspent(refs,false));
   return {state:'expired-unconfirmed',txHash:row.txHash,verified:true,observedAtSlot:fresh.slot,block:null,confirmedDepth:null,collateralSpent:false};
  }catch{return null;}
 };
}
