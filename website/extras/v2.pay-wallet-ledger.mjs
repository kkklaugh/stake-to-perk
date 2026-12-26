// Independent browser read adapter for the reviewed compiled Pay Wallet V3 guard.
// Never obtain the previous ledger datum from the quote server alone.
import {payWalletPreviewOrigin,payWalletPublicOrigin,payWalletTermFields,reviewedPreviewPayWalletPin,reviewedPublicPayWalletPin,validReviewedPublicPayWalletPin} from '../core/scripts/pay-wallet-v3-pins.mjs';
// Compatibility exports are Preview-only fixtures. Runtime selection is from the
// shared independently reviewed source manifest and exact current HTTPS origin.
export const V3_POLICY=reviewedPreviewPayWalletPin.policy;
export const V3_SCRIPT=reviewedPreviewPayWalletPin.scriptAddress;
export const V3_KEEPER=reviewedPreviewPayWalletPin.keeperPayment;
export function reviewedPayWalletPin(url=globalThis.location?.href??payWalletPreviewOrigin){
 try{const u=new URL(url);if(u.protocol!=='https:'||u.username||u.password||u.port)return null;
  if(u.origin===payWalletPreviewOrigin)return reviewedPreviewPayWalletPin;
  if(u.origin===payWalletPublicOrigin&&validReviewedPublicPayWalletPin(reviewedPublicPayWalletPin))return reviewedPublicPayWalletPin;
 }catch{}return null;
}
const BASE='https://preprod.koios.rest/api/v1/';
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const amount=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v);
const ix=v=>Number.isSafeInteger(v)&&v>=0;
const cbor=v=>typeof v==='string'&&v.length>0&&v.length<=100000&&v.length%2===0&&/^[a-f0-9]+$/i.test(v);
export const pinnedV3Terms=(t,url)=>{const p=reviewedPayWalletPin(url);return !!p&&Object.entries(payWalletTermFields).every(([k,v])=>t?.[k]===v)&&t.policy===p.policy&&t.scriptAddress===p.scriptAddress&&t.keeperPayment===p.keeperPayment;};
export function makeIndependentV3Guard({fetcher=fetch,load=()=>import('/pay-wallet-v3-guard.mjs'),assertAssembled,payerAddress,origin=()=>globalThis.location?.href??payWalletPreviewOrigin}={}){
 let audited=null,loading=null;
 async function init(){if(audited)return true;if(loading)return loading;loading=(async()=>{try{const m=await load();if(typeof m.assertPinnedPayWalletV3Terms!=='function'||typeof m.assertPayWalletV3Quote!=='function'||typeof assertAssembled!=='function'||typeof payerAddress!=='function')return false;audited=m;return true;}catch{return false;}finally{loading=null;}})();return loading;}
 async function query(path,body){if(!['tip','tx_info','utxo_info'].includes(path))throw Error('koios-route');const res=await fetcher(BASE+path,{method:body?'POST':'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),...(body?{headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});if(!res.ok)throw Error('koios-unavailable');const rows=await res.json();if(!Array.isArray(rows))throw Error('koios-response');return rows;}
 async function tip(){const rows=await query('tip');if(rows.length!==1||!ix(rows[0].block_no)||!ix(rows[0].abs_slot))throw Error('koios-tip');return rows[0];}
 async function txInfo(txHash){if(!hash(txHash))throw Error('bad-reference');return query('tx_info',{_tx_hashes:[txHash],_inputs:true,_assets:true,_scripts:true});}
 async function prior(quote,terms,state){
  if(!pinnedV3Terms(terms,origin()))throw Error('policy-pin');
  const head=await tip();
  if(!ix(quote.validFromSlot)||!ix(quote.expiresAtSlot)||head.abs_slot<quote.validFromSlot||head.abs_slot>=quote.expiresAtSlot)throw Error('quote-expired-or-not-yet-valid');
  if(quote.action==='open'){if(quote.sourceVaultRef!==null||quote.priorDatumCbor!==null||!['not-created','closed'].includes(state?.state))throw Error('unexpected-prior-state');return null;}
  const ref=quote.sourceVaultRef;
  if(!hash(ref?.txHash)||!ix(ref?.outputIndex)||!hash(quote.walletId)||state?.state!=='open'||state.confirmed!==true||state.pendingTxHash||state.walletId!==quote.walletId||state.txHash!==ref.txHash)throw Error('state-changed');
  const [rows,unspent]=await Promise.all([txInfo(ref.txHash),query('utxo_info',{_utxo_refs:[ref.txHash+'#'+ref.outputIndex],_extended:false})]);
  if(rows.length!==1||unspent.length!==1||unspent[0].tx_hash!==ref.txHash||unspent[0].tx_index!==ref.outputIndex||unspent[0].is_spent!==false)throw Error('prior-spent-or-missing');
  const tx=rows[0];if(tx.tx_hash!==ref.txHash||!ix(tx.block_height)||head.block_no-tx.block_height<6||!ix(tx.absolute_slot)||tx.absolute_slot>head.abs_slot||!Array.isArray(tx.plutus_contracts)||!tx.plutus_contracts.some(x=>x.script_hash===terms.policy)||tx.plutus_contracts.some(x=>x.valid_contract!==true)||!Array.isArray(tx.outputs))throw Error('prior-unconfirmed');
  const out=tx.outputs.filter(x=>x.tx_index===ref.outputIndex);if(out.length!==1)throw Error('prior-output');const x=out[0],asset=x.asset_list?.[0];
  if(x.payment_addr?.bech32!==terms.scriptAddress||x.asset_list?.length!==1||asset.policy_id!==terms.policy||asset.asset_name!==quote.walletId||String(asset.quantity)!=='1'||!amount(String(x.value))||String(x.value)!==state.balanceLovelace||x.reference_script||!cbor(x.inline_datum?.bytes))throw Error('prior-output');
  // Compare the actual exact source datum CBOR, rather than a JSON re-encoding or an asserted quote value.
  if(x.inline_datum.bytes.toLowerCase()!==quote.priorDatumCbor?.toLowerCase())throw Error('prior-datum-mismatch');
  return {confirmed:true,unspent:true,address:terms.scriptAddress,assetPolicy:terms.policy,assetName:quote.walletId,txHash:ref.txHash,outputIndex:ref.outputIndex,lovelace:String(x.value),datumCbor:x.inline_datum.bytes.toLowerCase()};
 }
 const receipt=(p,r)=>{const pin=reviewedPayWalletPin(origin());return !!pin&&r?.network==='preprod'&&r.scheme==='dyad-pay-wallet-v3'&&r.policy===pin.policy&&r.walletId===p.walletId&&p.policy===pin.policy&&r.receipt?.txHash===p.txHash&&ix(r.receipt.observedAtSlot);};
 async function confirmedReceipt(p,r){
  if(!receipt(p,r)||r.receipt.state!=='confirmed'||r.receipt.confirmed!==true||!ix(r.receipt.block))return false;
  const [head,rows]=await Promise.all([tip(),txInfo(p.txHash)]);const tx=rows[0];
  return rows.length===1&&tx.tx_hash===p.txHash&&ix(tx.block_height)&&tx.block_height===r.receipt.block&&head.block_no-tx.block_height>=6&&ix(tx.absolute_slot)&&tx.absolute_slot<=head.abs_slot&&Array.isArray(tx.plutus_contracts)&&tx.plutus_contracts.some(x=>x.script_hash===p.policy)&&tx.plutus_contracts.every(x=>x.valid_contract===true);
 }
 async function expiredReceipt(p,r){
  if(!receipt(p,r)||r.receipt.state!=='expired-unconfirmed'||r.receipt.confirmed!==false||r.receipt.observedAtSlot<=p.expiresAtSlot+120)return false;
  const [head,rows]=await Promise.all([tip(),txInfo(p.txHash)]);return head.abs_slot>p.expiresAtSlot+120&&rows.length===0;
 }
 return {init,ready:()=>!!audited,assertQuote:async(quote,terms,intent,wallet,state)=>{if(!audited||!pinnedV3Terms(terms,origin()))throw Error('guard-unavailable');audited.assertPinnedPayWalletV3Terms(terms);const priorLedger=await prior(quote,terms,state);return audited.assertPayWalletV3Quote({quote,terms,intent,wallet,payerAddress:payerAddress(wallet.changeAddress),priorLedger});},
 assertAssembled:(...args)=>{if(!audited)throw Error('guard-unavailable');return assertAssembled(...args);},confirmedReceipt,expiredReceipt,
 // Test harness can exercise strict independent reads without real signer.
 prior};
}
