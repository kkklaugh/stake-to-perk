// Detached source-only fixed S2S endpoint for personally authorized manual owner test.
// No route mount, no private keys, no server transaction signature or submission.
import {createPublicKey,verify as verifyRSA} from 'node:crypto';
import {nativeManualParent,nativeManualSigner,nativeManualAudience,nativeManualPath,nativeManualHeader,nativeManualTransportSecretEnv,nativeManualOwnerPin,manualHash,manualRequestCap,manualResponseCap,verifyNativeManualRequest,makeNativeManualResponse,manualAttemptBytes} from './native-manual-owner-wire.mjs';
import {nativeManualScope} from './native-manual-owner-scope.mjs';
const signerProjectId='prj_hmy6aB9OSEPxGFx52cJes1zDKoQp',deployment=x=>typeof x==='string'&&/^dpl_[A-Za-z0-9]{12,80}$/.test(x),slug=x=>typeof x==='string'&&/^[a-z0-9][a-z0-9_-]{0,79}$/.test(x);
const need=x=>{if(!x)throw Error('native-manual-denied');};
const headers={'cache-control':'no-store, private','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const response=(x,s)=>new Response(JSON.stringify(x),{status:s,headers});
const browser=h=>[...h.keys()].some(k=>k==='origin'||k==='cookie'||k==='referer'||k==='authorization'||k.startsWith('sec-fetch-'));
const rawToken=x=>typeof x==='string'&&x.length<=16384&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(x);
function canonicalB64(s){
 need(typeof s==='string'&&s.length>0&&/^[A-Za-z0-9_-]+$/.test(s));const b=Buffer.from(s,'base64url');need(b.toString('base64url')===s);return b;
}
async function boundedJson(body,max){
 const reader=body?.getReader();need(reader);let size=0;const parts=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>max){await reader.cancel();throw Error('native-intent-denied');}parts.push(value);}const raw=new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size));return JSON.parse(raw);}
 finally{reader.releaseLock();}
}
// Independent Vercel RS256/JWKS validation. The platform trusted-source
// admission alone is NEVER accepted. No request-derived discovery/JWKS URL.
function createManualSignerJwtVerifier({pin,fetcher=fetch,now=Date.now}){
 const audience=nativeManualAudience;
 if(!audience||!pin||!slug(pin.ownerSlug)||pin.signerProjectId!==signerProjectId||pin.audience!==audience||!deployment(pin.signerDeploymentId))return null;
 const issuer='https://oidc.vercel.com/'+pin.ownerSlug,jwks=issuer+'/.well-known/jwks';
 return async token=>{
  try{
   need(typeof token==='string'&&token.length<=16384);
   const parts=token.split('.');need(parts.length===3);
   const [a,b,c]=parts.map(canonicalB64),header=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(a)),claims=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
   need(header&&header.typ==='JWT'&&header.alg==='RS256'&&typeof header.kid==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(header.kid)&&Object.keys(header).every(k=>['typ','alg','kid'].includes(k)));
   // Vercel exchanges the original function token into a custom
   // audience: outer iat is refreshed, original nbf/exp are preserved.
   // Require a fresh exchange and both lifetimes within the documented 2h.
   const validTime=()=>{const n=Math.floor(now()/1000),int=v=>Number.isSafeInteger(v)&&v>=0;return int(claims.iat)&&int(claims.nbf)&&int(claims.exp)&&claims.iat<=n+5&&claims.nbf<=n+5&&n-claims.iat<=60&&claims.exp>n&&claims.exp>claims.iat&&claims.exp>claims.nbf&&claims.nbf<=claims.iat+5&&claims.exp-claims.iat<=7200&&claims.exp-claims.nbf<=7200;};
   need(claims&&validTime()&&claims.iss===issuer&&claims.aud===pin.audience&&claims.sub==='owner:'+pin.ownerSlug+':project:'+pin.signerProjectSlug+':environment:production'&&claims.owner===pin.ownerSlug&&claims.owner_id===pin.ownerId&&claims.project===pin.signerProjectSlug&&claims.project_id===pin.signerProjectId&&claims.deployment_id===pin.signerDeploymentId&&claims.environment==='production'&&!Object.hasOwn(claims,'user_id')&&!Object.hasOwn(claims,'custom_environment_id'));
   const res=await fetcher(jwks,{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000),headers:{accept:'application/json'}});
   need(res.ok&&/^application\/json(?:\s*;|$)/i.test(res.headers.get('content-type')??''));
   const keys=await boundedJson(res.body,65536);need(Array.isArray(keys?.keys)&&keys.keys.length>0&&keys.keys.length<=16);
   const matched=keys.keys.filter(k=>k?.kid===header.kid);need(matched.length===1);
   const jwk=matched[0];need(jwk.kty==='RSA'&&(jwk.use===undefined||jwk.use==='sig')&&(jwk.alg===undefined||jwk.alg==='RS256')&&typeof jwk.n==='string'&&typeof jwk.e==='string'&&!Object.hasOwn(jwk,'d'));
   const key=createPublicKey({key:jwk,format:'jwk'});need(key.asymmetricKeyType==='rsa'&&key.asymmetricKeyDetails.modulusLength>=2048&&key.asymmetricKeyDetails.modulusLength<=4096);
   return validTime()&&verifyRSA('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),key,c);
  }catch{return false;}
 };
}

