// Isolated origin signer. Only an explicitly pinned runtime can instantiate
// a reviewed action policy + persistent journal; never mount this on dApp.
import {unlockRecovery,signProof,signWitness} from './vault.mjs';
import {unlockPasskeyRecovery} from './passkey-vault.mjs';
import {journalIntent,reservationMessage,messageHex} from './reservation-proof.mjs';
import {nativePin} from './pins.mjs';
import {Serialization} from '@cardano-sdk/core';
import {assertAssembledPreview} from '../../../core/scripts/autopay-assemble-guard.mjs';
const addr=/^00[0-9a-f]{112}$/;
const hash=/^[0-9a-f]{64}$/;
export function nativeWalletProvider({identity,chain,review,policy,journal,origin=nativePin.signer,clock=()=>Date.now(),idleMs=120000,onLock=()=>{}}){
 for(const method of ['current','unlockInput'])if(typeof identity?.[method]!=='function')throw Error('missing-identity');
 for(const method of ['snapshot','submit'])if(typeof chain?.[method]!=='function')throw Error('missing-chain');
 for(const method of ['transaction','message'])if(typeof review?.[method]!=='function'||typeof policy?.[method]!=='function')throw Error('missing-reviewed-policy');
 for(const method of ['reserve','read','markAttempt'])if(typeof journal?.[method]!=='function')throw Error('missing-persistent-journal');
 let key=null,account=null,version=0,last=0,busy=false,approvedPending=null,idleTimer=null,verificationTimer=null,controller=null;
 function clear(notify=true){version++;clearTimeout(idleTimer);idleTimer=null;clearTimeout(verificationTimer);verificationTimer=null;controller?.abort();controller=null;key?.close();key=null;account=null;last=0;approvedPending=null;if(notify)onLock();}
 function assertLive(v,expected){if(v!==version||!key||account!==expected)throw Error('stale-wallet-api');if(clock()-last>=idleMs){clear();throw Error('native-wallet-locked');}}
 function touch(){last=clock();clearTimeout(idleTimer);idleTimer=setTimeout(clear,idleMs);idleTimer.unref?.();}
 async function checked(v,expected){
  assertLive(v,expected);
  const found=await identity.current();
  assertLive(v,expected);
  if(!found?.bound||found.subject!==account.subject||found.address!==account.address||found.sessionId!==account.sessionId){
   clear();throw Error('native-wallet-locked');
  }
  return found;
 }
 async function run(f){if(busy)throw Error('signer-busy');busy=true;try{return await f();}finally{busy=false;}}
 function verifiedSession(found,credentialId,verificationVersion){
  return found?.passkeyRecoveryManagementEnabled===true&&found.passkeySessionVerified===true&&found.passkeyVerifiedCredentialId===credentialId&&typeof verificationVersion==='string'&&verificationVersion.length>0&&found.passkeyVerificationVersion===verificationVersion;
 }
 const provider={
  name:'Dyad wallet',
  async enable(){
   clear(false);const v=version;
   const found=await identity.current();
   if(!found?.bound||!addr.test(found.address)||!found.subject||!found.sessionId)throw Error('backup-and-wallet-binding-required');
   const supplied=await identity.unlockInput(found);
   if(v!==version){supplied.prf?.fill(0);throw Error('native-wallet-changed');}
   const viaPasskey=supplied.passkey===true;const credentialId=viaPasskey?supplied.credentialId:null,verificationVersion=found.passkeyVerificationVersion;let unlocked;
   try{
    if(viaPasskey){
     if(found.passkeysEnabled!==true||found.passkeyRecoveryManagementEnabled===true&&!verifiedSession(found,credentialId,verificationVersion))throw Error('native-passkey-paused');
     unlocked=await unlockPasskeyRecovery({envelope:supplied.envelope,prf:supplied.prf,credentialId:supplied.credentialId,prfSalt:supplied.prfSalt,subject:found.subject,expectedAddress:found.address});
    }else unlocked=await unlockRecovery({envelope:supplied.envelope,subject:found.subject,password:supplied.password,expectedAddress:found.address});
   }finally{supplied.prf?.fill(0);if(typeof supplied.password==='string')supplied.password='';}
   try{const after=await identity.current();
   if(v!==version||after?.sessionId!==found.sessionId||after.subject!==found.subject||after.address!==found.address||!after.bound||viaPasskey&&(after.passkeysEnabled!==true||found.passkeyRecoveryManagementEnabled===true&&!verifiedSession(after,credentialId,verificationVersion)))throw Error('native-wallet-changed');
   }catch(e){unlocked.close();throw e;}
   key=unlocked;account=found;const active=found;controller=new AbortController();const signal=controller.signal;touch();
   const managedProof=viaPasskey&&active.passkeyRecoveryManagementEnabled===true?Object.freeze({credentialId,verificationVersion}):{};
   const check=async()=>{const found=await checked(v,active);if(viaPasskey&&(found.passkeysEnabled!==true||found.passkeyRecoveryManagementEnabled!==active.passkeyRecoveryManagementEnabled||active.passkeyRecoveryManagementEnabled===true&&!verifiedSession(found,credentialId,verificationVersion))){clear();throw Error('native-passkey-paused');}return found;};
   const signing=async(kind='message')=>{const found=await check();if(found.signingEnabled!==true||found.passkeysEnabled===true&&(!viaPasskey||!verifiedSession(found,credentialId,verificationVersion)||found.passkeyRecoveryReady!==true)||kind==='transaction'&&found.passkeysEnabled===true&&found.transactionsEnabled!==true)throw Error('native-signing-paused');return found;};
   // Revocation on another device invalidates the actual server sessions.
   // Poll only active managed handles; background reads do not extend idle
   // time or fresh verification. Operations also recheck before returning
   // a witness or attempting a network submission.
   if(viaPasskey&&active.passkeyRecoveryManagementEnabled===true){
    const poll=async()=>{try{await check();}catch{if(v===version)clear();return;}if(v===version){verificationTimer=setTimeout(poll,10000);verificationTimer.unref?.();}};
    verificationTimer=setTimeout(poll,10000);verificationTimer.unref?.();
   }
   async function currentSnapshot(){await check();const s=await chain.snapshot(active.address);await check();if(s?.network!=='preprod'||s.address!==active.address||s.verifiedPreprod!==true||!Array.isArray(s.utxos)||typeof s.balanceCbor!=='string')throw Error('unverified-preprod-snapshot');return s;}
   return {
    getNetworkId:async()=>{await check();return 0;},
    getChangeAddress:async()=>{await check();return active.address;},
    getUsedAddresses:async()=>{await check();return [active.address];},
    getUtxos:async()=>(await currentSnapshot()).utxos,
    getBalance:async()=>(await currentSnapshot()).balanceCbor,
    signTx:async(cbor,_partial=true,intentEnvelope=null)=>run(async()=>{
      await signing('transaction');const tx=Serialization.Transaction.fromCbor(cbor),expected=tx.getId();
      if(await journal.read(active.address)||!hash.test(expected)||tx.witnessSet().vkeys()?.size())throw Error('unresolved-signing-action');
      // This policy must be a reviewed, bundled signer-origin operation and
      // fresh verified ledger check, not an untrusted RPC callback or Boolean.
      const verified=await policy.transaction({cbor,hash:expected,address:active.address,snapshot:await currentSnapshot(),intentEnvelope});
      if(!verified||verified.hash!==expected)throw Error('unsupported-wallet-operation');
      const approved=await review.transaction({cbor,hash:expected,address:active.address,network:'preprod',verified});
      await signing('transaction');
      if(approved?.hash!==expected||approved.address!==active.address||approved.approved!==true)throw Error('signature-denied');
      const refreshed=await policy.transaction({cbor,hash:expected,address:active.address,snapshot:await currentSnapshot(),intentEnvelope});
      if(refreshed?.hash!==expected||refreshed.stakeApproved!==verified.stakeApproved||JSON.stringify(refreshed.display)!==JSON.stringify(verified.display))throw Error('wallet-preview-changed');
      await signing('transaction');
      const witness=signWitness(key,cbor,expected,verified.stakeApproved===true);
      const {kind,action}=journalIntent(intentEnvelope);
      const reserveMessage=reservationMessage({origin,sessionId:active.sessionId,address:active.address,hash:expected,kind,action,...managedProof});
      const proof=signProof(key,active.address,messageHex(reserveMessage));
      if(!await journal.reserve({hash:expected,address:active.address,unsigned:cbor,witness,kind,action,proof,...managedProof}))throw Error('signer-race');
      await signing('transaction');approvedPending={hash:expected,address:active.address,unsigned:cbor,witness,intentEnvelope,verified};touch();
      return witness;
    }),
    signData:async(address,payload)=>run(async()=>{
      await signing();
      if(address!==active.address||!await policy.message({address,payload,sessionId:active.sessionId}))throw Error('unsupported-proof');
      const approved=await review.message({address,payload});
      await signing();
      if(approved!==true)throw Error('signature-denied');
      touch();return signProof(key,address,payload);
    }),
    submitTx:async(cbor)=>run(async()=>{
      await signing('transaction');const tx=Serialization.Transaction.fromCbor(cbor),expected=tx.getId();
      const pending=await journal.read(active.address),local=approvedPending;
      if(pending?.hash!==expected||pending.address!==active.address||pending.attempted||local?.hash!==expected||local.address!==active.address)throw Error('unapproved-submission');
      assertAssembledPreview(local.unsigned,cbor,expected);
      const expectedWitness=Serialization.TransactionWitnessSet.fromCbor(local.witness).toCore().signatures;
      const observed=tx.witnessSet().toCore().signatures;
      // Owner-action paths must have only the exact expected vkey witnesses.
      // Multi-signer operations require a separate reviewed policy; fail closed.
      if(observed.size!==expectedWitness.size||[...expectedWitness].some(([pub,sig])=>observed.get(pub)!==sig))throw Error('changed-wallet-witness');
      const refreshed=await policy.transaction({cbor:local.unsigned,hash:expected,address:active.address,snapshot:await currentSnapshot(),intentEnvelope:local.intentEnvelope});
      if(refreshed?.hash!==expected||refreshed.stakeApproved!==local.verified.stakeApproved||JSON.stringify(refreshed.display)!==JSON.stringify(local.verified.display))throw Error('wallet-preview-changed');
      await signing('transaction');
      approvedPending=null;
      if(!await journal.markAttempt(active.address,expected,managedProof))throw Error('signer-race');
      // Journal remains until independent receipt or proven expiry. A lost
      // response, account switch, browser reload or popup closure never clears it.
      await signing('transaction');
      const receipt=await chain.submit({cbor,expected,address:active.address,signal,guard:()=>signing('transaction'),finalGuard:()=>assertLive(v,active)});
      if(receipt!==expected)throw Error('unknown-submission');
      return receipt;
    }),
   };
  }
 };
 return {provider,lock:clear};
}
