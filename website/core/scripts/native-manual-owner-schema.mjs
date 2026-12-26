// Additive private catalog JSON schema only; no SQL or new store.
import {manualHash as hash,manualExact as exact} from './native-manual-owner-wire.mjs';
import {validNativeInputScope} from './native-owner-terminal.mjs';
const int=x=>Number.isSafeInteger(x)&&x>=0;
export const pending=new Set(['reserved','consented','attempted']),terminal=new Set(['confirmed','confirmed-invalid','expired-unconfirmed']);
const rowFields=['addressDigest','ownerKey','sessionBinding','nonce','proofDigest','scope','ticketDigest','fromTx','fromIndex','normalRefs','collateralRefs','validFromSlot','expiresAtSlot','phase','consentDigest','signedDigest','witnessDigest','journalDigest','terminal'];
const scopeFields=['action','walletId','hash','quoteDigest','unsignedDigest','expiresAtSlot'];
export const sameScope=(a,b)=>exact(a,scopeFields)&&exact(b,scopeFields)&&scopeFields.every(k=>a[k]===b[k]);
export const validScope=x=>exact(x,scopeFields)&&['open','topup','close'].includes(x.action)&&['walletId','hash','quoteDigest','unsignedDigest'].every(k=>hash(x[k]))&&int(x.expiresAtSlot);
export const validProof=p=>exact(p,['signature','key'])&&typeof p.signature==='string'&&/^(?:[a-f0-9]{2}){1,4096}$/.test(p.signature)&&typeof p.key==='string'&&/^(?:[a-f0-9]{2}){1,1024}$/.test(p.key);
export const validTerminal=t=>exact(t,['state','txHash','verified','observedAtSlot','block','confirmedDepth','collateralSpent'])&&terminal.has(t.state)&&hash(t.txHash)&&t.verified===true&&int(t.observedAtSlot)&&(t.state==='expired-unconfirmed'?t.block===null&&t.confirmedDepth===null&&t.collateralSpent===false:int(t.block)&&int(t.confirmedDepth)&&t.confirmedDepth>=6&&t.collateralSpent===(t.state==='confirmed-invalid'));
export function validNativeManualRows(rows){
 return rows===undefined||Array.isArray(rows)&&rows.length<=24&&rows.every(r=>exact(r,rowFields)&&['addressDigest','ownerKey','sessionBinding','nonce','proofDigest','ticketDigest'].every(k=>hash(r[k]))&&validScope(r.scope)&&validNativeInputScope(r)&&r.collateralRefs.length===1&&r.expiresAtSlot===r.scope.expiresAtSlot&&r.expiresAtSlot-r.validFromSlot===90&&
 (r.scope.action==='open'?r.fromTx===null&&r.fromIndex===null:hash(r.fromTx)&&int(r.fromIndex)&&r.normalRefs.includes(r.fromTx+'#'+r.fromIndex))&&
 (pending.has(r.phase)?r.terminal===null:terminal.has(r.phase)&&validTerminal(r.terminal)&&r.terminal.state===r.phase&&r.terminal.txHash===r.scope.hash)&&
 (r.phase==='reserved'?r.consentDigest===null:r.phase==='consented'||r.phase==='attempted'?hash(r.consentDigest):r.consentDigest===null||hash(r.consentDigest))&&((r.signedDigest===null&&r.witnessDigest===null&&r.journalDigest===null&&r.phase!=='attempted')||(hash(r.signedDigest)&&hash(r.witnessDigest)&&hash(r.journalDigest)&&hash(r.consentDigest)&&!['reserved','consented'].includes(r.phase))))&&
 new Set(rows.map(r=>r.nonce)).size===rows.length&&new Set(rows.map(r=>r.scope.hash)).size===rows.length&&new Set(rows.filter(r=>pending.has(r.phase)).map(r=>r.ownerKey)).size===rows.filter(r=>pending.has(r.phase)).length;
}
export function manualPayLink(state,r){const pay=(state.payWallets??[]).find(x=>x.walletId===r.scope.walletId&&x.key===r.ownerKey);return !!pay&&(r.scope.action==='open'?pay.openTxHash===r.scope.hash&&pay.until===r.expiresAtSlot:pay.pending?.txHash===r.scope.hash&&pay.pending.fromTx===r.fromTx&&pay.pending.until===r.expiresAtSlot&&pay.pending.action===r.scope.action);}
// A separate finite recovery headroom, not shared with quote admissions.
export const manualTombstoneLimit=64;
export function validNativeManualTombstones(xs){
 return xs===undefined||Array.isArray(xs)&&xs.length<=manualTombstoneLimit&&xs.every(x=>exact(x,['nonce','addressDigest','cancelledAt','proofDigest'])&&[x.nonce,x.addressDigest,x.proofDigest].every(hash)&&int(x.cancelledAt))&&new Set(xs.map(x=>x.nonce)).size===xs.length;
}
export function validNativeManualCatalog(state){
 const rows=state?.nativeManualIntents??[],tombs=state?.nativeManualNonceTombstones??[];
 return validNativeManualRows(state?.nativeManualIntents)&&validNativeManualTombstones(state?.nativeManualNonceTombstones)&&rows.every(r=>!tombs.some(t=>t.nonce===r.nonce))&&rows.filter(r=>pending.has(r.phase)).every(r=>manualPayLink(state,r));
}
