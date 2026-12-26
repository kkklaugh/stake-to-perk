import {Serialization} from '@cardano-sdk/core';
import {createPublicKey,verify} from 'node:crypto';
import {blake2b} from '@noble/hashes/blake2b';
const hex=(x,n)=>typeof x==='string'&&new RegExp('^[a-f0-9]{'+n+'}$').test(x);
export function validateSignedJournal(record){
 try{
 const {address,hash,unsigned,witness}=record;
 if(!/^00[0-9a-f]{112}$/.test(address)||!hex(hash,64))return false;
 const tx=Serialization.Transaction.fromCbor(unsigned);
 if(tx.getId()!==hash||!Number.isSafeInteger(tx.body().ttl())||tx.body().ttl()<=0||tx.isValid()!==true||tx.body().networkId()!==undefined&&tx.body().networkId()!==0||tx.witnessSet().vkeys()?.size()||!tx.body().outputs().every(x=>x.address().getNetworkId()===0))return false;
 const witnessSet=Serialization.TransactionWitnessSet.fromCbor(witness);
 const core=witnessSet.toCore(),sigs=core.signatures;
 if(!sigs||sigs.size<1||sigs.size>2||Object.entries(core).some(([k,v])=>k!=='signatures'&&v!==undefined&&v!==null&&(!Array.isArray(v)||v.length!==0)))return false;
 let hasPayment=false;
 for(const [pub,sig] of sigs){
  if(!hex(pub,64)||!hex(sig,128))return false;
  const raw=Buffer.from(pub,'hex'),h=Buffer.from(blake2b(raw,{dkLen:28})).toString('hex');
  if(h===address.slice(2,58))hasPayment=true;
  else if(h!==address.slice(58))return false;
  const key=createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),raw])});
  if(!verify(null,Buffer.from(hash,'hex'),key,Buffer.from(sig,'hex')))return false;
 }
 return hasPayment;
 }catch{return false;}
}
