import {randomBytes} from 'node:crypto';
import {generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse} from '@simplewebauthn/server';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {assertSession} from './identity.mjs';
import {PASSKEY_ORIGIN,PASSKEY_RP_ID,isExactObject,isCanonicalB64,isAddress,isSubject,isCredentialId,isHex,validatePasskeyEnvelope,passkeyEnvelopeDigest,passkeyEnrollmentMessage,passkeyRecoveryMessage,passkeyRevocationMessage} from './passkey-protocol.mjs';
const random=()=>randomBytes(32).toString('base64url');
const algorithms=[-7,-257]; // explicit same allowlist for create and verify
const check=(x,keys)=>{if(!isExactObject(x,keys))throw Error('invalid-passkey-request');};
const b64=(x,max,min=1)=>{if(!isCanonicalB64(x,max,min))throw Error('invalid-passkey-response');};
function sanitizedCredential(x,type,s,challenge){
 check(x,['id','rawId','type','response','clientExtensionResults']);
 if(!isCredentialId(x.id)||x.rawId!==x.id||x.type!=='public-key')throw Error('invalid-credential');
 // In particular do not accept plaintext PRF output, even accidentally. The
 // authenticatorData below is required signed data; its optional CTAP extension
 // bytes are opaque to the PRF client's local output and never persisted.
 check(x.clientExtensionResults,[]);
 if(type==='webauthn.create'){
  check(x.response,['clientDataJSON','attestationObject']);b64(x.response.attestationObject,16384);
 }else{
  const keys=['clientDataJSON','authenticatorData','signature'];
  if(Object.hasOwn(x.response??{},'userHandle'))keys.push('userHandle');
  check(x.response,keys);b64(x.response.authenticatorData,4096,37);b64(x.response.signature,4096);
  if(x.response.userHandle!==undefined&&x.response.userHandle!==null&&x.response.userHandle!==s.subject)throw Error('wrong-user-handle');
 }
 b64(x.response.clientDataJSON,8192);
 const c=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.from(x.response.clientDataJSON,'base64url')));
 if(!c||c.type!==type||c.origin!==PASSKEY_ORIGIN||c.challenge!==challenge||(c.crossOrigin!==undefined&&c.crossOrigin!==false)||c.topOrigin!==undefined)throw Error('wrong-passkey-context');
 return x;
}
function validCounter(x){return Number.isSafeInteger(x)&&x>=0&&x<=4294967295;}
function validDevice(type,backup){return ['singleDevice','multiDevice'].includes(type)&&typeof backup==='boolean'&&(type==='multiDevice'||!backup);}
const exactProof=(proof,address,message)=>{check(proof,['signature','key']);if(typeof proof.signature!=='string'||typeof proof.key!=='string'||proof.signature.length>8192||proof.key.length>2048||!verifyWalletProof(proof,address,Buffer.from(message)))throw Error('invalid-wallet-proof');};
// Each flow is consumed before the verifier runs. Only the verified result
// may create a successor challenge; never store raw attestation or assertion.
export function nativePasskeyApi({origin,store,bindingStore,managementStore,now=Date.now,webauthn={generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse}}){
 if(origin!==PASSKEY_ORIGIN||!store||!bindingStore)throw Error('passkey-origin-unconfigured');
 const creation=async(s,ids,challenge)=>webauthn.generateRegistrationOptions({
  rpName:'Dyad native wallet (Preprod)',rpID:PASSKEY_RP_ID,userID:Buffer.from(s.subject,'base64url'),userName:'Dyad '+s.subject.slice(0,12),userDisplayName:'Dyad wallet',challenge:Buffer.from(challenge,'base64url'),timeout:90000,
  attestationType:'none',excludeCredentials:ids.map(id=>({id})),authenticatorSelection:{residentKey:'required',userVerification:'required'},
  // Browser converts the separate hex salt and supplies PRF evaluate bytes.
  supportedAlgorithmIDs:algorithms
 });
 const requestOptions=async(id,challenge)=>webauthn.generateAuthenticationOptions({rpID:PASSKEY_RP_ID,allowCredentials:[{id}],challenge:Buffer.from(challenge,'base64url'),timeout:90000,userVerification:'required'});
 const next=async(s,r)=>{
  const ts=now();assertSession(s,origin,ts);
  const flow={...r,id:random(),challenge:random(),subject:s.subject,sessionId:s.sessionId,origin,expires:Math.min(s.expires,ts+120000)};
  if(!await (r.phase.startsWith('revoke-')?managementStore.createRevokeFlow(flow,ts):store.createFlow(flow,ts)))throw Error('passkey-flow-unavailable');
  return flow;
 };
 const take=async(s,flowId,phase)=>{
  const ts=now();assertSession(s,origin,ts);if(!isSubject(flowId))throw Error('bad-flow-id');
  const flow=await (phase.startsWith('revoke-')?managementStore.consumeRevokeFlow(s,flowId,phase,ts):store.consumeFlow(s,flowId,phase,ts));
  if(!flow||flow.id!==flowId||flow.phase!==phase||flow.subject!==s.subject||flow.sessionId!==s.sessionId||flow.origin!==origin||!isSubject(flow.challenge)||!isHex(flow.prfSalt,64)||flow.expires<=ts)throw Error('expired-passkey-flow');
  return flow;
 };
 const owner=async(s)=>bindingStore.getBinding(s.subject);
 const verifyAssertion=async(s,flow,wire,stored)=>{
  const response=sanitizedCredential(wire,'webauthn.get',s,flow.challenge);
  if(flow.credentialId!==response.id||stored.id!==response.id||!validCounter(stored.counter)||!isCanonicalB64(stored.publicKey,3072))throw Error('wrong-credential');
  const result=await webauthn.verifyAuthenticationResponse({response,expectedChallenge:flow.challenge,expectedOrigin:origin,expectedRPID:PASSKEY_RP_ID,credential:{id:stored.id,publicKey:Buffer.from(stored.publicKey,'base64url'),counter:stored.counter},expectedType:'webauthn.get',requireUserVerification:true});
  const a=result.authenticationInfo;
  if(result.verified!==true||!a||a.userVerified!==true||a.credentialID!==stored.id||a.origin!==origin||a.rpID!==PASSKEY_RP_ID||!validCounter(a.newCounter)||!validDevice(a.credentialDeviceType,a.credentialBackedUp)||(a.credentialDeviceType==='multiDevice')!==stored.multiDevice||(stored.counter!==0||a.newCounter!==0)&&a.newCounter<=stored.counter)throw Error('invalid-passkey-assertion');
  return {counter:a.newCounter,backupState:a.credentialBackedUp};
 };
 const proofContext=(s,f,address,id,digest)=>({origin,subject:s.subject,sessionId:s.sessionId,address,credentialId:id,flowId:f.id,challenge:f.challenge,envelopeDigest:digest});
 return async function handle(s,action,input){
  assertSession(s,origin,now());
  if(action==='list'){
   const records=await store.list(s.subject);
   if(!Array.isArray(records)||records.length>5)throw Error('invalid-passkey-list');
   const state=managementStore?await managementStore.state(s,now()):null;
   return {enabled:true,credentials:records.map(r=>{if(!isCredentialId(r.id)||!isHex(r.prfSalt,64)||!isAddress(r.address))throw Error('invalid-passkey-list');return {id:r.id,prfSalt:r.prfSalt,address:r.address,...(managementStore?{recoveryVerified:r.recoveryVerified===true}:{})};}),...(state?{recoveryReady:state.recoveryReady,stateVersion:state.stateVersion}:{})};
  }
  if(action==='register/start'){
   check(input,[]);
   const records=await store.list(s.subject);if(!Array.isArray(records)||records.length>=5)throw Error('passkey-limit');
   const f=await next(s,{phase:'register-create',prfSalt:randomBytes(32).toString('hex')});
   const options=await creation(s,records.map(r=>r.id),f.challenge);
   if(options.challenge!==f.challenge)throw Error('invalid-registration-challenge');
   return {flowId:f.id,options,prfSalt:f.prfSalt};
  }
  if(action==='register/credential'){
   check(input,['flowId','credential']);
   const f=await take(s,input.flowId,'register-create');
   const response=sanitizedCredential(input.credential,'webauthn.create',s,f.challenge);
   const result=await webauthn.verifyRegistrationResponse({response,expectedChallenge:f.challenge,expectedOrigin:origin,expectedRPID:PASSKEY_RP_ID,expectedType:'webauthn.create',requireUserPresence:true,requireUserVerification:true,supportedAlgorithmIDs:algorithms});
   const a=result.registrationInfo,c=a?.credential;
   if(result.verified!==true||!a||a.fmt!=='none'||a.userVerified!==true||a.origin!==origin||a.rpID!==PASSKEY_RP_ID||c?.id!==response.id||!validCounter(c.counter)||!(c.publicKey instanceof Uint8Array)||c.publicKey.byteLength<1||c.publicKey.byteLength>3072||!validDevice(a.credentialDeviceType,a.credentialBackedUp))throw Error('invalid-passkey-registration');
   if(await store.getCredential(s.subject,c.id))throw Error('existing-credential');
   const n=await next(s,{phase:'register-assert',prfSalt:f.prfSalt,credentialId:c.id,publicKey:Buffer.from(c.publicKey).toString('base64url'),counter:c.counter,multiDevice:a.credentialDeviceType==='multiDevice',backupState:a.credentialBackedUp});
   const options=await requestOptions(c.id,n.challenge);
   if(options.challenge!==n.challenge)throw Error('invalid-registration-challenge');
   return {flowId:n.id,options,prfSalt:n.prfSalt,credentialId:c.id,challenge:n.challenge};
  }
  if(action==='register/finish'){
   check(input,['flowId','credential','address','envelope','proof']);
   const f=await take(s,input.flowId,'register-assert');
   const e=validatePasskeyEnvelope(input.envelope),address=input.address;
   if(!isAddress(address)||e.address!==address||e.subject!==s.subject||e.credentialId!==f.credentialId||e.prfSalt!==f.prfSalt)throw Error('wrong-envelope-binding');
   const current=await owner(s);if(current&&current!==address)throw Error('restore-existing-wallet');
   const a=await verifyAssertion(s,f,input.credential,{id:f.credentialId,publicKey:f.publicKey,counter:f.counter,multiDevice:f.multiDevice});
   // This proves ownership of the target Cardano seed/address, not a
   // server-side assertion about PRF correctness or device independence.
   exactProof(input.proof,address,passkeyEnrollmentMessage(proofContext(s,f,address,f.credentialId,await passkeyEnvelopeDigest(e))));
   if(!await store.enroll(s,{id:e.credentialId,address,publicKey:f.publicKey,counter:a.counter,multiDevice:f.multiDevice,backupState:a.backupState,prfSalt:e.prfSalt,envelope:e},now()))throw Error('passkey-registration-conflict');
   return {address,credentialId:e.credentialId};
  }
  if(action==='unlock/start'){
   check(input,['id']);if(!isCredentialId(input.id))throw Error('bad-credential-id');
   const c=await store.getCredential(s.subject,input.id);
   if(!c||c.subject!==s.subject||c.id!==input.id||!isAddress(c.address)||c.address!==await owner(s))throw Error('unknown-passkey');
   const f=await next(s,{phase:'unlock',prfSalt:c.prfSalt,credentialId:c.id,address:c.address});
   const options=await requestOptions(c.id,f.challenge);
   if(options.challenge!==f.challenge)throw Error('bad-unlock-challenge');
   return {flowId:f.id,options,credentialId:c.id,prfSalt:c.prfSalt,challenge:f.challenge};
  }
  if(action==='unlock/finish'){
   check(input,['flowId','credential']);const f=await take(s,input.flowId,'unlock');
   const c=await store.getCredential(s.subject,f.credentialId);
   if(!c||c.subject!==s.subject||c.address!==f.address||c.prfSalt!==f.prfSalt||c.address!==await owner(s))throw Error('unknown-passkey');
   const a=await verifyAssertion(s,f,input.credential,c);
   const e=validatePasskeyEnvelope(c.envelope);
   if(e.address!==c.address||e.subject!==s.subject||e.prfSalt!==c.prfSalt||e.credentialId!==c.id)throw Error('invalid-stored-envelope');
   if(!await store.advanceCounter(s,c,a,now()))throw Error('passkey-counter-conflict');
   const digest=await passkeyEnvelopeDigest(e);
   const n=await next(s,{phase:'unlock-prove',prfSalt:c.prfSalt,credentialId:c.id,address:c.address,envelopeDigest:digest});
   // Ciphertext only, and only after verified exact credential + live session
   // + CAS counter. No PRF output or raw response stored.
   return {address:c.address,envelope:e,flowId:n.id,challenge:n.challenge,envelopeDigest:digest};
  }
  if(action==='unlock/prove'){
   check(input,['flowId','proof']);const f=await take(s,input.flowId,'unlock-prove');
   const c=await store.getCredential(s.subject,f.credentialId);
   if(!c||c.subject!==s.subject||c.address!==f.address||c.prfSalt!==f.prfSalt||c.address!==await owner(s)||await passkeyEnvelopeDigest(c.envelope)!==f.envelopeDigest)throw Error('recovery-binding-conflict');
   exactProof(input.proof,c.address,passkeyRecoveryMessage(proofContext(s,f,c.address,c.id,f.envelopeDigest)));
   assertSession(s,origin,now());
   if(managementStore&&!await managementStore.recordRecovery(s,f,now()))throw Error('recovery-proof-conflict');
   return {address:c.address,verified:true};
  }
  if(action.startsWith('revoke/')){
   if(!managementStore)throw Error('passkey-management-paused');
   if(action==='revoke/start'){
    check(input,['targetId','authorizerId','stateVersion']);
    if(!isCredentialId(input.targetId)||!isCredentialId(input.authorizerId)||input.targetId===input.authorizerId||!isHex(input.stateVersion,64))throw Error('invalid-revocation-target');
    const c=await store.getCredential(s.subject,input.authorizerId);
    if(!c||c.subject!==s.subject||c.address!==await owner(s))throw Error('unknown-passkey');
    const f=await next(s,{phase:'revoke-assert',prfSalt:c.prfSalt,credentialId:c.id,address:c.address,targetId:input.targetId,stateVersion:input.stateVersion});
    const options=await requestOptions(c.id,f.challenge);
    if(options.challenge!==f.challenge)throw Error('bad-revoke-challenge');
    return {flowId:f.id,options,credentialId:c.id,prfSalt:c.prfSalt,challenge:f.challenge,targetId:f.targetId,stateVersion:f.stateVersion};
   }
   if(action==='revoke/finish'){
    check(input,['flowId','credential']);const f=await take(s,input.flowId,'revoke-assert');
    const c=await store.getCredential(s.subject,f.credentialId);
    if(!c||c.subject!==s.subject||c.address!==f.address||c.prfSalt!==f.prfSalt||c.address!==await owner(s))throw Error('unknown-passkey');
    const a=await verifyAssertion(s,f,input.credential,c),e=validatePasskeyEnvelope(c.envelope);
    if(e.address!==c.address||e.subject!==s.subject||e.prfSalt!==c.prfSalt||e.credentialId!==c.id)throw Error('invalid-stored-envelope');
    if(!await store.advanceCounter(s,c,a,now()))throw Error('passkey-counter-conflict');
    const digest=await passkeyEnvelopeDigest(e);
    const n=await next(s,{phase:'revoke-prove',prfSalt:c.prfSalt,credentialId:c.id,address:c.address,envelopeDigest:digest,targetId:f.targetId,stateVersion:f.stateVersion});
    return {address:c.address,envelope:e,flowId:n.id,challenge:n.challenge,envelopeDigest:digest,targetId:n.targetId,stateVersion:n.stateVersion,credentialId:c.id};
   }
   if(action==='revoke/prove'){
    check(input,['flowId','proof']);const f=await take(s,input.flowId,'revoke-prove');
    const c=await store.getCredential(s.subject,f.credentialId);
    if(!c||c.subject!==s.subject||c.address!==f.address||c.prfSalt!==f.prfSalt||c.address!==await owner(s)||await passkeyEnvelopeDigest(c.envelope)!==f.envelopeDigest)throw Error('recovery-binding-conflict');
    exactProof(input.proof,c.address,passkeyRevocationMessage({...proofContext(s,f,c.address,c.id,f.envelopeDigest),targetId:f.targetId,stateVersion:f.stateVersion}));
    if(!await managementStore.revoke(s,f,now()))throw Error('passkey-revocation-conflict');
    return {revoked:true,reauthenticate:true};
   }
  }
  throw Error('unknown-passkey-route');
 };
}
