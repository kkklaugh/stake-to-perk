import assert from 'node:assert/strict';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signProof} from './vault.mjs';
import {validatedGoogleClaims,createBindingChallenge,bindWallet} from './identity.mjs';
import {verifyWalletProof} from '../wallet-proof.mjs';
const phrase=generateRecovery(), address=await recoveryAddress(phrase);
const now=Date.now(), clientId='test-client', nonce='unique-oidc-nonce';
const claims={iss:'https://accounts.google.com',sub:'123456789012345678901',aud:clientId,nonce,iat:Math.floor(now/1000),exp:Math.floor(now/1000)+300};
const subject=validatedGoogleClaims(claims,{clientId,nonce,now});
assert.throws(()=>validatedGoogleClaims({...claims,aud:'evil'},{clientId,nonce,now}));
assert.throws(()=>validatedGoogleClaims({...claims,nonce:'wrong'},{clientId,nonce,now}));
const password='synthetic test only passphrase not a secret';
const envelope=await sealRecovery({subject,phrase,confirmedPhrase:phrase,password,expectedAddress:null});
assert(!JSON.stringify(envelope).includes(phrase));
await assert.rejects(()=>unlockRecovery({envelope,subject,password:'incorrect-password-long',expectedAddress:address}));
await assert.rejects(()=>unlockRecovery({envelope,subject:'different-subject-00000',password,expectedAddress:address}));
await assert.rejects(()=>sealRecovery({subject,phrase,confirmedPhrase:'different',password,expectedAddress:null}));
await assert.rejects(()=>sealRecovery({subject,phrase,confirmedPhrase:phrase,password,expectedAddress:'00'+'0'.repeat(112)}));
const wallet=await unlockRecovery({envelope,subject,password,expectedAddress:address});
const payload=Buffer.from('fixture proof');
assert(verifyWalletProof(signProof(wallet,address,payload.toString('hex')),address,payload));
const session={subject,sessionId:'session-12345678901234567890',origin:'https://wallet.example.test',expires:now+300000};
const map=new Map(),bindings=new Map();
const store={
 getBinding:s=>bindings.get(s), createChallenge:r=>map.set(r.nonce,r),
 consumeChallenge:r=>{const x=map.get(r.nonce);if(x&&x.session===r.session){map.delete(r.nonce);return x;}},
 bindOnce:(s,a)=>{const old=bindings.get(s);if(old&&old!==a)return false;bindings.set(s,a);return true;}
};
const c=await createBindingChallenge({store,session,origin:session.origin,address,now}), proof=signProof(wallet,address,c.payload);
assert.equal((await bindWallet({store,session,origin:session.origin,address,nonce:c.nonce,proof,now})).address,address);
await assert.rejects(()=>bindWallet({store,session,origin:session.origin,address,nonce:c.nonce,proof,now}));
await assert.rejects(()=>createBindingChallenge({store,session,origin:session.origin,address:'00'+'0'.repeat(112),now}));
wallet.close();
console.log('native vault encryption, exact restore, claim validation and CIP-8 binding/replay PASS (synthetic only)');
import cbor from 'cbor';
import {Buffer} from 'buffer';
import {Serialization} from '@cardano-sdk/core';
import {nativeWalletProvider} from './session.mjs';
import {createPublicKey,verify} from 'node:crypto';
const unsigned=cbor.encode([new Map([[0,[[Buffer.alloc(32,1),0]]],[1,[[Buffer.from(address,'hex'),5000000]]],[2,170000],[3,1000]]),new Map(),true,null]).toString('hex');
const tx=Serialization.Transaction.fromCbor(unsigned), txHash=tx.getId();
let auth={...session,bound:true,address,signingEnabled:true}, consent=false, submitted=0, pending=null,afterMark=null,beforePost=null;
const candidate=nativeWalletProvider({identity:{
 current:async()=>auth,unlockInput:async()=>({envelope,password}),bindVerified:async()=>true,
},chain:{snapshot:async()=>({network:'preprod',verifiedPreprod:true,address,utxos:['fixture'],balanceCbor:'00'}),submit:async({expected,signal,guard,finalGuard})=>{if(beforePost)await beforePost();await guard();signal.throwIfAborted();finalGuard();submitted++;return expected;}},policy:{transaction:async({hash})=>({hash}),message:async()=>true},journal:{reserve:async r=>{if(pending)return false;pending={...r,attempted:false};return true;},read:async()=>pending,markAttempt:async(a,h)=>{if(!pending||pending.attempted||pending.address!==a||pending.hash!==h)return false;pending.attempted=true;if(afterMark)await afterMark();return true;}},review:{transaction:async({hash,address})=>({hash,address,approved:consent}),message:async()=>consent}});
const intentEnvelope={kind:'wallet-preparation'};
const api=await candidate.provider.enable();assert.equal(await api.getChangeAddress(),address);
await assert.rejects(()=>api.signTx(unsigned,true,intentEnvelope));
consent=true;
const witnessHex=await api.signTx(unsigned,true,intentEnvelope), witness=Serialization.TransactionWitnessSet.fromCbor(witnessHex);
const [pub,sig]=[...witness.toCore().signatures][0];
assert(verify(null,Buffer.from(txHash,'hex'),createPublicKey({format:'der',type:'spki',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(pub,'hex')])}),Buffer.from(sig,'hex')));
await assert.rejects(()=>api.signTx(unsigned,true,intentEnvelope));
const signed=cbor.encode([cbor.decodeFirstSync(Buffer.from(unsigned,'hex'))[0], cbor.decodeFirstSync(Buffer.from(witnessHex,'hex')),true,null]).toString('hex');
assert.equal(await api.submitTx(signed),txHash);assert.equal(submitted,1);
await assert.rejects(()=>api.submitTx(signed));
auth={...auth,sessionId:'different-session-0000000000'};
await assert.rejects(()=>api.getChangeAddress());
console.log('native WalletSession-compatible adapter: explicit approval, actual witness, single submit, account switch lock PASS (mock chain)');

