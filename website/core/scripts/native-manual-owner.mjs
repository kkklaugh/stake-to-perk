// Bounded direct owner-only Preprod acceptance. Detached source; no live
// router or server-authorized spend. Existing catalog CAS, no SQL/new store.
import {Cardano} from '@cardano-sdk/core';
import {walletIdentity} from './evergreen-policy.mjs';
import {assertPayWalletV3Quote,assertPinnedPayWalletV3Terms} from './pay-wallet-v3-guard.mjs';
import {validNativeInputScope} from './native-owner-terminal.mjs';
import {nativeManualParent,nativeManualVersion,nativeManualOwnerPin,manualOwner,manualHash as hash,manualDigest as digest,manualExact as exact,manualIntent,manualCanonical,manualQuoteConsentBytes,manualScope,manualAttemptBytes,manualOwnerConsentBytes,manualJournalDigest,manualCancelUnreservedBytes,manualOwnerScopeCommitment} from './native-manual-owner-wire.mjs';
import {validNativeManualRows,validNativeManualCatalog,manualPayLink as matchPay,pending,terminal,sameScope,validScope,validProof,validTerminal,manualTombstoneLimit} from './native-manual-owner-schema.mjs';
const purpose='native-manual-owner-ticket-v1',int=x=>Number.isSafeInteger(x)&&x>=0,need=x=>{if(!x)throw Error('native-manual-owner-denied');};
const same=(a,b)=>a&&b&&a.payment===b.payment&&a.stake===b.stake;
// Existing stage canonical origin only. Detached static null pin, no env-only
// enable, ordinary stage writes/charges/enrollment must be off.
export function nativeManualScope(env,origin,scope,pin=nativeManualOwnerPin,{statusOnly=false}={}){
 const namespace=env.DYAD_AUTOPAY_CATALOG_NAMESPACE,ownerDigest=env.DYAD_NATIVE_MANUAL_OWNER_DIGEST,salt=env.DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT;
 if(!pin||Object.hasOwn(pin,'namespace')||Object.hasOwn(pin,'ownerDigest')||!hash(pin.ownerScopeCommitment)||! /^[a-f0-9]{32}$/.test(namespace??'')||!hash(ownerDigest)||!hash(salt)||salt===ownerDigest||Object.entries(env).some(([k,v])=>k!=='DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT'&&/^(?:DYAD_|BLOB_)/.test(k)&&v===salt)||manualOwnerScopeCommitment({namespace,ownerDigest,salt})!==pin.ownerScopeCommitment||origin!==nativeManualParent||env.VERCEL_PROJECT_ID!=='prj_EYivUZaVUygMTVNrrihY5OFMLzhj'||env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='staging-pay-wallet-v3'||env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN!==origin||(!statusOnly&&env.DYAD_NATIVE_MANUAL_OWNER_ENABLED!=='1')||env.DYAD_PAY_WALLET_V3_WRITES!=='0'||env.DYAD_PAY_WALLET_V3_CHARGES!=='0'||env.DYAD_AUTOPAY_ENROLLMENT!=='0'||scope?.walletV3?.mode!=='preview'||scope.walletV3.writesEnabled||scope.walletV3.chargesEnabled||scope.namespace!==namespace||scope.path!=='dyad-evergreen-pay-wallet-v3-preview/'+namespace+'/catalog-v1.json')return null;
 return Object.freeze({...pin,namespace,ownerDigest});
}
export function createNativeManualOwnerApi({walletChain,accounting,read,write,snapshot,seal,open,verifyProof,verifySigner,verifyAttemptAttestation,proveTerminal,preparationFence,allowedOwnerDigest,authorize,clock=Date.now}={}){
 if(!walletChain||!accounting||!hash(allowedOwnerDigest)||![read,write,snapshot,seal,open,verifyProof,verifySigner,verifyAttemptAttestation,proveTerminal,preparationFence,authorize,clock,walletChain.clock,walletChain.quote,walletChain.verifyNativeOwnerPreview].every(x=>typeof x==='function'))return null;
 const terms=walletChain.terms;try{assertPinnedPayWalletV3Terms(terms,nativeManualParent);}catch{return null;}
 const allowed=owner=>manualOwner(owner)&&digest(owner)===allowedOwnerDigest;
 const guard=async (phase,x)=>{need(allowed(x.owner)&&hash(x.sessionBinding)&&await authorize(phase,x)===true&&await verifySigner(phase,x)===true);};
 const current=async()=>{const c=await read(true);need(c?.version!==undefined&&validNativeManualCatalog(c.state));return c;};
 const commit=async(c,state)=>{need(validNativeManualCatalog(state));try{need(await write(c.version,state)===true);}catch{throw Error('native-manual-reservation-unknown');}};
 async function quote(x){
  need(exact(x,['owner','sessionBinding','nonce','issuedAt','intent','proof'])&&hash(x.nonce)&&int(x.issuedAt)&&x.issuedAt<=clock()+1000&&clock()-x.issuedAt<=60000&&validProof(x.proof));const intent=manualIntent(x.intent);
  await guard('quote',x);need(await verifyProof(x.proof,x.owner,manualQuoteConsentBytes(x))===true);
  const c=await current(),rows=c.state.nativeManualIntents??[],member=walletIdentity(x.owner),key=accounting.ownerKey(member);
  need(!c.state.nativeManualNonceTombstones?.some(t=>t.nonce===x.nonce)&&member&&!preparationFence(c.state,member)&&!rows.some(r=>r.nonce===x.nonce||r.ownerKey===key&&pending.has(r.phase))&&rows.length<24&&(intent.action==='close'||rows.filter(r=>r.scope.action!=='close').length<16));
  const head=await walletChain.clock(),payRows=c.state.payWallets??[],related=accounting.related(c.state,member);
  let latest=null,prior=null,source=null,state={state:'not-created'};
  if(intent.action==='open'){
   const records=await Promise.all(related.map(r=>accounting.inspect(r,head)));need(!records.some(r=>r.blocking||r.pending)&&related.length<12&&payRows.length<120);if(records.some(r=>r.latest?.confirmed&&r.latest.closed))state={state:'closed'};
  }else{
   source=related.find(r=>r.walletId===intent.walletId&&r.key===key);need(source);
   const observed=await accounting.inspect(source,head);latest=observed.latest;
   need(!observed.pending&&latest?.confirmed&&!latest.closed&&latest.utxo&&latest.state.owner===member.payment&&same(latest.state.refund,member)&&walletChain.authentic(latest.state)&&await walletChain.verifyUnspent(latest)===true);
   prior={confirmed:true,unspent:true,address:terms.scriptAddress,assetPolicy:terms.policy,assetName:source.walletId,txHash:latest.utxo.input.txHash,outputIndex:latest.utxo.input.outputIndex,datumCbor:latest.utxo.output.plutusData,lovelace:String(latest.coin)};
   state={state:'open',confirmed:true,pendingTxHash:null,walletId:source.walletId,txHash:latest.txHash,balanceLovelace:String(latest.coin)};
  }
  const s=await snapshot(x.owner);need(s?.network==='preprod'&&s.verifiedPreprod===true&&s.address===x.owner&&Array.isArray(s.utxos)&&s.utxos.length<=32&&s.utxos.every(u=>typeof u==='string'&&/^(?:[0-9a-f]{2})+$/.test(u)));
  const wallet={networkId:0,changeAddress:x.owner,utxos:s.utxos};
  await guard('quote',x);const built=await walletChain.quote(intent.action,{wallet,head,...(latest?{latest}:{}),...(intent.lovelace?{amount:intent.lovelace}:{})}),summary=built.summary;
  need(BigInt(summary.collateralAtRiskLovelace)<=1500000n&&(intent.action==='close'||BigInt(summary.balanceAfterLovelace)<=50000000n));
  need(assertPayWalletV3Quote({quote:summary,terms,intent,wallet,payerAddress:Cardano.Address.fromBytes(x.owner).toBech32(),priorLedger:prior},nativeManualParent)===true);
  const packet={network:'preprod',parent:nativeManualParent,owner:x.owner,quote:summary,terms:{...terms},intent,state},scope=manualScope(packet);
  const refs=await walletChain.verifyNativeOwnerPreview(built.preview,summary.unsignedCbor,x.owner);need(validNativeInputScope(refs)&&refs.collateralRefs.length===1&&refs.expiresAtSlot===scope.expiresAtSlot&&refs.validFromSlot===summary.validFromSlot);
  const fresh=await walletChain.clock();need(fresh.slot>=head.slot&&fresh.slot+50<scope.expiresAtSlot&&walletChain.wallSlot()+50<scope.expiresAtSlot);
  const claim={version:nativeManualVersion,origin:nativeManualParent,owner:x.owner,sessionBinding:x.sessionBinding,nonce:x.nonce,scope,preview:built.preview,unsigned:summary.unsignedCbor,expires:clock()+120000};
  const ticket=seal(purpose,claim);need(typeof ticket==='string'&&ticket.length<=206000);
  const row={addressDigest:digest(x.owner),ownerKey:key,sessionBinding:x.sessionBinding,nonce:x.nonce,proofDigest:digest(manualCanonical(x.proof)),scope,ticketDigest:digest(ticket),fromTx:latest?.txHash??null,fromIndex:latest?.utxo.input.outputIndex??null,...refs,phase:'reserved',consentDigest:null,signedDigest:null,witnessDigest:null,journalDigest:null,terminal:null};
  let updated;
  if(intent.action==='open'){need(!payRows.some(r=>r.walletId===scope.walletId));updated=[...payRows,{walletId:scope.walletId,key,openTxHash:scope.hash,until:scope.expiresAtSlot}];}
  else updated=payRows.map(r=>r===source?{...r,pending:{txHash:scope.hash,fromTx:row.fromTx,until:scope.expiresAtSlot,action:intent.action}}:r);
  need(validNativeManualRows([...rows,row])&&matchPay({...c.state,payWallets:updated},row));
  await guard('quote',x);need((await current()).version===c.version&&walletChain.wallSlot()+50<scope.expiresAtSlot);
  // Entire exact reservation + original normal/collateral refs same CAS,
  // no unsigned quote leaves server if CAS response unknown.
  await commit(c,{...c.state,payWallets:updated,nativeManualIntents:[...rows,row]});
  await guard('quote',x);need(walletChain.wallSlot()+50<scope.expiresAtSlot);
  return {...packet,ticket};
 }
 function ticketFor(x){
  const c=open(purpose,x.ticket,nativeManualParent);need(c&&c.version===nativeManualVersion&&c.owner===x.owner&&c.sessionBinding===x.sessionBinding&&sameScope(c.scope,x.scope)&&x.reservationId===x.ticketDigest&&digest(x.ticket)===x.ticketDigest&&digest(c.unsigned)===x.scope.unsignedDigest&&clock()<c.expires);
  return c;
 }
 async function exactReserved(x,phase){
  await guard(phase,x);need(typeof x.ticket==='string'&&x.ticket.length<=206000&&validScope(x.scope)&&hash(x.ticketDigest));const claim=ticketFor(x),c=await current(),r=c.state.nativeManualIntents?.find(r=>r.scope.hash===x.scope.hash);
  need((phase==='confirm'?['reserved','consented'].includes(r?.phase):phase==='attempt-check'?r?.phase==='attempted':r?.phase==='consented')&&r.addressDigest===digest(x.owner)&&r.sessionBinding===x.sessionBinding&&r.ticketDigest===x.ticketDigest&&sameScope(r.scope,x.scope)&&matchPay(c.state,r));
  const refs=await walletChain.verifyNativeOwnerPreview(claim.preview,claim.unsigned,x.owner);need(validNativeInputScope(refs)&&refs.expiresAtSlot===r.expiresAtSlot&&refs.validFromSlot===r.validFromSlot&&manualCanonical(refs.normalRefs)===manualCanonical(r.normalRefs)&&manualCanonical(refs.collateralRefs)===manualCanonical(r.collateralRefs));
  const fresh=await walletChain.clock();need(fresh.slot+50<r.expiresAtSlot&&walletChain.wallSlot()+50<r.expiresAtSlot);
  await guard(phase,x);need((await current()).version===c.version);return {c,r};
 }
 async function confirm(x){
  need(exact(x,['ticket','owner','sessionBinding','scope','ticketDigest','reservationId','proof'])&&validProof(x.proof));const {c,r}=await exactReserved(x,'confirm');
  need(await verifyProof(x.proof,x.owner,manualOwnerConsentBytes(x))===true);
  const consentDigest=digest(manualCanonical(x.proof));
  await guard('confirm',x);need((await current()).version===c.version&&walletChain.wallSlot()+50<r.expiresAtSlot);
  if(r.phase==='consented')need(r.consentDigest===consentDigest);
  else await commit(c,{...c.state,nativeManualIntents:c.state.nativeManualIntents.map(y=>y===r?{...r,phase:'consented',consentDigest}:y)});
  await guard('confirm',x);return {status:'reserved',txHash:x.scope.hash,reservationId:x.ticketDigest};
 }
 async function attempt(x){
  need(exact(x,['ticket','owner','sessionBinding','scope','ticketDigest','reservationId','consentDigest','signedDigest','witnessDigest','journalDigest','attestedAt','attestation'])&&hash(x.consentDigest)&&hash(x.signedDigest)&&hash(x.witnessDigest)&&x.journalDigest===manualJournalDigest(x)&&int(x.attestedAt)&&x.attestedAt<=clock()+1000&&clock()-x.attestedAt<=15000);
  const {c,r}=await exactReserved(x,'attempt');need(r.consentDigest===x.consentDigest&&await verifyAttemptAttestation(x,manualAttemptBytes(x))===true);
  await guard('attempt',x);need(walletChain.wallSlot()+50<r.expiresAtSlot&&(await current()).version===c.version);
  // ONE authoritative CAS winner. Lost response remains unknown and never
  // grants permission on replay; signer relay must not submit if uncertain.
  const next={...r,phase:'attempted',signedDigest:x.signedDigest,witnessDigest:x.witnessDigest,journalDigest:x.journalDigest};
  await commit(c,{...c.state,nativeManualIntents:c.state.nativeManualIntents.map(y=>y===r?next:y)});
  await guard('attempt',x);need(walletChain.wallSlot()+50<r.expiresAtSlot);
  return {status:'attempted',txHash:r.scope.hash,reservationId:x.ticketDigest};
 }
 async function attemptCheck(x){
  need(exact(x,['ticket','owner','sessionBinding','scope','ticketDigest','reservationId','consentDigest','signedDigest','witnessDigest','journalDigest'])&&hash(x.consentDigest)&&hash(x.signedDigest)&&hash(x.witnessDigest)&&x.journalDigest===manualJournalDigest(x));
  const {r}=await exactReserved(x,'attempt-check');need(r.consentDigest===x.consentDigest&&r.signedDigest===x.signedDigest&&r.witnessDigest===x.witnessDigest&&r.journalDigest===x.journalDigest);
  await guard('attempt-check',x);return {status:'attempted',txHash:r.scope.hash,reservationId:x.ticketDigest};
 }
 async function status(x){
  need(exact(x,['owner','sessionBinding','txHash'])&&hash(x.txHash));await guard('status',x);
  const c=await current(),r=c.state.nativeManualIntents?.find(y=>y.scope.hash===x.txHash&&y.addressDigest===digest(x.owner));
  need(r);if(terminal.has(r.phase))return {status:r.phase,txHash:x.txHash};
  const proof=await proveTerminal({...r,txHash:r.scope.hash});if(!validTerminal(proof)||proof.txHash!==x.txHash||proof.state==='expired-unconfirmed'&&proof.observedAtSlot<=r.expiresAtSlot+120)return {status:'pending',txHash:x.txHash};
  await guard('status',x);need(matchPay(c.state,r));
  let payRows=c.state.payWallets??[];
  if(proof.state!=='confirmed'){
   if(r.scope.action==='open')payRows=payRows.filter(y=>y.walletId!==r.scope.walletId);
   else{
    const pay=payRows.find(y=>y.walletId===r.scope.walletId),observed=await walletChain.observe(pay.walletId);
    need(observed.latest?.confirmed&&!observed.latest.closed&&observed.latest.txHash===r.fromTx&&walletChain.authentic(observed.latest.state)&&await walletChain.verifyUnspent(observed.latest)===true);
    payRows=payRows.map(y=>y===pay?{...y,pending:null}:y);
   }
  }
  await guard('status',x);need((await current()).version===c.version);
  await commit(c,{...c.state,payWallets:payRows,nativeManualIntents:c.state.nativeManualIntents.map(y=>y===r?{...r,phase:proof.state,terminal:proof}:y)});
  return {status:proof.state,txHash:x.txHash};
 }
 async function pendingStatus(x){
  need(exact(x,['owner','sessionBinding','nonce'])&&hash(x.nonce));await guard('pending-status',x);const c=await current(),r=c.state.nativeManualIntents?.find(y=>y.nonce===x.nonce&&y.addressDigest===digest(x.owner));await guard('pending-status',x);
  const cancelled=c.state.nativeManualNonceTombstones?.some(t=>t.nonce===x.nonce&&t.addressDigest===digest(x.owner));
  return r?{status:terminal.has(r.phase)?r.phase:'pending',nonce:x.nonce,txHash:r.scope.hash,action:r.scope.action,walletId:r.scope.walletId,expiresAtSlot:r.expiresAtSlot}:{status:cancelled?'cancelled-unreserved':'unknown',nonce:x.nonce,txHash:null,action:null,walletId:null,expiresAtSlot:null};
 }
 async function cancelUnreserved(x){
  need(exact(x,['owner','sessionBinding','nonce','issuedAt','proof'])&&hash(x.nonce)&&int(x.issuedAt)&&x.issuedAt<=clock()+1000&&clock()-x.issuedAt<=60000&&validProof(x.proof));
  await guard('cancel-unreserved',x);need(await verifyProof(x.proof,x.owner,manualCancelUnreservedBytes(x))===true);
  const c=await current(),rows=c.state.nativeManualIntents??[],tombs=c.state.nativeManualNonceTombstones??[],owner=digest(x.owner),old=tombs.find(t=>t.nonce===x.nonce);
  // Never cancel a quote reservation, even if terminal; exact hash status
  // remains the only safe recovery for existing transaction evidence.
  need(!rows.some(r=>r.nonce===x.nonce));
  if(old){need(old.addressDigest===owner);await guard('cancel-unreserved',x);return {status:'cancelled-unreserved',nonce:x.nonce};}
  need(tombs.length<manualTombstoneLimit);
  await guard('cancel-unreserved',x);need((await current()).version===c.version);
  await commit(c,{...c.state,nativeManualNonceTombstones:[...tombs,{nonce:x.nonce,addressDigest:owner,cancelledAt:clock(),proofDigest:digest(manualCanonical(x.proof))}]});
  await guard('cancel-unreserved',x);return {status:'cancelled-unreserved',nonce:x.nonce};
 }
 return Object.freeze({quote,confirm,attempt,'attempt-check':attemptCheck,status,'pending-status':pendingStatus,'cancel-unreserved':cancelUnreserved});
}