export function nativeManualEndpointMode(env,origin,scope,pin=nativeManualOwnerPin){
 const resolved=nativeManualScope(env,origin,scope,pin,{statusOnly:true});
 if(!resolved||pin.signerOrigin!==nativeManualSigner||pin.signerProjectId!==signerProjectId||!deployment(pin.signerDeploymentId)||!slug(pin.ownerSlug)||!slug(pin.signerProjectSlug)||!/^team_[A-Za-z0-9]{12,80}$/.test(pin.ownerId??'')||pin.audience!==nativeManualAudience||!manualHash(pin.signerAttemptPublicKey))return null;
 const key=env[nativeManualTransportSecretEnv];if(!manualHash(key)||Object.entries(env).some(([k,v])=>k!==nativeManualTransportSecretEnv&&/^(?:DYAD_|BLOB_)/.test(k)&&v===key))return null;return {pin:resolved,key};
}
export function createNativeManualEndpoint({mode,serviceFor,authorize,currentSigner,verifyLocalJournalAttestation,fetcher=fetch,now=Date.now}={}){
 if(!mode||![serviceFor,authorize,currentSigner,verifyLocalJournalAttestation].every(x=>typeof x==='function'))return null;
 const jwt=createManualSignerJwtVerifier({pin:mode.pin,fetcher,now});if(!jwt)return null;
 const signerKey=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),Buffer.from(mode.pin.signerAttemptPublicKey,'hex')]),format:'der',type:'spki'});
 return async req=>{
  const u=new URL(req.url);if(u.origin!==nativeManualParent||u.pathname!==nativeManualPath||u.search||req.method!=='POST')return response({code:'native-manual-paused'},503);
  if(browser(req.headers)||req.headers.has('x-dyad-native-intent-oidc')||req.headers.has('x-dyad-bootstrap-probe-oidc')||req.headers.has('x-dyad-native-pay-transaction-oidc')||!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')??''))return response({code:'native-manual-denied'},403);
  const custom=req.headers.get(nativeManualHeader),trusted=req.headers.get('x-vercel-trusted-oidc-idp-token');if(!rawToken(custom)||trusted!==null&&!rawToken(trusted)||!await jwt(custom))return response({code:'native-manual-denied'},403);
  try{
   const length=req.headers.get('content-length');need(length===null||/^\d+$/.test(length)&&Number(length)<=manualRequestCap);
   const envelope=await boundedJson(req.body,manualRequestCap),x=verifyNativeManualRequest(envelope,{key:mode.key,now}),p=x.payload;
   const guard=async()=>{verifyNativeManualRequest(envelope,{key:mode.key,now});need(await jwt(custom)&&await authorize(x.phase,p)===true&&await currentSigner(x.phase,p)===true);};
   await guard();
   // Exact local signer-server journal attestation; never accept raw
   // witness, signed transaction or raw subject credential in parent.
   const verifyAttemptAttestation=async (a,bytes)=>{
    try{return x.phase==='attempt'&&a===p&&Buffer.from(bytes).equals(manualAttemptBytes(p))&&verifyRSA(null,bytes,signerKey,Buffer.from(p.attestation,'hex'))&&await verifyLocalJournalAttestation(p)===true;}catch{return false;}
   };
   const svc=await serviceFor({phase:x.phase,payload:p,guard,verifyAttemptAttestation});need(svc&&typeof svc[x.phase]==='function');
   const result=await svc[x.phase](p);await guard();
   const out=makeNativeManualResponse(envelope,result,{key:mode.key,now});need(Buffer.byteLength(JSON.stringify(out))<=manualResponseCap);return response(out,200);
  }catch{return response({code:'native-manual-denied'},403);}
 };
}
