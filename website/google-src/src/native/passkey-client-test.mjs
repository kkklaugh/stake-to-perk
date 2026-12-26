import assert from 'node:assert/strict';
import {generateRecoveryEntropy,recoveryPhrase,recoveryAddress,walletFromEntropy,sealRecovery,openLegacyRecoveryEntropy} from './vault.mjs';
import {sealPasskeyEntropy,openPasskeyEntropy} from './passkey-vault.mjs';
import {createPasskeyClient,registrationWire,assertionWire,registrationOptions,assertionOptions,base64url} from './passkey-client.mjs';
import {PASSKEY_ORIGIN,PASSKEY_RP_ID,passkeyEnvelopeDigest,passkeyEnrollmentMessage,passkeyRecoveryMessage,passkeyRevocationMessage} from './passkey-protocol.mjs';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {nativeWalletProvider} from './session.mjs';
const rand=n=>crypto.getRandomValues(new Uint8Array(n));
const subject=base64url(rand(32)),sessionId=base64url(rand(32)),credentialId=base64url(rand(32)),prfSalt='aa'.repeat(32),prf=rand(32),entropy=generateRecoveryEntropy();
const initial=await walletFromEntropy(entropy),address=initial.address;initial.close();
assert.equal(await recoveryAddress(recoveryPhrase(entropy)),address);
const v=await sealPasskeyEntropy({entropy,prf,subject,address,credentialId,prfSalt});
assert.equal(v.ciphertext.length,96);
assert(!JSON.stringify(v).includes(Buffer.from(entropy).toString('hex')));assert(!JSON.stringify(v).includes(Buffer.from(prf).toString('hex')));
const args={envelope:v,prf,subject,expectedAddress:address,credentialId,prfSalt};
let recovered=await openPasskeyEntropy(args);assert.deepEqual(recovered,entropy);recovered.fill(0);
for(const invalid of [{prf:rand(32)},{subject:base64url(rand(32))},{expectedAddress:'00'+'ee'.repeat(56)},{credentialId:base64url(rand(32))},{prfSalt:'bc'.repeat(32)},{envelope:{...v,ciphertext:'ff'.repeat(48)}},{envelope:{...v,hkdfSalt:'33'.repeat(32)}},{envelope:{...v,rpId:'evil.example'}}])await assert.rejects(()=>openPasskeyEntropy({...args,...invalid}));
const secondId=base64url(rand(32)),secondPrf=rand(32),secondSalt='bb'.repeat(32);
const secondEnvelope=await sealPasskeyEntropy({entropy,prf:secondPrf,subject,address,credentialId:secondId,prfSalt:secondSalt});
assert.notEqual(secondEnvelope.ciphertext,v.ciphertext);
recovered=await openPasskeyEntropy({envelope:secondEnvelope,prf:secondPrf,subject,expectedAddress:address,credentialId:secondId,prfSalt:secondSalt});assert.deepEqual(recovered,entropy);recovered.fill(0);
const legacyPhrase=recoveryPhrase(entropy),oldEnvelope=await sealRecovery({subject,phrase:legacyPhrase,confirmedPhrase:legacyPhrase,password:'synthetic legacy test passphrase',expectedAddress:address});
const migrated=await openLegacyRecoveryEntropy({envelope:oldEnvelope,subject,password:'synthetic legacy test passphrase',expectedAddress:address});
assert.deepEqual(migrated,entropy);migrated.fill(0);
console.log('Passkey AES-GCM entropy backup, independent credential rewrap, wrong PRF/address/subject/tamper denial, exact legacy migration PASS');

