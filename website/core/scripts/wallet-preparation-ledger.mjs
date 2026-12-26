// Independent public chain proof; no authenticated provider, secrets or writes.
import {refKey} from './wallet-preparation-plan.mjs';
const base='https://preprod.koios.rest/api/v1/';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=v=>Number.isSafeInteger(v)&&v>=0;
const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v);
const check=v=>{if(!v)throw Error('wallet-preparation-ledger');};
// Actual Koios tx_info omits a top-level validity field. Key-only applied
// transactions have explicit empty script/collateral arrays and null return;
// normal Plutus inputs are applied only if every reported script was valid.
const empty=x=>Array.isArray(x)&&x.length===0;
const topValidity=tx=>tx&&(!Object.hasOwn(tx,'valid_contract')||tx.valid_contract===true);
const collateralAssets=value=>{try{const rows=typeof value==='string'&&value.length<=32768?JSON.parse(value):value;return Array.isArray(rows)&&rows.length<=64&&rows.every(a=>a&&typeof a.policy_id==='string'&&/^[0-9a-f]{56}$/.test(a.policy_id)&&typeof a.asset_name==='string'&&/^(?:[0-9a-f]{2}){0,32}$/.test(a.asset_name)&&amount(String(a.quantity))&&BigInt(a.quantity)>0n);}catch{return false;}};
const collateralShape=x=>x===null||Boolean(x&&typeof x==='object'&&!Array.isArray(x)&&typeof x.payment_addr?.bech32==='string'&&x.payment_addr.bech32.startsWith('addr_test1')&&amount(String(x.value))&&collateralAssets(x.asset_list));
const keyOnly=tx=>topValidity(tx)&&empty(tx.plutus_contracts)&&empty(tx.collateral_inputs)&&tx.collateral_output===null&&empty(tx.native_scripts);
const applied=tx=>keyOnly(tx)||Boolean(topValidity(tx)&&Array.isArray(tx.plutus_contracts)&&tx.plutus_contracts.length>0&&tx.plutus_contracts.every(s=>s&&s.valid_contract===true)&&Array.isArray(tx.collateral_inputs)&&tx.collateral_inputs.length>0&&Object.hasOwn(tx,'collateral_output')&&collateralShape(tx.collateral_output)&&Array.isArray(tx.native_scripts));
const preparedShape=tx=>keyOnly(tx)&&empty(tx.reference_inputs)&&empty(tx.assets_minted)&&empty(tx.certificates)&&empty(tx.withdrawals)&&empty(tx.proposal_procedures)&&empty(tx.voting_procedures)&&tx.treasury_donation==='0'&&tx.deposit==='0'&&tx.metadata===null;

