// Dormant source candidate; never serve the signer from a third-party script origin.
import {Bip32PrivateKey,ready} from '@cardano-sdk/crypto';
import {Cardano,Serialization} from '@cardano-sdk/core';
import {entropyToMnemonic,mnemonicToEntropy,validateMnemonic} from '@scure/bip39';
import {wordlist} from '@scure/bip39/wordlists/english';
import cbor from 'cbor';
import {Buffer} from 'buffer';
const h=0x80000000, enc=new TextEncoder(), dec=new TextDecoder();
const addressRx=/^00[0-9a-f]{112}$/;
const hex=(x)=>Buffer.from(x).toString('hex');
const bytes=x=>Buffer.from(x,'hex');
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const iterations=600000;
const phraseRx=/^[a-z]+(?: [a-z]+){23}$/;
function validPhrase(p){return typeof p==='string'&&phraseRx.test(p)&&validateMnemonic(p,wordlist);}
function validSubject(s){return typeof s==='string'&&/^[a-zA-Z0-9_-]{20,128}$/.test(s);}
function validPassword(p){return typeof p==='string'&&p.length>=16&&p.length<=256;}
function aad(v){return enc.encode(JSON.stringify(['dyad-native-v1',v.subject,v.address,v.salt,v.iv,iterations]));}
async function aes(password,salt){
 if(!validPassword(password))throw Error('Use a strong independent passphrase (16–256 characters).');
 const input=enc.encode(password);
 try{const k=await crypto.subtle.importKey('raw',input,'PBKDF2',false,['deriveKey']);
 return await crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt:bytes(salt),iterations},k,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);}finally{input.fill(0);}
}
async function keys(phrase){
 if(!validPhrase(phrase))throw Error('invalid-recovery');
 await ready();
 const entropy=mnemonicToEntropy(phrase,wordlist);
 let root,account,pay,stake;
 try {
  root=Bip32PrivateKey.fromBip39Entropy(Buffer.from(entropy),'');
  account=root.derive([1852+h,1815+h,h]);
  pay=account.derive([0,0]).toRawKey();
  stake=account.derive([2,0]).toRawKey();
  const address='00'+pay.toPublic().hash().hex()+stake.toPublic().hash().hex();
  if(!addressRx.test(address))throw Error('invalid-address');
  return {pay,stake,address,close(){pay.bytes().fill(0);stake.bytes().fill(0);}};
 }finally{entropy.fill(0);root?.bytes().fill(0);account?.bytes().fill(0);}
}
export function generateRecovery(){const entropy=random(32);try{return entropyToMnemonic(entropy,wordlist);}finally{entropy.fill(0);}}
export async function recoveryAddress(phrase){const k=await keys(phrase);try{return k.address;}finally{k.close();}}
function validateEnvelope(v){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!=='address,ciphertext,iv,salt,subject,version'||
 v.version!==1||!validSubject(v.subject)||!addressRx.test(v.address)||!/^[a-f0-9]{64}$/.test(v.salt)||!/^[a-f0-9]{24}$/.test(v.iv)||
 typeof v.ciphertext!=='string'||v.ciphertext.length>1024||!/^(?:[a-f0-9]{2})+$/.test(v.ciphertext))throw Error('invalid-encrypted-backup');
 return v;
}
export async function sealRecovery({subject,phrase,confirmedPhrase,password,expectedAddress}){
 if(!validSubject(subject)||phrase!==confirmedPhrase||!validPhrase(phrase))throw Error('recovery-verification-required');
 const address=await recoveryAddress(phrase);
 if(expectedAddress!==null&&expectedAddress!==address)throw Error('wrong-account-wallet');
 const v={version:1,subject,address,salt:hex(random(32)),iv:hex(random(12)),ciphertext:''};
 const k=await aes(password,v.salt),plain=enc.encode(phrase);
 try{v.ciphertext=hex(await crypto.subtle.encrypt({name:'AES-GCM',iv:bytes(v.iv),additionalData:aad(v),tagLength:128},k,plain));return validateEnvelope(v);}finally{plain.fill(0);}
}
export async function unlockRecovery({envelope,subject,password,expectedAddress}){
 const v=validateEnvelope(envelope);
 if(v.subject!==subject||v.address!==expectedAddress)throw Error('wrong-account-wallet');
 const k=await aes(password,v.salt);let plain;
 try{plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(v.iv),additionalData:aad(v),tagLength:128},k,bytes(v.ciphertext)));
  const handle=await keys(dec.decode(plain));
  if(handle.address!==expectedAddress){handle.close();throw Error('invalid-address');}
  return handle;
 }finally{plain?.fill(0);}
}
// An authenticated, independently reviewed wallet action supplies an exact approved
// body hash. This function itself cannot authorize a spend or submit a transaction.
export function signWitness(handle,txHex,approvedHash,stakeApproved=false){
 if(!/^[a-f0-9]{64}$/.test(approvedHash)||typeof txHex!=='string'||txHex.length>90000||!/^(?:[a-f0-9]{2})+$/.test(txHex))throw Error('invalid-preview');
 const tx=Serialization.Transaction.fromCbor(txHex);
 if(tx.getId()!==approvedHash||tx.body().outputs().some(o=>o.address().getNetworkId()!==0))throw Error('changed-transaction');
 const witness=new Map([[0,[handle.pay,...(stakeApproved?[handle.stake]:[])].map(k=>[bytes(k.toPublic().hex()),bytes(k.sign(approvedHash).hex())])]]);
 return hex(cbor.encode(witness));
}
export function signProof(handle,address,payload){
 if(address!==handle.address||typeof payload!=='string'||payload.length>3000||!/^(?:[a-f0-9]{2})+$/.test(payload))throw Error('invalid-proof-request');
 const protectedHeader=cbor.encode(new Map([[1,-8],['address',bytes(address)]]));
 const message=bytes(payload);
 const signature=bytes(handle.pay.sign(hex(cbor.encode(['Signature1',protectedHeader,Buffer.alloc(0),message]))).hex());
 return {signature:hex(cbor.encode([protectedHeader,new Map([['hashed',false]]),message,signature])),key:hex(cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,bytes(handle.pay.toPublic().hex())]])))};
}
export const bech32=address=>Cardano.Address.fromBytes(address).toBech32();