// Race: lock after durable attempt or during async chain checks. Neither
// may send the signed body; attempted=true still forbids replay.
auth={...session,bound:true,address,signingEnabled:true};
async function approvedTx(api){
 pending=null;const w=await api.signTx(unsigned,true,intentEnvelope);
 return cbor.encode([cbor.decodeFirstSync(Buffer.from(unsigned,'hex'))[0],cbor.decodeFirstSync(Buffer.from(w,'hex')),true,null]).toString('hex');
}
const stale1=await candidate.provider.enable(),signed1=await approvedTx(stale1);
afterMark=async()=>candidate.lock();
await assert.rejects(()=>stale1.submitTx(signed1));assert.equal(submitted,1);assert.equal(pending.attempted,true);
afterMark=null;
const stale2=await candidate.provider.enable(),signed2=await approvedTx(stale2);
beforePost=async()=>candidate.lock();
await assert.rejects(()=>stale2.submitTx(signed2));assert.equal(submitted,1);assert.equal(pending.attempted,true);
beforePost=null;candidate.lock();
let locked=0;
const idle=nativeWalletProvider({idleMs:30,onLock:()=>locked++,identity:{current:async()=>auth,unlockInput:async()=>({envelope,password})},chain:{snapshot:async()=>({}),submit:async()=>{}},policy:{transaction:async()=>{},message:async()=>false},journal:{reserve:async()=>false,read:async()=>null,markAttempt:async()=>false},review:{transaction:async()=>false,message:async()=>false}});
const inactive=await idle.provider.enable();await new Promise(r=>setTimeout(r,80));
assert.equal(locked,1);await assert.rejects(()=>inactive.getChangeAddress());
console.log('native post-attempt and pre-network lock races preserve durable fence; independent idle zeroization timer PASS');

// Standalone identity acceptance cannot emit any arbitrary app signature or
// transaction witness even with correct bound wallet and explicit consent.
auth={...session,bound:true,address,signingEnabled:false};pending=null;
const standalone=await candidate.provider.enable();
assert.equal(await standalone.getChangeAddress(),address);
await assert.rejects(()=>standalone.signTx(unsigned,true,intentEnvelope),/native-signing-paused/);
await assert.rejects(()=>standalone.signData(address,'00'),/native-signing-paused/);
await assert.rejects(()=>standalone.submitTx(signed),/native-signing-paused/);
assert.equal(pending,null);assert.equal(submitted,1);candidate.lock();
console.log('Standalone native recovery read works; every application sign/submit path paused by live server session capability PASS');
