// PRF output and wallet entropy are client-only. Server receives the
// authenticated encrypted entropy envelope, per-credential, never PRF.
import {nativePin} from './pins.mjs';
import {walletFromEntropy} from './vault.mjs';
import {validatePasskeyEnvelope,passkeyEnvelopeAAD} from './passkey-protocol.mjs';
const hex=x=>Array.from(x,v=>v.toString(16).padStart(2,'0')).join('');
const bytes=x=>Uint8Array.from(x.match(/../g),v=>parseInt(v,16));
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const require=x=>{if(!x)throw Error('passkey-vault-invalid');};
const rpId=new URL(nativePin.signer).hostname;
function validBytes(x){return x instanceof Uint8Array&&x.length===32;}
async function derive(prf,v){
 require(validBytes(prf));
 const raw=prf.slice();
 try{
  const key=await crypto.subtle.importKey('raw',raw,'HKDF',false,['deriveKey']);
  return await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:bytes(v.hkdfSalt),info:passkeyEnvelopeAAD(v)},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 }finally{raw.fill(0);}
}
export async function sealPasskeyEntropy({entropy,prf,subject,address,credentialId,prfSalt}){
 require(validBytes(entropy)&&validBytes(prf));
 const wallet=await walletFromEntropy(entropy);
 try{require(wallet.address===address);}finally{wallet.close();}
 // Ciphertext placeholder is only to validate immutable AAD field shape
 // before encryption; AAD excludes ciphertext itself.
 const v=validatePasskeyEnvelope({version:2,subject,address,credentialId,rpId,prfSalt,hkdfSalt:hex(random(32)),iv:hex(random(12)),ciphertext:'0'.repeat(96)});
 const key=await derive(prf,v),plain=entropy.slice();
 try{const ciphertext=hex(new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:bytes(v.iv),additionalData:passkeyEnvelopeAAD(v),tagLength:128},key,plain)));return validatePasskeyEnvelope({...v,ciphertext});}
 finally{plain.fill(0);}
}
export async function openPasskeyEntropy({envelope,prf,subject,expectedAddress,credentialId,prfSalt}){
 const v=validatePasskeyEnvelope(envelope);
 require(v.subject===subject&&v.address===expectedAddress&&v.credentialId===credentialId&&v.prfSalt===prfSalt&&v.rpId===rpId&&validBytes(prf));
 const key=await derive(prf,v);let plain,handle;
 try{
  plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(v.iv),additionalData:passkeyEnvelopeAAD(v),tagLength:128},key,bytes(v.ciphertext)));
  require(validBytes(plain));handle=await walletFromEntropy(plain);require(handle.address===expectedAddress);
  return plain;
 }catch(e){plain?.fill(0);throw e;}finally{handle?.close();}
}
export async function unlockPasskeyRecovery(args){
 const entropy=await openPasskeyEntropy(args);
 try{return await walletFromEntropy(entropy);}finally{entropy.fill(0);}
}
