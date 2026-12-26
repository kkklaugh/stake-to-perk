import {Cardano,Serialization} from '@cardano-sdk/core';
import {createWalletPreparationLedger} from '../../../core/scripts/wallet-preparation-ledger.mjs';
const base='https://preprod.koios.rest/api/v1/';
const hash=/^[0-9a-f]{64}$/;
const addr=/^00[0-9a-f]{112}$/;
const amount=/^(0|[1-9][0-9]{0,15})$/;
const check=x=>{if(!x)throw Error('unverified-preprod');};
function uint(value){
 const n=BigInt(value);
 if(n<0n||n>18446744073709551615n)throw Error('coin-range');
 if(n<=23n)return n.toString(16).padStart(2,'0');
 for(const [limit,tag,bytes] of [[255n,'18',2],[65535n,'19',4],[4294967295n,'1a',8],[18446744073709551615n,'1b',16]])if(n<=limit)return tag+n.toString(16).padStart(bytes,'0');
}
export function nativePreprodChain(fetcher=fetch,now=Date.now){
 const ledger=createWalletPreparationLedger(fetcher,now);
 async function query(path,body){
  check(['genesis','address_info'].includes(path));
  const r=await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(12000),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  check(r.ok);const rows=await r.json();check(Array.isArray(rows));return rows;
 }
 async function genesis(){
  const rows=await query('genesis');const g=rows[0];
  check(rows.length===1&&String(g.networkmagic)==='1'&&g.networkid==='Testnet'&&Number(g.systemstart)===1654041600);
 }
 async function snapshot(address){
  check(addr.test(address));await genesis();
  const owner=Cardano.Address.fromBytes(address).toBech32(),head=await ledger.tip();
  const rows=await query('address_info',{_addresses:[owner]});
  if(!rows.length)return {network:'preprod',verifiedPreprod:true,address,balanceCbor:'00',utxos:[]};
  check(rows.length===1);const x=rows[0];
  check(x.address===owner&&x.script_address===false&&amount.test(x.balance)&&Array.isArray(x.utxo_set)&&x.utxo_set.length<=64);
  let sum=0n;const plain=[],seen=new Set();
  for(const u of x.utxo_set){
   check(hash.test(u.tx_hash)&&Number.isSafeInteger(u.tx_index)&&u.tx_index>=0&&u.tx_index<=65535&&amount.test(u.value)&&Array.isArray(u.asset_list));
   const ref=u.tx_hash+'#'+u.tx_index;check(!seen.has(ref));seen.add(ref);sum+=BigInt(u.value);
   if(!u.asset_list.length&&!u.datum_hash&&!u.inline_datum&&!u.reference_script)plain.push({txHash:u.tx_hash,outputIndex:u.tx_index,lovelace:u.value});
  }
  check(sum===BigInt(x.balance)&&plain.length<=32);
  const verified=plain.length?await ledger.proof(plain,owner,head):[];
  check(verified.length===plain.length&&plain.every(p=>verified.some(v=>v.txHash===p.txHash&&v.outputIndex===p.outputIndex&&v.lovelace===p.lovelace)));
  return {network:'preprod',verifiedPreprod:true,address,balanceCbor:uint(x.balance),utxos:plain.map(u=>'82825820'+u.txHash+uint(u.outputIndex)+'825839'+address+uint(u.lovelace))};
 }
 async function submit({cbor,expected,address,signal,guard,finalGuard}){
  check(addr.test(address)&&hash.test(expected)&&typeof cbor==='string'&&cbor.length<=90000&&/^(?:[a-f0-9]{2})+$/.test(cbor));
  const tx=Serialization.Transaction.fromCbor(cbor);check(tx.getId()===expected&&tx.isValid()&&tx.body().outputs().every(o=>o.address().getNetworkId()===0));
  await genesis();const head=await ledger.tip();check(Number.isSafeInteger(tx.body().ttl())&&tx.body().ttl()>head.slot+5);
  check(signal instanceof AbortSignal&&typeof guard==='function'&&typeof finalGuard==='function');
  await guard();signal.throwIfAborted();finalGuard();
  const r=await fetcher(base+'submittx',{method:'POST',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(20000)]),headers:{'content-type':'application/cbor'},body:Uint8Array.from(cbor.match(/../g),x=>parseInt(x,16))});
  if(!r.ok||await r.json()!==expected)throw Error('submission-unknown');
  return expected;
 }
 return {snapshot,submit};
}
