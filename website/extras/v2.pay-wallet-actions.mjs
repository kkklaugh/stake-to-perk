// Owner-side Pay Smart Wallet V3 transaction orchestration.
// No operation is permitted without exact isolated-host gating and a separate
// reviewed CBOR/state guard. It never creates a signer or bypasses wallet consent.
import {pinnedV3Terms,reviewedPayWalletPin} from './v2.pay-wallet-ledger.mjs';
const HOST='stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
const API='/api/v3/pay-wallet',SCHEME='dyad-pay-wallet-v3';
const actions=new Set(['open','topup','withdraw','mandate','cancel','close']);
const hex64=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const hex56=v=>typeof v==='string'&&/^[a-f0-9]{56}$/.test(v);
const bytes=v=>typeof v==='string'&&v.length>0&&v.length<=4000000&&v.length%2===0&&/^[a-f0-9]+$/i.test(v);
const integer=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v);
const address=v=>typeof v==='string'&&/^00[0-9a-f]{112}$/.test(v);
const qty=v=>{if(typeof v!=='string'||!/^\d{1,7}(?:\.\d{1,6})?$/.test(v.trim()))throw Error('invalid-amount');const[a,b='']=v.trim().split('.');const n=BigInt(a)*1000000n+BigInt(b.padEnd(6,'0'));if(n<=0n||n>1000000000000n)throw Error('invalid-amount');return n.toString();};
export const approvedPayWalletOrigin=url=>typeof url==='string'&&!!reviewedPayWalletPin(url);
export function stagedPayWalletOrigin(url=globalThis.location?.href){
 try{const u=new URL(url);return u.protocol==='https:'&&u.hostname===HOST&&!u.port&&!u.username&&!u.password;}catch{return false;}
}
const recoveryFields=['version','network','scheme','policy','scriptAddress','keeperPayment','walletId','openTxHash'];
export function validV3RecoveryReceipt(v,terms,walletId,openTxHash=null){return pinnedV3Terms(terms)&&v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===recoveryFields.length&&recoveryFields.every(k=>Object.hasOwn(v,k))&&v.version===1&&v.network==='preprod'&&v.scheme===SCHEME&&v.policy===terms.policy&&v.scriptAddress===terms.scriptAddress&&v.keeperPayment===terms.keeperPayment&&hex64(v.walletId)&&v.walletId===walletId&&hex64(v.openTxHash)&&(!openTxHash||v.openTxHash===openTxHash);}
export function publicV3RecoveryReceipt(v,terms,walletId,openTxHash=null){return validV3RecoveryReceipt(v,terms,walletId,openTxHash)?Object.fromEntries(recoveryFields.map(k=>[k,v[k]])):null;}
export function payWalletIntent(action,draft,state){
 if(!actions.has(action))throw Error('invalid-action');
 const selected=draft?.selection,body={action};
 if(action!=='open'){
  if(state?.state!=='open'||state.confirmed!==true||!hex64(state.walletId))throw Error('wallet-not-ready');
  body.walletId=state.walletId;
 } else if(!['not-created','closed'].includes(state?.state))throw Error('wallet-exists');
 if(['open','topup','withdraw'].includes(action))body.lovelace=qty(draft.value);
 if(action==='withdraw'&&(!integer(state.spendableLovelace)||BigInt(body.lovelace)>BigInt(state.spendableLovelace)))throw Error('insufficient-balance');
 if(action==='mandate'||action==='cancel'){
  if(!selected||typeof selected.shop!=='string'||!/^[a-f0-9]{32}$/.test(selected.shop))throw Error('invalid-merchant');
  body.shop=selected.shop;
  if(action==='mandate'){
   if(!['sPlus','sPro','sUltra'].includes(selected.tier)||!integer(selected.lovelace)||BigInt(selected.lovelace)<1n)throw Error('invalid-price');
   if(!address(selected.recipientAddress))throw Error('invalid-recipient');body.tier=selected.tier;body.lovelace=selected.lovelace;body.recipientAddress=selected.recipientAddress;
   if(state.mandates.some(m=>m.shop===body.shop&&(m.enabled||m.paidUntil>Date.now())))throw Error('authorization-exists');
   if(!integer(state.spendableLovelace)||BigInt(state.spendableLovelace)<BigInt(body.lovelace)+1000000n)throw Error('insufficient-balance');
  }else{
   if(!integer(selected.nonce)||!state.mandates.some(m=>m.shop===body.shop&&m.nonce===selected.nonce&&m.enabled))throw Error('state-changed');
   body.nonce=selected.nonce;
  }
 }
 return body;
}
export function v3QuoteEnvelope(q,terms,intent){
 if(q?.network!=='preprod'||q.scheme!==SCHEME||q.policy!==terms.policy||q.action!==intent.action||(!hex64(q.walletId))||(intent.walletId&&q.walletId!==intent.walletId)||!hex64(q.txHash)||!bytes(q.unsignedCbor)||typeof q.ticket!=='string'||q.ticket.length<16||q.ticket.length>250000||!Number.isSafeInteger(q.expiresAtSlot)||!Number.isSafeInteger(q.validFromSlot)||q.validFromSlot<0||q.expiresAtSlot<=q.validFromSlot)throw Error('quote-envelope');
 const fields=['feeLovelace','collateralInputLovelace','collateralAtRiskLovelace','collateralReturnLovelace','balanceBeforeLovelace','balanceAfterLovelace','minimumStateLovelace','spendableLovelace'];if(!fields.every(k=>integer(q[k])))throw Error('quote-envelope');
 const fee=BigInt(q.feeLovelace),risk=BigInt(q.collateralAtRiskLovelace),coll=BigInt(q.collateralInputLovelace),ret=BigInt(q.collateralReturnLovelace);
 if(fee<=0n||fee>1000000n||risk>2000000n||coll-risk!==ret||risk>0n&&coll<5000000n)throw Error('quote-risk');
 if(intent.action==='mandate'&&(q.shop!==intent.shop||q.tier!==intent.tier||q.lovelace!==intent.lovelace)||intent.action==='cancel'&&(q.shop!==intent.shop||q.nonce!==intent.nonce))throw Error('quote-intent');
 return q;
}
const pendingKey=(owner,policy)=>'dyad-preprod:pay-wallet-v3:pending:'+owner+':'+policy;
function pendingReceipt(v,owner,policy){return v?.owner===owner&&v.policy===policy&&v.scheme===SCHEME&&actions.has(v.action)&&hex64(v.txHash)&&hex64(v.walletId)&&Number.isSafeInteger(v.expiresAtSlot)&&v.expiresAtSlot>0?v:null;}
export function bindV3OwnerActions({request,context,guard,storage=globalThis.localStorage,origin=()=>globalThis.location?.href}){
 let flight=null,prepared=null;
 const kid=()=>context()?.active??null;
 const enabled=(terms,action='open')=>approvedPayWalletOrigin(origin())&&pinnedV3Terms(terms,origin())&&actions.has(action)&&terms.uiEnabled===true&&(['cancel','withdraw','close'].includes(action)||terms.writesEnabled===true)&&hex56(terms.policy)&&guard?.ready?.()===true&&typeof guard?.assertQuote==='function'&&typeof guard?.assertAssembled==='function'&&typeof guard?.confirmedReceipt==='function'&&typeof guard?.expiredReceipt==='function';
 const assertCurrent=async captured=>{const now=context();if(!now?.accessPass||now.active!==captured.active||typeof now.snapshot!=='function'||typeof now.sign!=='function'||typeof now.submit!=='function')throw Error('wallet-changed');const snap=await now.snapshot({identityOnly:true});if(kid()!==captured.active||snap.networkId!==0||snap.changeAddress!==captured.owner)throw Error('wallet-changed');return now;};
 async function capture(){const ctx=context();if(!ctx?.accessPass||!ctx.active||typeof ctx.snapshot!=='function')throw Error('wallet-changed');const wallet=await ctx.snapshot({identityOnly:true});if(kid()!==ctx.active||wallet.networkId!==0||!address(wallet.changeAddress))throw Error('wallet-changed');return {active:ctx.active,owner:wallet.changeAddress};}
 function pending(owner,terms){if(!address(owner)||!hex56(terms?.policy))return null;const raw=storage.getItem(pendingKey(owner,terms.policy));if(raw===null)return null;const verified=pendingReceipt(JSON.parse(raw),owner,terms.policy);if(!verified)throw Error('pending-storage');return verified;}
 function writePending(v){storage.setItem(pendingKey(v.owner,v.policy),JSON.stringify(v));if(!pendingReceipt(JSON.parse(storage.getItem(pendingKey(v.owner,v.policy))),v.owner,v.policy))throw Error('pending-storage');}
 const clear=()=>{prepared=null;};
 async function quote(terms,intent,state){
  if(!enabled(terms,intent.action)||flight)throw Error('unavailable');prepared=null;const token=flight={};
  try{const captured=await capture();if(pending(captured.owner,terms))throw Error('pending-confirmation');const ctx=await assertCurrent(captured);const wallet=await ctx.snapshot({allowEmpty:false});if(wallet.changeAddress!==captured.owner||wallet.networkId!==0||!Array.isArray(wallet.utxos)||!wallet.utxos.length||kid()!==captured.active)throw Error('wallet-changed');
   const {action,recipientAddress:expectedRecipient,...body}=intent;const result=v3QuoteEnvelope(await request(API+'/'+action+'-quote',{...body,wallet,accessPass:ctx.accessPass}),terms,intent);await assertCurrent(captured);
   await guard.assertQuote(result,terms,intent,wallet,state);await assertCurrent(captured);
   prepared={captured,terms,intent,state,result};return result;
  }finally{if(token===flight)flight=null;}
 }
 async function sign(expected,terms,currentState){
  if(!enabled(terms,expected?.action)||flight||prepared?.result!==expected||prepared.terms.policy!==terms.policy)throw Error('quote-stale');
  const p=prepared,token=flight={};prepared=null;
  try{
   const ctx=await assertCurrent(p.captured);if(pending(p.captured.owner,p.terms))throw Error('pending-confirmation');
   const wallet=await ctx.snapshot({allowEmpty:false});await assertCurrent(p.captured);
   // Repeat independent validation with latest owner UTxOs and current state.
   await guard.assertQuote(p.result,terms,p.intent,wallet,currentState);await assertCurrent(p.captured);
   const witness=await ctx.sign(p.result.unsignedCbor,{identityOnly:true,intentEnvelope:{kind:'pay-wallet-v3',quote:p.result,terms,intent:p.intent,state:currentState}});if(!bytes(witness))throw Error('invalid-witness');
   await assertCurrent(p.captured);
   const a=await request(API+'/assemble',{ticket:p.result.ticket,witness});
   if(a?.scheme!==SCHEME||a.action!==p.result.action||a.walletId!==p.result.walletId||a.txHash!==p.result.txHash||!bytes(a.signedCbor))throw Error('assembly-mismatch');
   await guard.assertAssembled(p.result.unsignedCbor,a.signedCbor,p.result.txHash);
   const current=await assertCurrent(p.captured);
   const recoveryReceipt=a.action==='open'?publicV3RecoveryReceipt(a.recoveryReceipt,p.terms,a.walletId,a.txHash):null;
   if(a.action==='open'&&!recoveryReceipt)throw Error('recovery-receipt-mismatch');
   const receipt={owner:p.captured.owner,scheme:SCHEME,policy:p.terms.policy,walletId:a.walletId,action:a.action,txHash:a.txHash,expiresAtSlot:p.result.expiresAtSlot,...(a.action==='open'?{recoveryReceipt}:{})};writePending(receipt);
   try{await current.submit(a.signedCbor);}catch{/* The transaction may have reached Preprod. The receipt remains pending. */}
   return receipt;
  }finally{if(token===flight)flight=null;}
 }
 async function confirm(owner,terms,status){
  // A read-only proof from the reviewed receipt guard is mandatory even if
  // the wallet returned a tx ID. Never clear an ambiguous submission locally.
  const p=pending(owner,terms);if(!p||!approvedPayWalletOrigin(origin()))return null;
  const captured=await capture();if(captured.owner!==owner)return null;
  if(typeof guard?.confirmedReceipt!=='function'||typeof guard?.expiredReceipt!=='function')return p;
  const ctx=await assertCurrent(captured),wallet=await ctx.snapshot({identityOnly:true});const result=await request(API+'/status',{wallet,accessPass:ctx.accessPass,walletId:p.walletId,txHash:p.txHash,expiresAtSlot:p.expiresAtSlot});
  await assertCurrent(captured);
  if(await guard.confirmedReceipt(p,result,status)===true||await guard.expiredReceipt(p,result,status)===true){
   await assertCurrent(captured);const same=pending(owner,terms);if(same?.txHash===p.txHash)storage.removeItem(pendingKey(owner,terms.policy));return null;
  }
  return p;
 }
 return {enabled,quote,sign,pending,confirm,clear,busy:()=>Boolean(flight)};
}
