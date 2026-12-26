import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import cbor from 'cbor';
import {nativePasskeyApi} from './passkey-api.mjs';
import {nativeHttp} from './http.mjs';
import {passkeyStateVersion} from './passkey-management-store.mjs';
import {PASSKEY_ORIGIN as origin,PASSKEY_RP_ID as rpId,passkeyEnvelopeDigest,passkeyEnvelopeAAD,passkeyEnrollmentMessage,passkeyRecoveryMessage,passkeyRevocationMessage,validatePasskeyEnvelope} from './passkey-protocol.mjs';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signProof} from './vault.mjs';
import {messageHex} from './reservation-proof.mjs';
const hash=x=>createHash('sha256').update(x).digest(),rand=()=>randomBytes(32).toString('base64url');
let ts=Date.now();
const session=(subject=rand())=>({subject,sessionId:rand(),origin,expires:ts+900000});
const user=session(),other=session(),fresh=session(user.subject);
const sessions=new Set([user.sessionId,other.sessionId,fresh.sessionId]);
const live=s=>sessions.has(s.sessionId)&&s.expires>ts;
const flows=new Map(),credentials=new Map(),bindings=new Map();
const memory={
 list:async sub=>[...credentials.values()].filter(x=>x.subject===sub).map(({id,prfSalt,address})=>({id,prfSalt,address})),
 createFlow:async(f)=>{if(!live(f)||flows.has(f.id))return false;flows.set(f.id,structuredClone(f));return true;},
 consumeFlow:async(s,id,phase)=>{const f=flows.get(id);if(!live(s)||!f||f.subject!==s.subject||f.sessionId!==s.sessionId||f.origin!==s.origin||f.phase!==phase||f.expires<=ts)return null;flows.delete(id);return f;},
 getCredential:async(s,id)=>{const x=credentials.get(id);return x?.subject===s?structuredClone(x):null;},
 enroll:async(s,r)=>{if(!live(s)||credentials.has(r.id)||bindings.has(s.subject)&&bindings.get(s.subject)!==r.address||[...bindings].some(([sub,a])=>sub!==s.subject&&a===r.address))return false;bindings.set(s.subject,r.address);credentials.set(r.id,{...structuredClone(r),subject:s.subject});return true;},
 advanceCounter:async(s,c,a)=>{const x=credentials.get(c.id);if(!live(s)||x?.subject!==s.subject||x.counter!==c.counter)return false;x.counter=a.counter;x.backupState=a.backupState;return true;},
};
const bindingStore={getBinding:async sub=>bindings.get(sub)??null};
const api=nativePasskeyApi({origin,store:memory,bindingStore,now:()=>ts});
const req=(s,a,d={})=>api(s,a,d);
const makeAuthenticator=()=>{
 const {publicKey,privateKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'}),jwk=publicKey.export({format:'jwk'}),id=rand();
 const key=Buffer.from(cbor.encode(new Map([[1,2],[3,-7],[-1,1],[-2,Buffer.from(jwk.x,'base64url')],[-3,Buffer.from(jwk.y,'base64url')]])));
 let counter=0;
 const client=(type,challenge,o=origin)=>Buffer.from(JSON.stringify({type,challenge,origin:o,crossOrigin:false}));
 function bytes(flags,n){const b=Buffer.alloc(5);b[0]=flags;b.writeUInt32BE(n,1);return Buffer.concat([hash(rpId),b]);}
 const wrap=response=>({id,rawId:id,type:'public-key',response,clientExtensionResults:{}});
 return {id,registration(challenge,o=origin,flags=0x5d){
  const idBytes=Buffer.from(id,'base64url'),len=Buffer.alloc(2);len.writeUInt16BE(idBytes.length);
  const authData=Buffer.concat([bytes(flags,counter),Buffer.alloc(16),len,idBytes,key]);
  return wrap({clientDataJSON:client('webauthn.create',challenge,o).toString('base64url'),attestationObject:Buffer.from(cbor.encode(new Map([['fmt','none'],['authData',authData],['attStmt',new Map()]]))).toString('base64url')});
 },assertion(challenge,subject,{o=origin,flags=0x1d,n=++counter}={}){
  const c=client('webauthn.get',challenge,o),data=bytes(flags,n);
  return wrap({clientDataJSON:c.toString('base64url'),authenticatorData:data.toString('base64url'),signature:sign('sha256',Buffer.concat([data,hash(c)]),privateKey).toString('base64url'),userHandle:subject});
 }};
};
async function wallet(sub){
 const phrase=generateRecovery(),address=await recoveryAddress(phrase),password='synthetic-only-test-passphrase';
 const env=await sealRecovery({subject:sub,phrase,confirmedPhrase:phrase,password,expectedAddress:null});
 return {address,handle:await unlockRecovery({envelope:env,subject:sub,password,expectedAddress:address})};
}
const w=await wallet(user.subject),alien=await wallet(other.subject),auth=makeAuthenticator();
const mkEnvelope=(s,address,id,prfSalt)=>({version:2,subject:s.subject,address,credentialId:id,rpId,prfSalt,hkdfSalt:randomBytes(32).toString('hex'),iv:randomBytes(12).toString('hex'),ciphertext:randomBytes(48).toString('hex')});
async function startEnrollment(s,a){
 const start=await req(s,'register/start');assert.equal(start.options.rp.id,rpId);assert.equal(start.options.user.id,s.subject);assert.equal(start.options.authenticatorSelection.userVerification,'required');
 const r=await req(s,'register/credential',{flowId:start.flowId,credential:a.registration(start.options.challenge)});
 assert.equal(r.credentialId,a.id);assert.equal(r.prfSalt,start.prfSalt);assert.notEqual(r.flowId,start.flowId);
 return {start,r};
}
async function finishData(s,a,w,r,e=mkEnvelope(s,w.address,a.id,r.prfSalt),proofWallet=w){
 const context={origin,subject:s.subject,sessionId:s.sessionId,address:w.address,credentialId:a.id,flowId:r.flowId,challenge:r.challenge,envelopeDigest:await passkeyEnvelopeDigest(e)};
 return {flowId:r.flowId,credential:a.assertion(r.challenge,s.subject),address:w.address,envelope:e,proof:signProof(proofWallet.handle,proofWallet.address,messageHex(passkeyEnrollmentMessage(context)))};
}
const {start,r}=await startEnrollment(user,auth);
await assert.rejects(req(user,'register/credential',{flowId:start.flowId,credential:auth.registration(start.options.challenge)}));
const data=await finishData(user,auth,w,r);
await assert.rejects(req(other,'register/finish',data)); // does not consume valid owner's flow
assert.deepEqual(await req(user,'register/finish',data),{address:w.address,credentialId:auth.id});
assert.equal(bindings.get(user.subject),w.address);assert.equal(credentials.size,1);
await assert.rejects(req(user,'register/finish',data));
assert.deepEqual(await req(user,'list'),{enabled:true,credentials:[{id:auth.id,prfSalt:r.prfSalt,address:w.address}]});
assert.deepEqual(await req(other,'list'),{enabled:true,credentials:[]});
assert.equal(Object.hasOwn(await req(user,'list'),'envelope'),false);
const login=await req(fresh,'unlock/start',{id:auth.id});
assert.equal(login.options.allowCredentials[0].id,auth.id);
await assert.rejects(req(other,'unlock/finish',{flowId:login.flowId,credential:auth.assertion(login.challenge,other.subject)}));
const restored=await req(fresh,'unlock/finish',{flowId:login.flowId,credential:auth.assertion(login.challenge,fresh.subject)});
assert.deepEqual(restored.envelope,data.envelope);assert.equal(restored.address,w.address);
const rc={origin,subject:fresh.subject,sessionId:fresh.sessionId,address:w.address,credentialId:auth.id,flowId:restored.flowId,challenge:restored.challenge,envelopeDigest:restored.envelopeDigest};
const recovery={flowId:restored.flowId,proof:signProof(w.handle,w.address,messageHex(passkeyRecoveryMessage(rc)))};
await assert.rejects(req(user,'unlock/prove',recovery));
assert.deepEqual(await req(fresh,'unlock/prove',recovery),{address:w.address,verified:true});
await assert.rejects(req(fresh,'unlock/prove',recovery));
await assert.rejects(req(fresh,'unlock/finish',{flowId:login.flowId,credential:auth.assertion(login.challenge,fresh.subject)}));
// Even a valid Google session and own new WebAuthn key cannot overwrite bound address.
const attacker=makeAuthenticator(),att=await startEnrollment(user,attacker);
await assert.rejects(req(user,'register/finish',await finishData(user,attacker,alien,att.r)));
assert.equal(bindings.get(user.subject),w.address);assert.equal(credentials.size,1);
// Correct owner may add a new independently wrapped credential for same seed.
const backup=makeAuthenticator(),b=await startEnrollment(fresh,backup);
assert.deepEqual(await req(fresh,'register/finish',await finishData(fresh,backup,w,b.r)),{address:w.address,credentialId:backup.id});
assert.equal(bindings.get(user.subject),w.address);assert.equal(credentials.size,2);
// Wrong origin/cross origin/UV failure and accidental plaintext extensions.
for(const error of ['origin','uv','prf']){
 const a=makeAuthenticator(),st=await req(other,'register/start');
 const wire=a.registration(st.options.challenge,error==='origin'?'https://evil.example':origin,error==='uv'?0x59:0x5d);
 if(error==='prf')wire.clientExtensionResults={prf:{results:{first:'must-not-arrive'}}};
 await assert.rejects(req(other,'register/credential',{flowId:st.flowId,credential:wire}));
}
const a2=makeAuthenticator(),st2=await req(other,'register/start');
ts+=120001;await assert.rejects(req(other,'register/credential',{flowId:st2.flowId,credential:a2.registration(st2.options.challenge)}));
const login2=await req(user,'unlock/start',{id:auth.id});
await assert.rejects(req(user,'unlock/finish',{flowId:login2.flowId,credential:auth.assertion(login2.challenge,user.subject,{flags:0x19})}));
const login3=await req(user,'unlock/start',{id:auth.id});
const as=auth.assertion(login3.challenge,user.subject);
const one=await Promise.allSettled([req(user,'unlock/finish',{flowId:login3.flowId,credential:as}),req(user,'unlock/finish',{flowId:login3.flowId,credential:as})]);
assert.equal(one.filter(x=>x.status==='fulfilled').length,1);
// Envelope tamper after CIP8 proof is made; must not enroll even otherwise valid assertion.
const bad=makeAuthenticator(),badStart=await startEnrollment(user,bad);
const badInput=await finishData(user,bad,w,badStart.r);badInput.envelope={...badInput.envelope,ciphertext:'a'.repeat(96)};
await assert.rejects(req(user,'register/finish',badInput));
assert(!credentials.has(bad.id));assert.throws(()=>validatePasskeyEnvelope({...data.envelope,prf:'raw'}));
assert.equal(new TextDecoder().decode(passkeyEnvelopeAAD(data.envelope)),JSON.stringify([2,user.subject,w.address,auth.id,rpId,r.prfSalt,data.envelope.hkdfSalt,data.envelope.iv]));
// Existing v1 bound identity can add only the same actual address: no new wallet.
const legacy=session();sessions.add(legacy.sessionId);const legacyW=await wallet(legacy.subject);bindings.set(legacy.subject,legacyW.address);
const la=makeAuthenticator(),ls=await startEnrollment(legacy,la);await req(legacy,'register/finish',await finishData(legacy,la,legacyW,ls.r));
assert.equal(bindings.get(legacy.subject),legacyW.address);
// Actual HTTP guard: feature off returns explicit status; no passkey mutation or signing.
const disabled=nativeHttp({origin,clientId:'mock',clientSecret:'mock',store:{getSession:async()=>user,getBinding:bindingStore.getBinding},oauthClient:{},now:()=>ts,signingEnabled:false});
const request=(path,body,site='same-origin')=>new Request(origin+'/api/native-wallet/'+path,{method:body===undefined?'GET':'POST',headers:{cookie:'__Host-dyad-native='+rand(),...(body===undefined?{}:{origin,'sec-fetch-site':site,'content-type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})});
assert.equal((await (await disabled(request('session'))).json()).passkeysEnabled,false);
assert.deepEqual(await (await disabled(request('passkeys'))).json(),{enabled:false,credentials:[]});
assert.equal((await disabled(request('passkeys/register/start',{}))).status,503);
const enabled=nativeHttp({origin,clientId:'mock',clientSecret:'mock',store:{getSession:async()=>user,getBinding:bindingStore.getBinding},oauthClient:{},now:()=>ts,signingEnabled:false,passkeysEnabled:true,passkeyStore:memory});
assert.equal((await enabled(request('passkeys/register/start',{},'cross-site'))).status,403);
assert.equal((await (await enabled(request('session'))).json()).passkeysEnabled,true);
assert.equal((await enabled(request('journal/reserve',{}))).status,503);
const unbound=nativeHttp({origin,clientId:'mock',clientSecret:'mock',store:{getSession:async()=>other,getBinding:bindingStore.getBinding},oauthClient:{},now:()=>ts,signingEnabled:false,passkeysEnabled:true,passkeyStore:memory});
assert.equal((await unbound(request('binding/challenge',{address:alien.address}))).status,503);
assert.equal((await unbound(request('binding/verify',{address:alien.address,nonce:rand(),proof:{}}))).status,503);

sessions.delete(fresh.sessionId);await assert.rejects(req(fresh,'unlock/start',{id:auth.id}));
// Managed recovery ceremonies use the same real cryptographic verifier.
const historical=new Set(),revoked=new Set(),tickets=new Map(),managedSessions=new Map([[user.sessionId,user],[other.sessionId,other]]);
const managedList=async subject=>(await memory.list(subject)).filter(x=>!revoked.has(x.id)).map(x=>({...x,recoveryVerified:historical.has(x.id)}));
const managedStore={...memory,list:managedList,getCredential:async(s,id)=>revoked.has(id)?null:memory.getCredential(s,id)};
const managementStore={
 state:async(s)=>{const list=await managedList(s.subject),ticket=tickets.get(s.sessionId);return {recoveryReady:list.filter(x=>x.recoveryVerified).length>=2,stateVersion:passkeyStateVersion(list),passkeySessionVerified:!!ticket,passkeyVerifiedCredentialId:ticket?.id??null,passkeyVerificationVersion:ticket?.version??null};},
 recordRecovery:async(s,f)=>{if(!live(s)||revoked.has(f.credentialId))return false;historical.add(f.credentialId);tickets.set(s.sessionId,{id:f.credentialId,version:f.id});return true;},
 createRevokeFlow:async f=>{const list=await managedList(f.subject);if(f.stateVersion!==passkeyStateVersion(list)||!list.some(x=>x.id===f.targetId)||!list.some(x=>x.id===f.credentialId&&x.recoveryVerified)||f.targetId===f.credentialId)return false;return memory.createFlow(f);},
 consumeRevokeFlow:memory.consumeFlow,
 revoke:async(s,f)=>{const list=await managedList(s.subject);if(!live(s)||passkeyStateVersion(list)!==f.stateVersion||!list.some(x=>x.id===f.targetId)||!list.some(x=>x.id===f.credentialId&&x.recoveryVerified)||f.targetId===f.credentialId)return false;revoked.add(f.targetId);for(const [id,who] of managedSessions)if(who.subject===s.subject){sessions.delete(id);tickets.delete(id);}return true;}
};
const managed=nativePasskeyApi({origin,store:managedStore,bindingStore,managementStore,now:()=>ts});
async function recover(s,a){const start=await managed(s,'unlock/start',{id:a.id});const x=await managed(s,'unlock/finish',{flowId:start.flowId,credential:a.assertion(start.challenge,s.subject)});const context={origin,subject:s.subject,sessionId:s.sessionId,address:x.address,credentialId:a.id,flowId:x.flowId,challenge:x.challenge,envelopeDigest:x.envelopeDigest};return managed(s,'unlock/prove',{flowId:x.flowId,proof:signProof(w.handle,w.address,messageHex(passkeyRecoveryMessage(context)))});}
assert.equal((await managed(user,'list')).recoveryReady,false);
await recover(user,auth);await recover(user,auth);assert.equal((await managed(user,'list')).recoveryReady,false);
let version=(await managed(user,'list')).stateVersion;
await assert.rejects(managed(user,'revoke/start',{targetId:auth.id,authorizerId:backup.id,stateVersion:version}));
await recover(user,backup);version=(await managed(user,'list')).stateVersion;assert.equal((await managed(user,'list')).recoveryReady,true);
await assert.rejects(managed(user,'revoke/start',{targetId:auth.id,authorizerId:auth.id,stateVersion:version}));
await assert.rejects(managed(user,'revoke/start',{targetId:auth.id,authorizerId:backup.id,stateVersion:'1'.repeat(64)}));
const revStart=()=>managed(user,'revoke/start',{targetId:auth.id,authorizerId:backup.id,stateVersion:version});
const rev1=await revStart();await assert.rejects(managed(user,'revoke/finish',{flowId:rev1.flowId,credential:backup.assertion(rev1.challenge,user.subject,{flags:0x19})}));
async function revokeProof(){const r=await revStart();await assert.rejects(managed(other,'revoke/finish',{flowId:r.flowId,credential:backup.assertion(r.challenge,user.subject)}));
 const x=await managed(user,'revoke/finish',{flowId:r.flowId,credential:backup.assertion(r.challenge,user.subject)});
 const ctx={origin,subject:user.subject,sessionId:user.sessionId,address:x.address,credentialId:backup.id,flowId:x.flowId,challenge:x.challenge,envelopeDigest:x.envelopeDigest,targetId:x.targetId,stateVersion:x.stateVersion};
 return {x,ctx};}
const badRev=await revokeProof();const wrong=signProof(w.handle,w.address,messageHex(passkeyRevocationMessage({...badRev.ctx,stateVersion:'a'.repeat(64)})));
await assert.rejects(managed(user,'revoke/prove',{flowId:badRev.x.flowId,proof:wrong}));
const okRev=await revokeProof();const okproof=signProof(w.handle,w.address,messageHex(passkeyRevocationMessage(okRev.ctx)));
assert.deepEqual(await managed(user,'revoke/prove',{flowId:okRev.x.flowId,proof:okproof}),{revoked:true,reauthenticate:true});
await assert.rejects(managed(user,'revoke/prove',{flowId:okRev.x.flowId,proof:okproof}));
assert.equal(revoked.has(auth.id),true);assert(!revoked.has(backup.id));assert(!sessions.has(user.sessionId));assert(sessions.has(other.sessionId));
console.log('Managed WebAuthn revocation: distinct actual recovery, wrong UV, wrong session, wrong state/version/proof, exact CIP8 ownership, single-use revoke and session invalidation PASS.');
w.handle.close();alien.handle.close();legacyW.handle.close();
console.log('Native actual WebAuthn ES256 registration/assertion + actual CIP8 first/legacy/additional enrollment, session/origin/UV/replay/CAS/ciphertext/Google takeover denied, fresh recovery and standalone gate PASS (synthetic only; no PRF output, DB mutation, funding or real browser synchronization).');
