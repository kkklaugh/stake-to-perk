// Detached owner-only manual acceptance wire. No keys, routes or activation.
import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
export const nativeManualParent='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
export const nativeManualVersion='dyad-native-manual-owner-v1';
export const nativeManualOwnerPin=Object.freeze({
 ownerScopeCommitment:'0a42b1b67ffa9c8b426d60f50f7b8f161ecc7486c63cf0a6e0e3ba6b04d82ca5',
 signerOrigin:'https://dyad-native-wallet-preprod.vercel.app',
 signerProjectId:'prj_hmy6aB9OSEPxGFx52cJes1zDKoQp',
 signerDeploymentId:'dpl_5XbN4CieS1estL9xU3iDYVApbNWr',
 ownerSlug:'uni-ser-vity',ownerId:'team_6rs1KeTK7oIfAiubUPSel9pp',signerProjectSlug:'dyad-native-wallet-preprod',
 audience:nativeManualParent+'/api/v2/evergreen/native-manual-owner-intent',
 signerAttemptPublicKey:'db42b59e4dbde00c7f8921eaac29c81ca92f4d5cc6a2e4c771eea6d47267383e'
});
// Public source contains only a salted review commitment. Runtime may
// resolve it using exact private existing namespace and owner authorization.
export const manualOwnerScopeCommitment=({namespace,ownerDigest,salt})=>manualDigest(JSON.stringify(['dyad-native-manual-owner-scope-v1',nativeManualParent,'prj_EYivUZaVUygMTVNrrihY5OFMLzhj','staging-pay-wallet-v3',namespace,ownerDigest,salt]));
export const manualHash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
export const manualOwner=x=>typeof x==='string'&&/^00[a-f0-9]{112}$/.test(x);
export const manualDigest=x=>createHash('sha256').update(x,'utf8').digest('hex');
export const manualExact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const need=x=>{if(!x)throw Error('native-manual-owner-denied');};
const amounts=x=>typeof x==='string'&&/^[1-9][0-9]{0,7}$/.test(x)&&BigInt(x)>=2000000n&&BigInt(x)<=50000000n;
const actions={open:['action','lovelace'],topup:['action','walletId','lovelace'],close:['action','walletId']};
export function manualIntent(x){need(x&&Object.hasOwn(actions,x.action)&&manualExact(x,actions[x.action])&&(x.action==='open'||manualHash(x.walletId))&&(x.action==='close'||amounts(x.lovelace)));return Object.fromEntries(actions[x.action].map(k=>[k,x[k]]));}
function sorted(x,depth=0){need(depth<=16);if(x===null||typeof x==='boolean'||typeof x==='string'||Number.isSafeInteger(x))return x;if(Array.isArray(x)){need(x.length<=128);return x.map(y=>sorted(y,depth+1));}need(x&&typeof x==='object'&&Object.keys(x).length<=128);return Object.fromEntries(Object.keys(x).sort().map(k=>{need(!['__proto__','constructor','prototype'].includes(k));return [k,sorted(x[k],depth+1)];}));}
export const manualCanonical=x=>JSON.stringify(sorted(x));
export const manualQuoteDigest=packet=>{const {ticket,...rest}=packet;return manualDigest(manualCanonical(rest));};
export const manualScope=packet=>({action:packet.intent.action,walletId:packet.quote.walletId,hash:packet.quote.txHash,quoteDigest:manualQuoteDigest(packet),unsignedDigest:manualDigest(packet.quote.unsignedCbor),expiresAtSlot:packet.quote.expiresAtSlot});
export const manualQuoteConsentBytes=x=>Buffer.from(JSON.stringify([nativeManualVersion,'quote-consent',nativeManualParent,'preprod',x.owner,x.sessionBinding,x.nonce,x.issuedAt,manualIntent(x.intent)]),'utf8');
export const manualCancelUnreservedBytes=x=>Buffer.from(JSON.stringify([nativeManualVersion,'cancel-unreserved',nativeManualParent,'preprod',x.owner,x.sessionBinding,x.nonce,x.issuedAt]),'utf8');
export const manualAttemptBytes=x=>Buffer.from(JSON.stringify([nativeManualVersion,'attempt',nativeManualParent,'preprod',x.owner,x.sessionBinding,manualCanonical(x.scope),x.ticketDigest,x.signedDigest,x.witnessDigest,x.consentDigest,x.journalDigest,x.attestedAt]),'utf8');

export const manualOwnerConsentBytes=x=>Buffer.from(JSON.stringify(['dyad-native-manual-owner-consent-v1','preprod','https://dyad-native-wallet-preprod.vercel.app',nativeManualParent,x.owner,x.sessionBinding,x.scope.action,x.scope.walletId,x.scope.hash,x.scope.quoteDigest,x.scope.unsignedDigest,x.scope.expiresAtSlot,x.ticketDigest]),'utf8');