const rawId=rand(32),id=base64url(rawId),prfReference=rand(32),records=new Map(),flows=new Map();
let identity={subject,sessionId,bound:false,address:null,passkeysEnabled:true,signingEnabled:false},activeCredential=id,issuedPrf=null,mode='ok';
const ch=()=>base64url(rand(32)),registration=(salt)=>({flowId:ch(),prfSalt:salt,options:{challenge:ch(),rp:{name:'Dyad wallet',id:PASSKEY_RP_ID},user:{id:subject,name:'Dyad wallet',displayName:'Dyad wallet'},pubKeyCredParams:[{type:'public-key',alg:-7}],attestation:'none',authenticatorSelection:{residentKey:'required',userVerification:'required'},excludeCredentials:[]}});
const assertion=(key,salt)=>{const challenge=ch();return {flowId:ch(),credentialId:key,prfSalt:salt,challenge,options:{challenge,rpId:PASSKEY_RP_ID,userVerification:'required',allowCredentials:[{id:key,type:'public-key'}]}};};
const b=()=>rand(32).buffer;
const credential=(key,creation)=>{const decoded=Uint8Array.from(atob(key.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));issuedPrf=(key===id?prfReference:secondPrf).slice();return {id:key,rawId:decoded.buffer,type:'public-key',response:creation?{clientDataJSON:b(),attestationObject:b()}:{clientDataJSON:b(),authenticatorData:b(),signature:b(),userHandle:null},getClientExtensionResults:()=>({prf:creation?(mode==='missing-create-flag'?{}:{enabled:mode!=='unsupported'}):mode==='unsupported'?{}:{results:{first:issuedPrf.buffer}}}),toJSON(){throw Error('Never serialize WebAuthn object');}};};
const checks=(payload)=>{
 assert(!JSON.stringify(payload).includes(Buffer.from(prfReference).toString('hex')));
 assert(!JSON.stringify(payload).includes(base64url(prfReference)));
 if(payload?.credential)assert.deepEqual(payload.credential.clientExtensionResults,{});
};
async function request(path,payload){
 checks(payload);
 if(path==='passkeys/register/start'){const flow=registration(activeCredential===id?prfSalt:secondSalt);flows.set(flow.flowId,flow);return flow;}
 if(path==='passkeys/register/credential'){assert(flows.delete(payload.flowId));const flow=assertion(payload.credential.id,payload.credential.id===id?prfSalt:secondSalt);flows.set(flow.flowId,flow);return flow;}
 if(path==='passkeys/register/finish'){
  const flow=flows.get(payload.flowId);assert(flow&&flows.delete(payload.flowId));const digest=await passkeyEnvelopeDigest(payload.envelope);
  const message=passkeyEnrollmentMessage({origin:PASSKEY_ORIGIN,subject,sessionId:identity.sessionId,address:payload.address,credentialId:flow.credentialId,flowId:flow.flowId,challenge:flow.challenge,envelopeDigest:digest});
  assert(verifyWalletProof(payload.proof,payload.address,Buffer.from(message)));
  if(identity.bound)assert.equal(payload.address,identity.address);
  records.set(flow.credentialId,payload.envelope);identity={...identity,bound:true,address:payload.address};return {address:payload.address,credentialId:flow.credentialId};
 }
 if(path==='passkeys/unlock/start'){assert(records.has(payload.id));const flow=assertion(payload.id,records.get(payload.id).prfSalt);flows.set(flow.flowId,flow);return flow;}
 if(path==='passkeys/unlock/finish'){const f=flows.get(payload.flowId);assert(f&&flows.delete(payload.flowId));const envelope=records.get(f.credentialId),flowId=ch(),challenge=ch(),envelopeDigest=await passkeyEnvelopeDigest(envelope);flows.set(flowId,{...f,flowId,challenge,envelopeDigest});return {address:identity.address,envelope,flowId,challenge,envelopeDigest};}
 if(path==='passkeys/unlock/prove'){const f=flows.get(payload.flowId);assert(f&&flows.delete(payload.flowId));assert(verifyWalletProof(payload.proof,identity.address,Buffer.from(passkeyRecoveryMessage({origin:PASSKEY_ORIGIN,subject,sessionId:identity.sessionId,address:identity.address,credentialId:f.credentialId,flowId:f.flowId,challenge:f.challenge,envelopeDigest:f.envelopeDigest}))));return {verified:true,address:identity.address};}
 throw Error('unexpected request');
}
const credentials={create:async({publicKey})=>{assert.equal(publicKey.rp.id,PASSKEY_RP_ID);return credential(activeCredential,true);},get:async({publicKey})=>{assert.equal(publicKey.rpId,PASSKEY_RP_ID);return credential(base64url(publicKey.allowCredentials[0].id),false);}};
const api=createPasskeyClient({request,credentials,origin:PASSKEY_ORIGIN});
assert.throws(()=>createPasskeyClient({request,credentials,origin:'https://evil.example'}));
const reg=registration(prfSalt),a=assertion(id,prfSalt);
assert.throws(()=>registrationOptions({...reg,options:{...reg.options,rp:{id:'evil.example',name:'Dyad'}}},PASSKEY_RP_ID));
assert.throws(()=>assertionOptions({...a,options:{...a.options,allowCredentials:[]}},PASSKEY_RP_ID));
assert.deepEqual(registrationWire(credential(id,true)).clientExtensionResults,{});
assert.deepEqual(assertionWire(credential(id,false)).clientExtensionResults,{});
const current=async()=>identity,signal=new AbortController().signal;
mode='missing-create-flag';const flow=await api.startRegistration({identity,current,signal});
assert.equal(identity.bound,false);assert.equal(records.size,0);
mode='unsupported';let entropyCalled=0;await assert.rejects(()=>api.finishRegistration({flow,identity,current,entropyProvider:async()=>{entropyCalled++;return entropy.slice();},signal}),/passkey-prf-unsupported/);
assert.equal(entropyCalled,0);assert.equal(identity.bound,false);assert.equal(records.size,0);
mode='missing-create-flag';const secondFlow=await api.startRegistration({identity,current,signal});
mode='ok';await api.finishRegistration({flow:secondFlow,identity,current,entropyProvider:async()=>entropy.slice(),signal});
const cancel=new AbortController();let finishLate;
const hanging=createPasskeyClient({origin:PASSKEY_ORIGIN,credentials:{...credentials,get:()=>new Promise(r=>{finishLate=r;})},request});
const pending=hanging.unlock({id,identity,current,signal:cancel.signal});
while(!finishLate)await new Promise(r=>setTimeout(r,5));
cancel.abort(new DOMException('Cancelled','AbortError'));await assert.rejects(pending,e=>e.name==='AbortError');
const late=credential(id,false);finishLate(late);await new Promise(r=>setTimeout(r,5));assert(issuedPrf.every(x=>x===0));
console.log('Create-time missing PRF metadata is provisional; missing actual assertion PRF denies before seed creation; cancellation discards late output PASS');
assert.equal(identity.address,address);assert(issuedPrf.every(x=>x===0));
identity={...identity,sessionId:ch()};
let result=await api.unlock({id,identity,current,signal});
assert(issuedPrf.every(x=>x===0));
const actual=await openPasskeyEntropy({...result,subject,expectedAddress:address});assert.deepEqual(actual,entropy);actual.fill(0);result.prf.fill(0);
activeCredential=secondId;
const add=await api.startRegistration({identity,current,signal});
const abandoned=await api.prepareRegistration({flow:add,identity,current,signal});abandoned.dispose();
let abandonedSeed=0;await assert.rejects(()=>api.finishRegistration({flow:add,identity,current,entropyProvider:async()=>{abandonedSeed++;return entropy.slice();},signal,prepared:abandoned}),/registration-expired/);assert.equal(abandonedSeed,0);
const prepared=await api.prepareRegistration({flow:add,identity,current,signal});
assert.equal(records.size,1);assert(issuedPrf.every(x=>x===0));
await api.finishRegistration({flow:add,identity,current,entropyProvider:()=>api.unlockEntropy({id,identity,current,signal}),signal,prepared});
await assert.rejects(()=>api.finishRegistration({flow:add,identity,current,entropyProvider:async()=>entropy.slice(),signal,prepared}),/registration-expired/);
identity={...identity,sessionId:ch()};
result=await api.unlock({id:secondId,identity,current,signal});result.prf.fill(0);assert.equal(records.size,2);
mode='unsupported';await assert.rejects(()=>api.unlock({id,identity,current,signal}),/passkey-prf-unsupported/);
mode='ok';let requested=0;
const switched=createPasskeyClient({origin:PASSKEY_ORIGIN,credentials:{...credentials,get:async args=>{const c=await credentials.get(args);identity={...identity,sessionId:ch()};return c;}},request:async(...args)=>{requested++;return request(...args);}});
await assert.rejects(()=>switched.unlock({id,identity,current,signal}),/identity-changed/);assert.equal(requested,1);
console.log('Passkey client sanitized wire/no PRF output, two-step new bind, fresh session recovery proof, additional credential, missing PRF/account switch deny PASS');
result=await api.unlock({id,identity,current,signal});
const controller=nativeWalletProvider({identity:{current,unlockInput:async()=>({...result,passkey:true})},chain:{snapshot:async()=>{},submit:async()=>{}},review:{transaction:async()=>{},message:async()=>false},policy:{transaction:async()=>{},message:async()=>false},journal:{reserve:async()=>false,read:async()=>null,markAttempt:async()=>false}});
const wallet=await controller.provider.enable();assert.equal(await wallet.getChangeAddress(),address);assert(result.prf.every(x=>x===0));await assert.rejects(()=>wallet.signData(address,'00'),/native-signing-paused/);controller.lock();
console.log('Native WalletSession passkey exact address, transient PRF zeroized and signing-off remains fail-closed PASS');
const version=ch(),stateVersion='ab'.repeat(32),sessionVersion=ch();
identity={...identity,sessionId:ch(),signingEnabled:true,passkeyRecoveryManagementEnabled:true,passkeyRecoveryReady:false,passkeySessionVerified:true,passkeyVerifiedCredentialId:id,passkeyVerificationVersion:sessionVersion};
result=await api.unlock({id,identity,current,signal});
let localLocks=0,reviewed=0;
const managed=nativeWalletProvider({identity:{current,unlockInput:async()=>({...result,passkey:true})},chain:{snapshot:async()=>{},submit:async()=>{}},review:{transaction:async()=>{},message:async()=>{reviewed++;return true;}},policy:{transaction:async()=>{},message:async()=>true},journal:{reserve:async()=>false,read:async()=>null,markAttempt:async()=>false},onLock:()=>{localLocks++;}});
const managedWallet=await managed.provider.enable();assert.equal(await managedWallet.getChangeAddress(),address);
await assert.rejects(()=>managedWallet.signData(address,'00'),/native-signing-paused/);assert.equal(reviewed,0);
identity={...identity,passkeyRecoveryReady:true,transactionsEnabled:false};assert(await managedWallet.signData(address,'00'));assert.equal(reviewed,1);
await assert.rejects(()=>managedWallet.signTx('invalid-cbor'),/native-signing-paused/);await assert.rejects(()=>managedWallet.submitTx('invalid-cbor'),/native-signing-paused/);assert.equal(reviewed,1);
identity={...identity,passkeyVerificationVersion:version};
await assert.rejects(()=>managedWallet.getChangeAddress(),/native-passkey-paused/);assert.equal(localLocks,1);
await assert.rejects(()=>managedWallet.signData(address,'00'),/stale-wallet-api/);
identity={...identity,passkeyVerificationVersion:sessionVersion};
let changes=0,wrongTarget=false,wrongVersion=false;
const revokeClient=createPasskeyClient({origin:PASSKEY_ORIGIN,credentials,request:async(path,payload)=>{
 checks(payload);
 if(path==='passkeys/revoke/start'){
  assert.deepEqual(payload,{targetId:secondId,authorizerId:id,stateVersion});const f=assertion(id,records.get(id).prfSalt);
  const r={...f,targetId:wrongTarget?id:secondId,stateVersion:wrongVersion?'ff'.repeat(32):stateVersion};flows.set(f.flowId,r);return r;
 }
 if(path==='passkeys/revoke/finish'){
  const f=flows.get(payload.flowId);assert(f&&flows.delete(payload.flowId));
  const e=records.get(id),flowId=ch(),challenge=ch(),envelopeDigest=await passkeyEnvelopeDigest(e);
  const info={...f,flowId,challenge,envelopeDigest};flows.set(flowId,info);
  return {credentialId:id,targetId:secondId,stateVersion,address,envelope:e,flowId,challenge,envelopeDigest};
 }
 if(path==='passkeys/revoke/prove'){
  const f=flows.get(payload.flowId);assert(f&&flows.delete(payload.flowId));
  assert(verifyWalletProof(payload.proof,address,Buffer.from(passkeyRevocationMessage({origin:PASSKEY_ORIGIN,subject,sessionId:identity.sessionId,address,credentialId:id,flowId:f.flowId,challenge:f.challenge,envelopeDigest:f.envelopeDigest,targetId:secondId,stateVersion}))));
  changes++;identity=null;return {revoked:true,reauthenticate:true};
 }
 throw Error('unexpected revoke route');
}});
const revokeArgs={identity,current,targetId:secondId,authorizerId:id,stateVersion,signal};
await assert.rejects(()=>revokeClient.revoke({...revokeArgs,targetId:id}),/passkey-revoke-target/);
wrongTarget=true;await assert.rejects(()=>revokeClient.revoke(revokeArgs),/passkey-revoke-target/);wrongTarget=false;
wrongVersion=true;await assert.rejects(()=>revokeClient.revoke(revokeArgs),/passkey-revoke-target/);wrongVersion=false;
assert.deepEqual(await revokeClient.revoke(revokeArgs),{revoked:true,reauthenticate:true});assert.equal(changes,1);assert(issuedPrf.every(x=>x===0));
console.log('Managed native passkey session exact credential/version, independent recovery gate, revoke target/version proof and local zeroization PASS');
entropy.fill(0);prf.fill(0);secondPrf.fill(0);prfReference.fill(0);
