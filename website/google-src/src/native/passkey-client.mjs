// Only the isolated signer may call WebAuthn. Explicit wire-field allowlists
// ensure client extension PRF results never enter a request or log.
import {nativePin} from './pins.mjs';
import {walletFromEntropy,signProof} from './vault.mjs';
import {openPasskeyEntropy,sealPasskeyEntropy} from './passkey-vault.mjs';
import {validatePasskeyEnvelope,passkeyEnrollmentMessage,passkeyRecoveryMessage,passkeyEnvelopeDigest,passkeyRevocationMessage} from './passkey-protocol.mjs';
const rx=/^[A-Za-z0-9_-]+$/,hex=x=>Array.from(x,v=>v.toString(16).padStart(2,'0')).join('');
const require=(x,code='passkey-invalid')=>{if(!x)throw Error(code);};
const hexBytes=x=>{require(typeof x==='string'&&/^[a-f0-9]{64}$/.test(x));return Uint8Array.from(x.match(/../g),v=>parseInt(v,16));};
const view=x=>x instanceof ArrayBuffer?new Uint8Array(x):ArrayBuffer.isView(x)?new Uint8Array(x.buffer,x.byteOffset,x.byteLength):null;
export function base64url(x,max=65536){
 const bytes=view(x);require(bytes&&bytes.byteLength>0&&bytes.byteLength<=max);
 let str='';for(let i=0;i<bytes.length;i+=8192)str+=String.fromCharCode(...bytes.subarray(i,i+8192));
 return btoa(str).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
export function fromBase64url(x,max=1024){
 require(typeof x==='string'&&x.length>0&&x.length<=Math.ceil(max*4/3)&&rx.test(x)&&x.length%4!==1);
 const bytes=Uint8Array.from(atob(x.replaceAll('-','+').replaceAll('_','/')),c=>c.charCodeAt(0));
 require(bytes.length<=max&&base64url(bytes,max)===x);
 return bytes;
}
const credId=x=>{fromBase64url(x);return x;};
const challenge=x=>{const b=fromBase64url(x,128);require(b.length>=32);return b;};
function canonicalCredential(credential){
 require(credential?.type==='public-key'&&credential.response);
 const id=credId(credential.id);
 require(base64url(credential.rawId,1024)===id,'passkey-credential-id');
 return {id,rawId:id,type:'public-key'};
}
export function registrationWire(credential){
 return {...canonicalCredential(credential),response:{clientDataJSON:base64url(credential.response.clientDataJSON,8192),attestationObject:base64url(credential.response.attestationObject,16384)},clientExtensionResults:{}};
}
export function assertionWire(credential){
 const u=credential.response.userHandle;
 return {...canonicalCredential(credential),response:{clientDataJSON:base64url(credential.response.clientDataJSON,8192),authenticatorData:base64url(credential.response.authenticatorData,4096),signature:base64url(credential.response.signature,4096),...(u!==undefined&&u!==null?{userHandle:base64url(u,64)}:{})},clientExtensionResults:{}};
}
function cleanPrf(credential,needOutput){
 const ext=credential.getClientExtensionResults()?.prf;
 const bytes=view(ext?.results?.first);
 // Create-time availability metadata is advisory only: a fresh assertion
 // must yield exactly 32 bytes before the caller generates or unwraps entropy.
 if(!needOutput){bytes?.fill(0);view(ext?.results?.second)?.fill(0);return null;}
 try{require(bytes&&bytes.length===32,'passkey-prf-unsupported');return bytes.slice();}finally{bytes?.fill(0);view(ext?.results?.second)?.fill(0);}
}
const timeout=x=>Number.isSafeInteger(x)&&x>=10000&&x<=300000?x:120000;
function listDescriptors(items=[]){
 require(Array.isArray(items)&&items.length<=16);
 return items.map(x=>{require(x.type==='public-key');return {type:'public-key',id:fromBase64url(x.id)};});
}
export function registrationOptions(flow,rpId){
 const o=flow?.options;
 require(o?.rp?.id===rpId&&typeof o.rp.name==='string'&&o.rp.name.length<=120&&
  o.user&&typeof o.user.name==='string'&&o.user.name.length<=256&&typeof o.user.displayName==='string'&&o.user.displayName.length<=256&&
  o.authenticatorSelection?.userVerification==='required'&&o.authenticatorSelection.residentKey==='required'&&o.attestation==='none');
 require(Array.isArray(o.pubKeyCredParams)&&o.pubKeyCredParams.length>0&&o.pubKeyCredParams.length<=8&&o.pubKeyCredParams.every(x=>x.type==='public-key'&&[-7,-8,-257].includes(x.alg)));
 return {challenge:challenge(o.challenge),rp:{id:rpId,name:o.rp.name},user:{id:fromBase64url(o.user.id,64),name:o.user.name,displayName:o.user.displayName},
  pubKeyCredParams:o.pubKeyCredParams.map(x=>({type:'public-key',alg:x.alg})),timeout:timeout(o.timeout),attestation:'none',
  authenticatorSelection:{residentKey:'required',requireResidentKey:true,userVerification:'required'},
  excludeCredentials:listDescriptors(o.excludeCredentials),extensions:{prf:{eval:{first:hexBytes(flow.prfSalt)}}}};
}
export function assertionOptions(flow,rpId){
 const o=flow?.options,id=credId(flow.credentialId);
 require(o?.rpId===rpId&&o.userVerification==='required'&&Array.isArray(o.allowCredentials)&&o.allowCredentials.length===1&&o.allowCredentials[0].id===id&&o.allowCredentials[0].type==='public-key');
 return {challenge:challenge(o.challenge),rpId,userVerification:'required',timeout:timeout(o.timeout),allowCredentials:[{type:'public-key',id:fromBase64url(id)}],extensions:{prf:{eval:{first:hexBytes(flow.prfSalt)}}}};
}
export function createPasskeyClient({request,credentials=globalThis.navigator?.credentials,origin=globalThis.location?.origin,pin=nativePin,onCeremony=()=>{}}){
 require(typeof request==='function'&&origin===pin.signer&&origin.startsWith('https://'),'passkey-origin');
 const rpId=new URL(pin.signer).hostname;
 const capable=()=>typeof credentials?.create==='function'&&typeof credentials?.get==='function';
 async function nativeCeremony(operation,signal){
  signal?.throwIfAborted();onCeremony(true);
  let onAbort;
  try{
   const received=Promise.resolve().then(operation);
   if(!signal)return await received;
   // Native browser/provider prompts should honor AbortSignal. The race
   // also unwinds this UI if the provider does not; discard late output.
   const cancelled=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason??new DOMException('Cancelled','AbortError'));
    signal.addEventListener('abort',onAbort,{once:true});if(signal.aborted)onAbort();
   });
   received.then(c=>{if(signal.aborted){try{cleanPrf(c,false);}catch{}}},()=>{});
   return await Promise.race([received,cancelled]);
  }finally{if(onAbort)signal?.removeEventListener('abort',onAbort);onCeremony(false);}
 }
 function sameIdentity(before,after){require(after&&after.subject===before.subject&&after.sessionId===before.sessionId,'identity-changed');}
 function sameBinding(before,after){sameIdentity(before,after);require(before.bound===after.bound&&before.address===after.address,'wallet-binding-changed');}
 async function getAssertion(flow,signal){
  require(capable(),'passkey-prf-unsupported');
  signal?.throwIfAborted();const credential=await nativeCeremony(()=>credentials.get({publicKey:assertionOptions(flow,rpId),signal}),signal);
  require(credential?.id===flow.credentialId,'passkey-credential-id');
  const prf=cleanPrf(credential,true);
  try{signal?.throwIfAborted();return {wire:assertionWire(credential),prf};}catch(e){prf.fill(0);throw e;}
 }
 async function startRegistration({identity,current,signal}){
  require(capable(),'passkey-prf-unsupported');
  sameBinding(identity,await current());
  const started=await request('passkeys/register/start',{});
  signal?.throwIfAborted();const credential=await nativeCeremony(()=>credentials.create({publicKey:registrationOptions(started,rpId),signal}),signal);
  cleanPrf(credential,false);signal?.throwIfAborted();
  sameBinding(identity,await current());
  const flow=await request('passkeys/register/credential',{flowId:started.flowId,credential:registrationWire(credential)});
  require(flow?.credentialId===credential.id&&flow.prfSalt===started.prfSalt&&flow.options?.challenge===flow.challenge);
  return flow;
 }
 // For an additional credential, each native WebAuthn prompt must have
 // its own explicit user action. Keep only the new credential's provisional
 // PRF/assertion in memory until the existing wallet is separately proved.
 const pendingRegistration=new WeakMap();
 async function prepareRegistration({flow,identity,current,signal}){
  sameBinding(identity,await current());
  const {wire,prf}=await getAssertion(flow,signal);
  try{sameBinding(identity,await current());signal?.throwIfAborted();
   let timer;let disposed=false;const prepared=Object.freeze({dispose:()=>{disposed=true;clearTimeout(timer);pendingRegistration.delete(prepared);prf.fill(0);}});
   pendingRegistration.set(prepared,{wire,prf,isDisposed:()=>disposed,flowId:flow.flowId,credentialId:flow.credentialId,subject:identity.subject,sessionId:identity.sessionId,address:identity.address,bound:identity.bound});
   timer=setTimeout(prepared.dispose,90000);timer.unref?.();
   return prepared;
  }catch(e){prf.fill(0);throw e;}
 }
 async function finishRegistration({flow,identity,current,entropyProvider,signal,prepared=null}){
  let supplied;
  if(prepared){
   supplied=pendingRegistration.get(prepared);
   if(!supplied||supplied.flowId!==flow.flowId||supplied.credentialId!==flow.credentialId||supplied.subject!==identity.subject||supplied.sessionId!==identity.sessionId||supplied.address!==identity.address||supplied.bound!==identity.bound){prepared.dispose?.();throw Error('registration-expired');}
   pendingRegistration.delete(prepared);
  }else supplied=await getAssertion(flow,signal);
  const {wire,prf}=supplied;
  let entropy,handle,restored;
  try{
   sameBinding(identity,await current());
   entropy=await entropyProvider();require(entropy instanceof Uint8Array&&entropy.length===32);
   sameBinding(identity,await current());require(!supplied.isDisposed?.(),'registration-expired');handle=await walletFromEntropy(entropy);
   const address=handle.address;require(!identity.bound||identity.address===address,'wrong-account-wallet');
   require(!supplied.isDisposed?.(),'registration-expired');const envelope=await sealPasskeyEntropy({entropy,prf,subject:identity.subject,address,credentialId:flow.credentialId,prfSalt:flow.prfSalt});require(!supplied.isDisposed?.(),'registration-expired');
   restored=await openPasskeyEntropy({envelope,prf,subject:identity.subject,expectedAddress:address,credentialId:flow.credentialId,prfSalt:flow.prfSalt});
   require(restored.length===entropy.length&&restored.every((x,i)=>x===entropy[i]),'passkey-recovery-mismatch');
   const envelopeDigest=await passkeyEnvelopeDigest(envelope);
   sameBinding(identity,await current());require(!supplied.isDisposed?.(),'registration-expired');
   signal?.throwIfAborted();const proof=signProof(handle,address,hex(passkeyEnrollmentMessage({origin,subject:identity.subject,sessionId:identity.sessionId,address,credentialId:flow.credentialId,flowId:flow.flowId,challenge:flow.challenge,envelopeDigest})));
   const result=await request('passkeys/register/finish',{flowId:flow.flowId,credential:wire,address,envelope,proof});
   require(result?.address===address,'passkey-registration-denied');
   const after=await current();sameIdentity(identity,after);require(after.bound&&after.address===address,'wrong-account-wallet');
   return {address,identity:after};
  }finally{handle?.close();entropy?.fill(0);restored?.fill(0);prf.fill(0);prepared?.dispose();}
 }
 async function unlock({id,identity,current,signal}){
  require(identity.bound,'passkey-wallet-unbound');
  sameBinding(identity,await current());
  const flow=await request('passkeys/unlock/start',{id:credId(id)});
  require(flow.credentialId===id);
  const {wire,prf}=await getAssertion(flow,signal);
  let entropy,handle,success=false;
  try{
   sameBinding(identity,await current());
   const result=await request('passkeys/unlock/finish',{flowId:flow.flowId,credential:wire});
   const envelope=validatePasskeyEnvelope(result?.envelope);
   require(result.address===identity.address&&envelope.address===identity.address&&await passkeyEnvelopeDigest(envelope)===result.envelopeDigest,'wrong-account-wallet');
   entropy=await openPasskeyEntropy({envelope,prf,subject:identity.subject,expectedAddress:identity.address,credentialId:id,prfSalt:flow.prfSalt});
   handle=await walletFromEntropy(entropy);require(handle.address===identity.address);
   sameBinding(identity,await current());
   signal?.throwIfAborted();const proof=signProof(handle,identity.address,hex(passkeyRecoveryMessage({origin,subject:identity.subject,sessionId:identity.sessionId,address:identity.address,credentialId:id,flowId:result.flowId,challenge:result.challenge,envelopeDigest:result.envelopeDigest})));
   const confirmed=await request('passkeys/unlock/prove',{flowId:result.flowId,proof});
   require(confirmed?.verified===true&&confirmed.address===identity.address,'passkey-recovery-denied');
   sameBinding(identity,await current());success=true;
   // The caller owns this temporary PRF copy and MUST zeroize it after use.
   return {envelope,prf,credentialId:id,prfSalt:flow.prfSalt};
  }finally{handle?.close();entropy?.fill(0);if(!success)prf.fill(0);}
 }
 async function unlockEntropy(args){
  const x=await unlock(args);
  try{return await openPasskeyEntropy({...x,subject:args.identity.subject,expectedAddress:args.identity.address});}finally{x.prf.fill(0);}
 }
 async function revoke({identity,current,targetId,authorizerId,stateVersion,signal}){
  require(identity.bound&&identity.passkeyRecoveryManagementEnabled===true,'passkey-management-paused');
  require(credId(targetId)!==credId(authorizerId)&&/^[a-f0-9]{64}$/.test(stateVersion),'passkey-revoke-target');
  sameBinding(identity,await current());
  const flow=await request('passkeys/revoke/start',{targetId,authorizerId,stateVersion});
  require(flow.credentialId===authorizerId&&flow.targetId===targetId&&flow.stateVersion===stateVersion,'passkey-revoke-target');
  const {wire,prf}=await getAssertion(flow,signal);
  let entropy,handle;
  try{
   sameBinding(identity,await current());signal?.throwIfAborted();
   const result=await request('passkeys/revoke/finish',{flowId:flow.flowId,credential:wire});
   require(result.credentialId===authorizerId&&result.targetId===targetId&&result.stateVersion===stateVersion,'passkey-revoke-target');
   const envelope=validatePasskeyEnvelope(result.envelope);
   require(result.address===identity.address&&envelope.address===identity.address&&await passkeyEnvelopeDigest(envelope)===result.envelopeDigest,'wrong-account-wallet');
   entropy=await openPasskeyEntropy({envelope,prf,subject:identity.subject,expectedAddress:identity.address,credentialId:authorizerId,prfSalt:flow.prfSalt});
   handle=await walletFromEntropy(entropy);require(handle.address===identity.address);
   sameBinding(identity,await current());signal?.throwIfAborted();
   const proof=signProof(handle,identity.address,hex(passkeyRevocationMessage({origin,subject:identity.subject,sessionId:identity.sessionId,address:identity.address,credentialId:authorizerId,flowId:result.flowId,challenge:result.challenge,envelopeDigest:result.envelopeDigest,targetId,stateVersion})));
   const confirmed=await request('passkeys/revoke/prove',{flowId:result.flowId,proof});
   require(confirmed?.revoked===true&&confirmed.reauthenticate===true,'passkey-revoke-denied');
   // All subject sessions are invalidated atomically. The caller locks and
   // reauthenticates; this receipt never authorizes another wallet operation.
   return confirmed;
  }finally{handle?.close();entropy?.fill(0);prf.fill(0);}
 }
 return {capable,startRegistration,prepareRegistration,finishRegistration,unlock,unlockEntropy,revoke};
}