export const manualJournalDigest=x=>manualDigest(JSON.stringify([nativeManualVersion,'journal-reserved',nativeManualParent,'https://dyad-native-wallet-preprod.vercel.app',x.owner,x.sessionBinding,x.scope.hash,x.scope.unsignedDigest,false]));
export const nativeManualSigner='https://dyad-native-wallet-preprod.vercel.app';
export const nativeManualPath='/api/v2/evergreen/native-manual-owner-intent';
export const nativeManualAudience=nativeManualParent+nativeManualPath;
export const nativeManualHeader='x-dyad-native-manual-owner-oidc';
export const nativeManualTransportSecretEnv='DYAD_NATIVE_MANUAL_OWNER_TRANSPORT_SECRET';
export const manualRequestCap=245000,manualResponseCap=350000;
const scopeKeys=['action','walletId','hash','quoteDigest','unsignedDigest','expiresAtSlot'];
const integer=x=>Number.isSafeInteger(x)&&x>=0;
const validScope=x=>manualExact(x,scopeKeys)&&Object.hasOwn(actions,x.action)&&['walletId','hash','quoteDigest','unsignedDigest'].every(k=>manualHash(x[k]))&&integer(x.expiresAtSlot);
const proof=x=>manualExact(x,['signature','key'])&&typeof x.signature==='string'&&/^(?:[a-f0-9]{2}){1,4096}$/.test(x.signature)&&typeof x.key==='string'&&/^(?:[a-f0-9]{2}){1,1024}$/.test(x.key);
const ticket=x=>typeof x==='string'&&x.length<=206000&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(x);
const common=['ticket','owner','sessionBinding','scope','ticketDigest','reservationId'];
const fields={quote:['owner','sessionBinding','nonce','issuedAt','intent','proof'],confirm:[...common,'proof'],attempt:[...common,'consentDigest','signedDigest','witnessDigest','journalDigest','attestedAt','attestation'],'attempt-check':[...common,'consentDigest','signedDigest','witnessDigest','journalDigest'],status:['owner','sessionBinding','txHash'],'pending-status':['owner','sessionBinding','nonce'],'cancel-unreserved':['owner','sessionBinding','nonce','issuedAt','proof']};
const bodyFields=['version','parent','signer','phase','challenge','issuedAt','payload'],rFields=['version','parent','signer','phase','challenge','requestDigest','expiresAt','result'];
function validateRequest(x,now){
 need(manualExact(x,bodyFields)&&x.version===nativeManualVersion&&x.parent===nativeManualParent&&x.signer===nativeManualSigner&&manualHash(x.challenge)&&integer(x.issuedAt)&&x.issuedAt<=now+1000&&now-x.issuedAt<=15000&&Object.hasOwn(fields,x.phase)&&manualExact(x.payload,fields[x.phase]));
 const p=x.payload;need(manualOwner(p.owner)&&manualHash(p.sessionBinding));
 if(x.phase==='quote'){need(manualHash(p.nonce)&&integer(p.issuedAt)&&proof(p.proof));manualIntent(p.intent);}
 if(['confirm','attempt','attempt-check'].includes(x.phase))need(ticket(p.ticket)&&manualHash(p.ticketDigest)&&p.reservationId===p.ticketDigest&&manualDigest(p.ticket)===p.ticketDigest&&validScope(p.scope));
 if(x.phase==='confirm')need(proof(p.proof));
 if(x.phase==='attempt-check')need(manualHash(p.consentDigest)&&manualHash(p.signedDigest)&&manualHash(p.witnessDigest)&&p.journalDigest===manualJournalDigest(p));
 if(x.phase==='attempt')need(manualHash(p.consentDigest)&&manualHash(p.signedDigest)&&manualHash(p.witnessDigest)&&p.journalDigest===manualJournalDigest(p)&&integer(p.attestedAt)&&typeof p.attestation==='string'&&/^[0-9a-f]{128}$/.test(p.attestation));
 if(x.phase==='status')need(manualHash(p.txHash));
 if(x.phase==='pending-status')need(manualHash(p.nonce));
 if(x.phase==='cancel-unreserved')need(manualHash(p.nonce)&&integer(p.issuedAt)&&proof(p.proof));
}
const reqCanon=x=>JSON.stringify([x.version,x.parent,x.signer,x.phase,x.challenge,x.issuedAt,manualCanonical(x.payload)]);
const eq=(a,b)=>manualHash(a)&&manualHash(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const mac=(key,phase,v)=>createHmac('sha256',Buffer.from(key,'hex')).update(nativeManualVersion+'\0transport-'+phase+'\0').update(v).digest('hex');
export function makeNativeManualRequest(phase,payload,{key,now=Date.now}={}){
 need(manualHash(key));const body={version:nativeManualVersion,parent:nativeManualParent,signer:nativeManualSigner,phase,challenge:randomBytes(32).toString('hex'),issuedAt:now(),payload};validateRequest(body,now());need(Buffer.byteLength(JSON.stringify(body))<=manualRequestCap);return {body,mac:mac(key,'request',reqCanon(body))};
}
export function verifyNativeManualRequest(envelope,{key,now=Date.now}={}){
 need(manualHash(key)&&manualExact(envelope,['body','mac']));const x=envelope.body;validateRequest(x,now());need(eq(envelope.mac,mac(key,'request',reqCanon(x))));return x;
}
function validateResult(x,r){
 const p=x.payload;
 if(x.phase==='quote'){
  need(manualExact(r,['network','parent','owner','quote','terms','intent','state','ticket'])&&r.network==='preprod'&&r.parent===nativeManualParent&&r.owner===p.owner&&manualCanonical(manualIntent(r.intent))===manualCanonical(p.intent)&&ticket(r.ticket)&&validScope(manualScope(r)));
  const q=r.quote,qs=['action','network','scheme','policy','walletId','txHash','unsignedCbor','expiresAtSlot','validFromSlot','feeLovelace','collateralAtRiskLovelace','collateralReturnLovelace','collateralReturnAddress','collateralInputLovelace','sourceVaultRef','priorDatumCbor','balanceBeforeLovelace','balanceAfterLovelace','minimumStateLovelace','spendableLovelace'];
  need(manualExact(q,p.intent.action==='close'?[...qs,'refundLovelace']:qs)&&q.action===p.intent.action&&q.network==='preprod'&&q.scheme==='dyad-pay-wallet-v3'&&(!p.intent.walletId||p.intent.walletId===q.walletId)&&integer(q.validFromSlot)&&q.expiresAtSlot-q.validFromSlot===90&&typeof q.unsignedCbor==='string'&&q.unsignedCbor.length<=90000&&/^(?:[0-9a-f]{2})+$/.test(q.unsignedCbor));
  need(manualExact(r.terms,['scheme','network','policy','scriptAddress','keeperPayment','periodMs','maxMandates','maxNetworkFeeLovelace','sharedFloorLovelace','confirmationBlocks'])&&r.terms.policy===q.policy);
  if(p.intent.action==='open')need(manualExact(r.state,['state'])&&['not-created','closed'].includes(r.state.state)&&q.sourceVaultRef===null&&q.priorDatumCbor===null);
  else need(manualExact(r.state,['state','confirmed','pendingTxHash','walletId','txHash','balanceLovelace'])&&r.state.state==='open'&&r.state.confirmed===true&&r.state.pendingTxHash===null&&r.state.walletId===q.walletId&&manualHash(r.state.txHash)&&manualExact(q.sourceVaultRef,['txHash','outputIndex'])&&q.sourceVaultRef.txHash===r.state.txHash&&integer(q.sourceVaultRef.outputIndex)&&typeof q.priorDatumCbor==='string'&&/^(?:[0-9a-f]{2})+$/.test(q.priorDatumCbor));
 }else if(x.phase==='confirm'||x.phase==='attempt'||x.phase==='attempt-check')need(manualExact(r,['status','txHash','reservationId'])&&r.status===(x.phase==='confirm'?'reserved':'attempted')&&r.txHash===p.scope.hash&&r.reservationId===p.ticketDigest);
 else if(x.phase==='pending-status')need(manualExact(r,['status','nonce','txHash','action','walletId','expiresAtSlot'])&&r.nonce===p.nonce&&(['unknown','cancelled-unreserved'].includes(r.status)?[r.txHash,r.action,r.walletId,r.expiresAtSlot].every(v=>v===null):['pending','confirmed','confirmed-invalid','expired-unconfirmed'].includes(r.status)&&manualHash(r.txHash)&&['open','topup','close'].includes(r.action)&&/^[0-9a-f]{64}$/.test(r.walletId)&&integer(r.expiresAtSlot)));
 else if(x.phase==='cancel-unreserved')need(manualExact(r,['status','nonce'])&&r.status==='cancelled-unreserved'&&r.nonce===p.nonce);
 else need(manualExact(r,['status','txHash'])&&['pending','confirmed','confirmed-invalid','expired-unconfirmed'].includes(r.status)&&r.txHash===p.txHash);
}
export function makeNativeManualResponse(request,result,{key,now=Date.now}={}){
 const x=verifyNativeManualRequest(request,{key,now});validateResult(x,result);const body={version:nativeManualVersion,parent:nativeManualParent,signer:nativeManualSigner,phase:x.phase,challenge:x.challenge,requestDigest:manualDigest(reqCanon(x)),expiresAt:now()+5000,result};need(Buffer.byteLength(JSON.stringify(body))<=manualResponseCap);return {body,mac:mac(key,'response',manualCanonical(body))};
}
export function verifyNativeManualResponse(envelope,request,{key,now=Date.now}={}){
 const x=verifyNativeManualRequest(request,{key,now});need(manualExact(envelope,['body','mac']));const b=envelope.body;need(manualExact(b,rFields)&&b.version===nativeManualVersion&&b.parent===nativeManualParent&&b.signer===nativeManualSigner&&b.phase===x.phase&&b.challenge===x.challenge&&b.requestDigest===manualDigest(reqCanon(x))&&integer(b.expiresAt)&&b.expiresAt>now()&&b.expiresAt<=now()+5000&&eq(envelope.mac,mac(key,'response',manualCanonical(b))));validateResult(x,b.result);return b.result;
}
