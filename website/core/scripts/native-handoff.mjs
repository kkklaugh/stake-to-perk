// Read-only, same-tab native identity handoff. Exact isolated Preprod only;
// no transaction signing, submission, keeper, seed, OAuth or passkey secrets.
import {createHash,createPrivateKey,createPublicKey,randomBytes,timingSafeEqual,sign,verify} from 'node:crypto';
export const nativePublicParentOrigin='https://stake-to-perk-preprod.vercel.app';
export const handoffProtocol='dyad-native-read-handoff-v1';
export const handoffSigner='https://dyad-native-wallet-preprod.vercel.app';
export const handoffTTL=600000;
export const handoffAddress=x=>typeof x==='string'&&/^00[a-f0-9]{112}$/.test(x);
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const sig=x=>typeof x==='string'&&/^[a-f0-9]{128}$/.test(x);
const int=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,keys)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const digest=x=>createHash('sha256').update(x,'utf8').digest('hex');
const eq=(a,b)=>hash(a)&&hash(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const proofShape=p=>exact(p,['signature','key'])&&typeof p.signature==='string'&&/^(?:[a-f0-9]{2}){1,4096}$/.test(p.signature)&&typeof p.key==='string'&&/^(?:[a-f0-9]{2}){1,1024}$/.test(p.key);
// Reviewed isolated nofund public issuer pins; no environment-only activation. Two
// independent Ed25519 issuer keys, never OAuth/probe/catalog secrets.
export const reviewedNativeHandoffIssuerPins=Object.freeze({parentPublicKey:'d0ab8054f0164503d5b9d05a1590f92e0eef9a05c0bce1458c93d17facbf4bae',signerPublicKey:'5009636c1bcd843c7480465ff312485f658f86abede53766b02b659e7882ce27'});
const bytes=x=>Buffer.from(JSON.stringify(x),'utf8');
export const nativeHandoffStartBytes=x=>bytes(['dyad-native-read-handoff-start-v1',nativePublicParentOrigin,handoffSigner,x.state,x.challenge,x.expiresAt,x.mode]);
export const nativeHandoffRedeemBytes=x=>bytes(['dyad-native-read-handoff-issued-v1',nativePublicParentOrigin,handoffSigner,x.state,x.challenge,x.address,x.expiresAt,x.sessionBinding,x.credentialBinding,digest(x.code),digest(JSON.stringify([x.proof.signature,x.proof.key])),x.attestedAt]);
export function nativeHandoffParentIssuer(env,pin=reviewedNativeHandoffIssuerPins){
 if(!pin||!hash(pin.parentPublicKey)||!hash(pin.signerPublicKey)||pin.parentPublicKey===pin.signerPublicKey)return null;
 const seed=env.DYAD_NATIVE_PUBLIC_READ_HANDOFF_PARENT_SEED,peer=env.DYAD_NATIVE_PUBLIC_READ_HANDOFF_SIGNER_PUBLIC_KEY;
 if(!hash(seed)||peer!==pin.signerPublicKey||seed===peer||Object.entries(env).some(([k,v])=>k!=='DYAD_NATIVE_PUBLIC_READ_HANDOFF_PARENT_SEED'&&k!=='DYAD_NATIVE_PUBLIC_READ_HANDOFF_SIGNER_PUBLIC_KEY'&&/^(?:DYAD_|BLOB_)/.test(k)&&(v===seed||v===peer)))return null;
 try{const key=createPrivateKey({type:'pkcs8',format:'der',key:Buffer.concat([Buffer.from('302e020100300506032b657004220420','hex'),Buffer.from(seed,'hex')])});
  if(createPublicKey(key).export({type:'spki',format:'der'}).subarray(-32).toString('hex')!==pin.parentPublicKey)return null;
  const signer=createPublicKey({type:'spki',format:'der',key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(peer,'hex')])});
  return {start:x=>sign(null,nativeHandoffStartBytes(x),key).toString('hex'),verifyRedeem:x=>sig(x.issuerSignature)&&verify(null,nativeHandoffRedeemBytes(x),signer,Buffer.from(x.issuerSignature,'hex'))};
 }catch{return null;}
}
export const nativeHandoffRoute=/^\/api\/v2\/evergreen\/native-handoff-(?:terms|start|redeem|snapshot)$/;
export function nativeHandoffScope(env,origin,scope){return origin===nativePublicParentOrigin&&env.VERCEL_PROJECT_ID==='prj_EYivUZaVUygMTVNrrihY5OFMLzhj'&&env.VERCEL_ENV==='production'&&env.VERCEL_GIT_COMMIT_REF==='main'&&env.DYAD_NATIVE_PUBLIC_SAME_TAB_ENABLED==='1'&&scope?.allowed===true&&scope.migrated===true&&!scope.readOnly;}
export function nativeHandoffMessage({state,challenge,address,expiresAt,sessionBinding,credentialBinding}){
 if(!hash(state)||!hash(challenge)||!handoffAddress(address)||!hash(sessionBinding)||!hash(credentialBinding)||!int(expiresAt))throw Error('handoff-proof');
 return Buffer.from(JSON.stringify([handoffProtocol,nativePublicParentOrigin,handoffSigner,state,challenge,address,expiresAt,sessionBinding,credentialBinding]),'utf8');
}
export function createNativeHandoff({clock=Date.now,seal,open,verifyProof,consume,issuePortfolio,readPortfolio,snapshot,issuer,reply,reject,enabled=false}={}){
 if(!enabled||![clock,seal,open,verifyProof,consume,issuePortfolio,readPortfolio,snapshot,issuer?.start,issuer?.verifyRedeem,reply,reject].every(f=>typeof f==='function'))return null;
 return async function handle(action,input,origin){
  if(origin!==nativePublicParentOrigin)return reject('native-handoff-unavailable',503);
  if(action==='native-handoff-terms')return reply({protocol:handoffProtocol,readOnly:true});
  if(action==='native-handoff-start'){
   if(!exact(input,['challenge','expectedOwner','mode'])||!['connect','switch'].includes(input.mode)||input.mode==='switch'&&input.expectedOwner!==null||!hash(input.challenge)||(input.expectedOwner!==null&&!handoffAddress(input.expectedOwner)))return reject('native-handoff-invalid',400);
   const state=randomBytes(32).toString('hex'),nonce=randomBytes(16).toString('base64url'),issuedAt=clock(),expiresAt=issuedAt+handoffTTL;
   const claim={protocol:handoffProtocol,origin,state,challenge:input.challenge,expectedOwner:input.expectedOwner,mode:input.mode,nonce,issuedAt,expires:expiresAt};
   const startAuth=await issuer.start({state,challenge:claim.challenge,expiresAt,mode:claim.mode});if(!sig(startAuth))return reject('native-handoff-unavailable',503);
   return reply({protocol:handoffProtocol,state,challenge:claim.challenge,expiresAt,mode:claim.mode,startAuth,ticket:seal('native-public-handoff-start',claim)});
  }
  if(action==='native-handoff-redeem'){
   if(!exact(input,['state','verifier','ticket','code','proof','address','expiresAt','sessionBinding','credentialBinding','issuerSignature','attestedAt'])||!hash(input.state)||!hash(input.verifier)||!hash(input.code)||!hash(input.sessionBinding)||!hash(input.credentialBinding)||!sig(input.issuerSignature)||!int(input.attestedAt)||!handoffAddress(input.address)||!int(input.expiresAt)||!proofShape(input.proof))return reject('native-handoff-invalid',400);
   let c;try{c=open('native-public-handoff-start',input.ticket,origin);}catch{return reject('native-handoff-proof',403);}
   const time=clock();
   if(!c||c.protocol!==handoffProtocol||c.state!==input.state||(c.expectedOwner!==null&&c.expectedOwner!==input.address)||c.expires!==input.expiresAt||!int(c.issuedAt)||c.issuedAt>time||c.expires-c.issuedAt!==handoffTTL||c.expires<=time||input.attestedAt>time+1000||time-input.attestedAt>30000||input.attestedAt<c.issuedAt||!eq(c.challenge,digest(input.verifier))||await issuer.verifyRedeem({...input,challenge:c.challenge})!==true||await verifyProof(input.proof,input.address,nativeHandoffMessage({state:c.state,challenge:c.challenge,address:input.address,expiresAt:c.expires,sessionBinding:input.sessionBinding,credentialBinding:input.credentialBinding}))!==true)return reject('native-handoff-proof',403);
   // Atomic shared consumed nonce + existing portfolio session insert. No
   // duplicate authorization on replay even with correct proof/verifier.
   return consume(c,(_shops,state)=>issuePortfolio({claim:c,state,address:input.address,origin}));
  }
  if(action==='native-handoff-snapshot'){
   if(!exact(input,['wallet','accessPass'])||!exact(input.wallet,['networkId','changeAddress'])||input.wallet.networkId!==0||!handoffAddress(input.wallet.changeAddress)||await readPortfolio(input,origin)!==true)return reject('native-handoff-proof',403);
   try{const data=await snapshot(input.wallet.changeAddress);if(await readPortfolio(input,origin)!==true)return reject('native-handoff-proof',403);return reply(data);}catch{return reject('native-handoff-chain',503);}
  }
  return reject('native-handoff-unavailable',503);
 };
}
