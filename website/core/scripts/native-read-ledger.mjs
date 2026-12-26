// Read-only confirmed pure ADA output proof extracted from tested snapshot; no tx builder or mutation.
const refKey=x=>x.txHash+'#'+x.outputIndex;
const base='https://preprod.koios.rest/api/v1/';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v);
const check=v=>{if(!v)throw Error('native-read-ledger');};
// Actual Koios tx_info omits a top-level validity field. Key-only applied
// transactions have explicit empty script/collateral arrays and null return;
// normal Plutus inputs are applied only if every reported script was valid.
const empty=x=>Array.isArray(x)&&x.length===0;
const topValidity=tx=>tx&&(!Object.hasOwn(tx,'valid_contract')||tx.valid_contract===true);
const collateralAssets=value=>{try{const rows=typeof value==='string'&&value.length<=32768?JSON.parse(value):value;return Array.isArray(rows)&&rows.length<=64&&rows.every(a=>a&&typeof a.policy_id==='string'&&/^[0-9a-f]{56}$/.test(a.policy_id)&&typeof a.asset_name==='string'&&/^(?:[0-9a-f]{2}){0,32}$/.test(a.asset_name)&&amount(String(a.quantity))&&BigInt(a.quantity)>0n);}catch{return false;}};
const collateralShape=x=>x===null||Boolean(x&&typeof x==='object'&&!Array.isArray(x)&&typeof x.payment_addr?.bech32==='string'&&x.payment_addr.bech32.startsWith('addr_test1')&&amount(String(x.value))&&collateralAssets(x.asset_list));
const keyOnly=tx=>topValidity(tx)&&empty(tx.plutus_contracts)&&empty(tx.collateral_inputs)&&tx.collateral_output===null&&empty(tx.native_scripts);
const applied=tx=>keyOnly(tx)||Boolean(topValidity(tx)&&Array.isArray(tx.plutus_contracts)&&tx.plutus_contracts.length>0&&tx.plutus_contracts.every(s=>s&&s.valid_contract===true)&&Array.isArray(tx.collateral_inputs)&&tx.collateral_inputs.length>0&&Object.hasOwn(tx,'collateral_output')&&collateralShape(tx.collateral_output)&&Array.isArray(tx.native_scripts));
export function createNativeReadLedger(fetcher=fetch,now=Date.now){
 async function query(path,body){
  check(['tip','tx_info','utxo_info'].includes(path));
  const r=await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  check(r.ok&&/^application\/json(?:\s*;|$)/i.test(r.headers.get('content-type')??''));const len=r.headers.get('content-length');check(len===null||/^\d+$/.test(len)&&Number(len)<=2097152);const reader=r.body?.getReader();check(reader);let size=0;const parts=[];try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>2097152){await reader.cancel();throw Error('native-read-ledger');}parts.push(value);}}finally{reader.releaseLock();}const rows=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size)));check(Array.isArray(rows));return rows;
 }
 async function tip(){
  const rows=await query('tip'),x=rows[0];check(rows.length===1&&integer(x.block_no)&&integer(x.abs_slot)&&integer(x.epoch_no)&&integer(x.block_time)&&now()/1000-x.block_time>=-10&&now()/1000-x.block_time<=120);
  return {height:x.block_no,slot:x.abs_slot,epoch:x.epoch_no};
 }
 const txInfo=ids=>query('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true,_metadata:true,_withdrawals:true,_certs:true,_governance:true});
 async function proof(refs,owner,head){
  check(Array.isArray(refs)&&refs.length>=1&&refs.length<=32&&typeof owner==='string'&&owner.startsWith('addr_test1')&&refs.every(x=>hash(x.txHash)&&integer(x.outputIndex))&&new Set(refs.map(refKey)).size===refs.length);
  const ids=[...new Set(refs.map(r=>r.txHash))];
  const [history,unspent]=await Promise.all([txInfo(ids),query('utxo_info',{_utxo_refs:refs.map(refKey),_extended:false})]);
  check(history.length===ids.length&&new Set(history.map(x=>x.tx_hash)).size===ids.length&&unspent.length===refs.length&&new Set(unspent.map(x=>x.tx_hash+'#'+x.tx_index)).size===refs.length);
  return Promise.all(refs.map(async ({txHash,outputIndex})=>{
   const tx=history.find(x=>x.tx_hash===txHash),u=unspent.find(x=>x.tx_hash===txHash&&x.tx_index===outputIndex);
   check(tx&&integer(tx.block_height)&&head.height-tx.block_height>=6&&integer(tx.absolute_slot)&&tx.absolute_slot<=head.slot&&applied(tx)&&Array.isArray(tx.outputs)&&typeof u?.is_spent==='boolean'&&u.is_spent===false);

   const out=tx.outputs.filter(x=>x.tx_index===outputIndex),o=out[0];
   check(out.length===1&&o.payment_addr?.bech32===owner&&amount(String(o.value))&&Array.isArray(o.asset_list)&&o.asset_list.length===0&&!o.datum_hash&&!o.inline_datum&&!o.reference_script);
   return {txHash,outputIndex,address:owner,lovelace:String(o.value),confirmed:true,unspent:!u.is_spent,blockHeight:tx.block_height};
  }));
 }
 return {tip,proof};
}