export function createWalletPreparationLedger(fetcher=fetch,now=Date.now){
 async function query(path,body){
  check(['tip','tx_info','utxo_info'].includes(path)||/^epoch_params\?_epoch_no=\d+$/.test(path)||/^address_txs\?order=block_height\.desc,tx_hash\.asc&limit=100&offset=(0|100|200)$/.test(path));
  const r=await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  check(r.ok);const rows=await r.json();check(Array.isArray(rows));return rows;
 }
 async function tip(){
  const rows=await query('tip'),x=rows[0];check(rows.length===1&&integer(x.block_no)&&integer(x.abs_slot)&&integer(x.epoch_no)&&integer(x.block_time)&&now()/1000-x.block_time>=-10&&now()/1000-x.block_time<=120);
  return {height:x.block_no,slot:x.abs_slot,epoch:x.epoch_no};
 }
 async function protocol(head){
  const rows=await query('epoch_params?_epoch_no='+head.epoch),x=rows[0];check(rows.length===1&&x.epoch_no===head.epoch);
  const values={epoch:head.epoch,minFeeA:Number(x.min_fee_a),minFeeB:Number(x.min_fee_b),coinsPerUtxoSize:Number(x.coins_per_utxo_size),maxTxSize:Number(x.max_tx_size)};
  check(Object.values(values).every(integer)&&values.minFeeA>0&&values.minFeeB>0&&values.coinsPerUtxoSize>0&&values.maxTxSize>0);return values;
 }
 const txInfo=ids=>query('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true,_metadata:true,_withdrawals:true,_certs:true,_governance:true});
 // Koios address_txs includes consumed outputs, not just received ones.
 // Positive proof only: there is no inference from a missing or partial page.
 async function verifiedSpender(source,owner,sourceHeight,head,preparedHash){
  const seen=new Set();let previous=null;
  for(let offset=0;offset<300;offset+=100){
   const rows=await query('address_txs?order=block_height.desc,tx_hash.asc&limit=100&offset='+offset,{_addresses:[owner],_after_block_height:sourceHeight});
   check(rows.length<=100);
   for(const r of rows){
    check(hash(r.tx_hash)&&integer(r.epoch_no)&&integer(r.block_height)&&integer(r.block_time)&&r.block_height>=sourceHeight&&r.block_height<=head.height&&!seen.has(r.tx_hash)&&
      (!previous||r.block_height<previous.block_height||r.block_height===previous.block_height&&r.tx_hash>previous.tx_hash));
    seen.add(r.tx_hash);previous=r;
   }
   const eligible=rows.filter(r=>head.height-r.block_height>=6&&r.tx_hash!==source.txHash&&r.tx_hash!==preparedHash);
   for(let i=0;i<eligible.length;i+=20){
    const batch=eligible.slice(i,i+20),ids=batch.map(r=>r.tx_hash),history=await txInfo(ids);
    check(history.length===ids.length&&new Set(history.map(x=>x.tx_hash)).size===ids.length);
    for(const row of batch){
      const tx=history.find(x=>x.tx_hash===row.tx_hash);
      check(tx&&tx.block_height===row.block_height&&integer(tx.absolute_slot)&&tx.absolute_slot<=head.slot&&Array.isArray(tx.inputs)&&Array.isArray(tx.plutus_contracts)&&Array.isArray(tx.collateral_inputs)&&Object.hasOwn(tx,'collateral_output')&&collateralShape(tx.collateral_output)&&Array.isArray(tx.native_scripts));
      if(applied(tx)&&tx.inputs.some(x=>x.tx_hash===source.txHash&&x.tx_index===source.outputIndex&&x.payment_addr?.bech32===owner))return true;
    }
   }
   if(rows.length<100)break;
  }
  throw Error('wallet-preparation-spender-unverified');
 }
 async function proof(refs,owner,head,mode='current'){
  check(Array.isArray(refs)&&refs.length>=1&&refs.length<=32&&typeof owner==='string'&&owner.startsWith('addr_test1')&&refs.every(x=>hash(x.txHash)&&integer(x.outputIndex))&&new Set(refs.map(refKey)).size===refs.length);
  const ids=[...new Set(refs.map(r=>r.txHash))];
  const [history,unspent]=await Promise.all([txInfo(ids),query('utxo_info',{_utxo_refs:refs.map(refKey),_extended:mode==='expired'})]);
  check(history.length===ids.length&&new Set(history.map(x=>x.tx_hash)).size===ids.length&&unspent.length===refs.length&&new Set(unspent.map(x=>x.tx_hash+'#'+x.tx_index)).size===refs.length);
  return Promise.all(refs.map(async ({txHash,outputIndex})=>{
   const tx=history.find(x=>x.tx_hash===txHash),u=unspent.find(x=>x.tx_hash===txHash&&x.tx_index===outputIndex);
   check(tx&&integer(tx.block_height)&&head.height-tx.block_height>=6&&integer(tx.absolute_slot)&&tx.absolute_slot<=head.slot&&applied(tx)&&Array.isArray(tx.outputs)&&typeof u?.is_spent==='boolean'&&(mode!=='current'||u.is_spent===false));

   const out=tx.outputs.filter(x=>x.tx_index===outputIndex),o=out[0];
   check(out.length===1&&o.payment_addr?.bech32===owner&&amount(String(o.value))&&Array.isArray(o.asset_list)&&o.asset_list.length===0&&!o.datum_hash&&!o.inline_datum&&!o.reference_script);
   return {txHash,outputIndex,address:owner,lovelace:String(o.value),confirmed:true,unspent:!u.is_spent,blockHeight:tx.block_height};
  }));
 }
 async function confirm(receipt,owner){
  const head=await tip(),rows=await txInfo([receipt.txHash]);
  if(rows.length===0){if(head.slot<=receipt.expiresAtSlot+120)return {state:'pending'};const original=await proof(receipt.inputs,owner,head,'expired');if(original.some(x=>!x.unspent)){let conflict=false;for(const x of original.filter(x=>!x.unspent)){try{if(await verifiedSpender(x,owner,x.blockHeight,head,receipt.txHash)){conflict=true;break;}}catch{/* no proof for that input; another may prove conflict */}}check(conflict);}const fresh=await tip();check(fresh.slot>receipt.expiresAtSlot+120&&fresh.slot>=head.slot&&fresh.height>=head.height);const again=await txInfo([receipt.txHash]);if(again.length){check(again.length===1&&again[0].tx_hash===receipt.txHash);return {state:'pending'};}return {state:'expired-unconfirmed'};}
  check(rows.length===1&&rows[0].tx_hash===receipt.txHash&&integer(rows[0].block_height)&&preparedShape(rows[0]));
  if(head.height-rows[0].block_height<6)return {state:'pending'};
  const tx=rows[0];check(Array.isArray(tx.outputs)&&tx.outputs.length===2&&Array.isArray(tx.inputs)&&tx.inputs.length===receipt.inputs.length&&new Set(tx.inputs.map(i=>i.tx_hash+'#'+i.tx_index)).size===receipt.inputs.length&&receipt.inputs.every(i=>tx.inputs.some(x=>x.tx_hash===i.txHash&&x.tx_index===i.outputIndex)));
  const checked=await proof([{txHash:receipt.txHash,outputIndex:0},{txHash:receipt.txHash,outputIndex:1}],owner,head,'historical');
  check(checked[0].lovelace==='5000000'&&checked[1].lovelace===receipt.changeLovelace);
  return {state:'confirmed',outputs:checked};
 }
 return {tip,protocol,proof,confirm};
}
