// Deliberately independent proof handler: node:crypto only; no wallet, catalog, Cardano,
// Google, DB or monetary code. Fixed proof-only source, no generic proxy.
import {createHash,createHmac,createPublicKey,verify,timingSafeEqual,randomBytes} from 'node:crypto';
export const SOURCE='dyad-native-proof-bootstrap-integrated-v1';
export const PARENT='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
export const PATH='/api/v2/evergreen/native-transport-probe',AUDIENCE=PARENT+PATH;
export const PARENT_PROJECT='prj_EYivUZaVUygMTVNrrihY5OFMLzhj',SIGNER_PROJECT='prj_hmy6aB9OSEPxGFx52cJes1zDKoQp';
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x),sha=x=>typeof x==='string'&&/^[0-9a-f]{40}$/.test(x),dpl=x=>typeof x==='string'&&/^dpl_[A-Za-z0-9]{12,80}$/.test(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const exact=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(y=>Object.hasOwn(x,y));
const need=x=>{if(!x)throw Error('proof-denied');};
const mac=(key,domain,fields)=>createHmac('sha256',Buffer.from(key,'hex')).update(SOURCE+'\0'+domain+'\0').update(JSON.stringify(fields)).digest('hex');
const eq=(a,b)=>hash(a)&&hash(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
const digest=x=>createHash('sha256').update(x).digest('hex');
const token=x=>typeof x==='string'&&x.length<=16384&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(x);
const noMoneyFlags=Object.freeze(['DYAD_AUTOPAY_ENROLLMENT','DYAD_PAY_WALLET_V3_WRITES','DYAD_PAY_WALLET_V3_CHARGES','DYAD_NATIVE_PARENT_INTENT_ENABLED','DYAD_NATIVE_RECEIPT_ENABLED','DYAD_NATIVE_WALLET_PREPARATION_ENABLED','DYAD_NATIVE_STAKE_QUOTE_ENABLED','DYAD_NATIVE_RECEIPT_STATUS_ENABLED','DYAD_NATIVE_EXECUTE_ENABLED','DYAD_NATIVE_TRANSACTIONS_ENABLED','DYAD_NATIVE_RECEIPT_EXECUTE_ENABLED']);
const flags=env=>Object.fromEntries(noMoneyFlags.map(k=>[k,env[k]??'0']));
const paused=env=>Object.values(flags(env)).every(v=>v==='0');
const headers={'cache-control':'no-store, private','content-type':'application/json; charset=utf-8','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const browser=req=>['origin','cookie','referer','sec-fetch-site','sec-fetch-mode','sec-fetch-dest','sec-fetch-user'].some(k=>req.headers.has(k));
const jsonContent=req=>/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers.get('content-type')??'');
async function body(r,max=4096){
 need(r.body);const reader=r.body.getReader(),parts=[];let n=0;
 try{for(;;){const x=await reader.read();if(x.done)break;n+=x.value.byteLength;if(n>max){await reader.cancel();throw Error('proof-size');}parts.push(x.value);}return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,n)));}
 finally{reader.releaseLock();}
}
const qf=['challenge','issuedAt','signerDeploymentId'],rf=['challenge','requestDigest','expiresAt','network','transactionsEnabled','parentProjectId','parentDeploymentId','parentCommitSha','parentRef','parentEnvironment','signerProjectId','signerDeploymentId','parentFlags','source'];
const canon=(x,f)=>f.map(k=>x[k]);
const current=(t,now)=>int(t)&&t<=now+1000&&now-t<=15000;
const makeProbe=(key,signerDeploymentId,now)=>{const b={challenge:randomBytes(32).toString('hex'),issuedAt:now(),signerDeploymentId};return{body:b,mac:mac(key,'probe-request',canon(b,qf))};};
function validProbe(q,key,signerDeploymentId,now){need(exact(q,['body','mac'])&&exact(q.body,qf)&&hash(q.body.challenge)&&current(q.body.issuedAt,now())&&q.body.signerDeploymentId===signerDeploymentId&&eq(q.mac,mac(key,'probe-request',canon(q.body,qf))));}
function validResponse(r,q,key,now){
 const y=r?.body;need(exact(r,['body','mac'])&&exact(y,rf)&&y.challenge===q.body.challenge&&y.requestDigest===digest(JSON.stringify(canon(q.body,qf)))&&int(y.expiresAt)&&y.expiresAt>now()&&y.expiresAt-now()<=5000&&y.network==='preprod'&&y.transactionsEnabled===false&&y.parentProjectId===PARENT_PROJECT&&dpl(y.parentDeploymentId)&&sha(y.parentCommitSha)&&y.parentRef==='staging-pay-wallet-v3'&&y.parentEnvironment==='preview'&&y.signerProjectId===SIGNER_PROJECT&&y.signerDeploymentId===q.body.signerDeploymentId&&exact(y.parentFlags,noMoneyFlags)&&Object.values(y.parentFlags).every(x=>x==='0')&&y.source===SOURCE&&eq(r.mac,mac(key,'probe-response',canon(y,rf))));return y;
}
function allowedKey(env,name){const k=env[name];return hash(k)&&!Object.entries(env).some(([n,v])=>n!==name&&/^(?:DYAD_|BLOB_)/.test(n)&&v===k)?k:null;}
function parentMode(env,pin){
 if(!pin||pin.enabled!==true||pin.source!==SOURCE||pin.ownerSlug!=='uni-ser-vity'||!/^team_[A-Za-z0-9]{12,80}$/.test(pin.ownerId??'')||! /^[a-z0-9][a-z0-9_-]{0,79}$/.test(pin.signerProjectSlug??'')||!dpl(pin.signerDeploymentId)||env.VERCEL_PROJECT_ID!==PARENT_PROJECT||env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='staging-pay-wallet-v3'||!dpl(env.VERCEL_DEPLOYMENT_ID)||!sha(env.VERCEL_GIT_COMMIT_SHA)||env.DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED!=='1'||!paused(env))return null;
 const key=allowedKey(env,'DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET');return key?{key,pin}:null;
}
function canonicalB64(v){const b=Buffer.from(v,'base64url');need(b.toString('base64url')===v);return b;}
async function checkJwt(raw,pin,fetcher,now,phase=()=>{}){
 try{
  phase('jwt-format');need(token(raw));const parts=raw.split('.'),[a,b,c]=parts.map(canonicalB64),h=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(a)),x=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));
  phase('jwt-header');need(exact(h,['typ','alg','kid'])&&h.typ==='JWT'&&h.alg==='RS256'&&typeof h.kid==='string'&&/^[A-Za-z0-9_.-]{1,128}$/.test(h.kid));
  const iss='https://oidc.vercel.com/'+pin.ownerSlug,time=()=>{
   // Vercel custom-audience exchange refreshes iat while preserving original
   // claims/expiration. Original nbf may therefore precede exchange iat.
   // Bound both original and exchanged lifetime to documented 2 hours;
   // require a fresh exchange, no expiry grace, and keep 5s future skew.
   const n=Math.floor(now()/1000);
   phase('jwt-iat-invalid');need(int(x.iat));
   phase('jwt-nbf-invalid');need(int(x.nbf));
   phase('jwt-exp-invalid');need(int(x.exp));
   phase('jwt-time-future');need(x.iat<=n+5&&x.nbf<=n+5);
   phase('jwt-iat-stale');need(n-x.iat<=60);
   phase('jwt-time-expired');need(x.exp>n);
   phase('jwt-time-order');need(x.exp>x.iat&&x.exp>x.nbf&&x.nbf<=x.iat+5);
   phase('jwt-time-lifetime');need(x.exp-x.iat<=7200&&x.exp-x.nbf<=7200);
   return true;
  };
  need(time());
  phase('jwt-issuer-audience');need(x.iss===iss&&x.aud===AUDIENCE);
  phase('jwt-subject');need(x.sub==='owner:'+pin.ownerSlug+':project:'+pin.signerProjectSlug+':environment:production');
  phase('jwt-owner');need(x.owner===pin.ownerSlug&&x.owner_id===pin.ownerId);
  phase('jwt-project');need(x.project===pin.signerProjectSlug&&x.project_id===SIGNER_PROJECT);
  phase('jwt-deployment');need(x.deployment_id===pin.signerDeploymentId);
  phase('jwt-environment');need(x.environment==='production'&&!Object.hasOwn(x,'user_id')&&!Object.hasOwn(x,'custom_environment_id'));
  phase('jwks-transport');const r=await fetcher(iss+'/.well-known/jwks',{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(5000)});phase('jwks-http');need(r.ok);phase('jwks-content-type');need(jsonContent(r));phase('jwks-response');const keys=await body(r,65536);need(Array.isArray(keys.keys)&&keys.keys.length<=16);
  phase('jwks-key');const match=keys.keys.filter(k=>k?.kid===h.kid);need(match.length===1);const j=match[0];need(j.kty==='RSA'&&(!j.use||j.use==='sig')&&(!j.alg||j.alg==='RS256')&&!Object.hasOwn(j,'d'));const k=createPublicKey({key:j,format:'jwk'});need(k.asymmetricKeyType==='rsa'&&k.asymmetricKeyDetails.modulusLength>=2048&&k.asymmetricKeyDetails.modulusLength<=4096);
  need(time());phase('jwt-signature');return verify('RSA-SHA256',Buffer.from(parts[0]+'.'+parts[1]),k,c);
 }catch{return false;}
}
// Temporary private diagnostics: finite categories, never values, raw
// token, request headers, HMAC material, payload, error stack or identity.
// The application's externally visible denial remains identical.
const parentFailureCodes=Object.freeze(['request-scope','trusted-header-format','jwt-format','jwt-header','jwt-iat-invalid','jwt-nbf-invalid','jwt-exp-invalid','jwt-time-future','jwt-iat-stale','jwt-time-expired','jwt-time-order','jwt-time-lifetime','jwt-issuer-audience','jwt-subject','jwt-owner','jwt-project','jwt-deployment','jwt-environment','jwks-transport','jwks-http','jwks-content-type','jwks-response','jwks-key','jwt-signature','probe-body','probe-hmac-freshness','post-mode']);
export function createBootstrapParent({env,pin,fetcher=fetch,now=Date.now,diagnostic=()=>{}}={}){
 const mode=parentMode(env,pin);if(!mode)return null;
 return async req=>{
  let phase='request-scope',logEligible=false;
  const setPhase=x=>{if(parentFailureCodes.includes(x))phase=x;};
  try{
   const url=new URL(req.url);
   logEligible=url.origin===PARENT&&url.pathname===PATH&&!url.search&&req.method==='POST'&&jsonContent(req);
   need(logEligible&&!browser(req)&&!req.headers.has('authorization')&&!req.headers.has('x-dyad-native-intent-oidc'));
   // Vercel consumes this reserved admission header at its protected edge.
   // The signer still sends it to Vercel; this exact no-money app handler
   // must independently authenticate the custom JWT + HMAC regardless of
   // whether the platform forwards the default token. A present malformed
   // raw header remains a denial; absence never grants app authorization.
   phase='trusted-header-format';const rawTrusted=req.headers.get('x-vercel-trusted-oidc-idp-token');
   if(rawTrusted!==null)need(token(rawTrusted));
   need(await checkJwt(req.headers.get('x-dyad-bootstrap-probe-oidc'),pin,fetcher,now,setPhase));
   phase='probe-body';const q=await body(req,2048);
   phase='probe-hmac-freshness';validProbe(q,mode.key,pin.signerDeploymentId,now);
   phase='post-mode';need(parentMode(env,pin));
   const r={challenge:q.body.challenge,requestDigest:digest(JSON.stringify(canon(q.body,qf))),expiresAt:now()+5000,network:'preprod',transactionsEnabled:false,parentProjectId:PARENT_PROJECT,parentDeploymentId:env.VERCEL_DEPLOYMENT_ID,parentCommitSha:env.VERCEL_GIT_COMMIT_SHA,parentRef:env.VERCEL_GIT_COMMIT_REF,parentEnvironment:env.VERCEL_ENV,signerProjectId:SIGNER_PROJECT,signerDeploymentId:pin.signerDeploymentId,parentFlags:flags(env),source:SOURCE};
   return reply({body:r,mac:mac(mode.key,'probe-response',canon(r,rf))});
  }catch{
   if(logEligible&&parentFailureCodes.includes(phase))try{diagnostic(phase);}catch{}
   return reply({code:'proof-denied'},403);
  }
 };
}
// Live-entry opts into a once-per-fixed-reason private runtime log. Bounded
// to the small immutable alphabet for this module instance.
const parentLogged=new Set();
export function recordBootstrapParentFailure(code){
 if(parentFailureCodes.includes(code)&&!parentLogged.has(code)){parentLogged.add(code);console.warn('native-proof-parent:'+code);}
}
export function makeBootstrapTrigger({challenge,issuedAt,key}){need(hash(challenge)&&int(issuedAt)&&hash(key));return mac(key,'trigger',[challenge,issuedAt]);}
export function createBootstrapSigner({env,pin,fetcher=fetch,getTrustedSourceToken,getAudienceToken,now=Date.now}={}){
 if(!pin||pin.enabled!==true||pin.source!==SOURCE||pin.parent!==PARENT||env.VERCEL_PROJECT_ID!==SIGNER_PROJECT||env.VERCEL_ENV!=='production'||!dpl(env.VERCEL_DEPLOYMENT_ID)||! /^[a-z0-9][a-z0-9.-]{1,180}\.vercel\.app$/.test(env.VERCEL_URL??'')||env.DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED!=='1'||!paused(env)||typeof getTrustedSourceToken!=='function'||typeof getAudienceToken!=='function')return null;
 const key=allowedKey(env,'DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET'),trigger=allowedKey(env,'DYAD_NATIVE_BOOTSTRAP_TRIGGER_SECRET');if(!key||!trigger||key===trigger)return null;
 const seen=new Set();
 return async req=>{
  try{
   const url=new URL(req.url);need(url.origin==='https://'+env.VERCEL_URL&&url.pathname==='/api/probe/run'&&!url.search&&req.method==='POST'&&!browser(req)&&jsonContent(req));
   const input=await body(req,512);need(exact(input,['challenge','issuedAt'])&&hash(input.challenge)&&current(input.issuedAt,now())&&eq(req.headers.get('x-dyad-bootstrap-trigger-mac'),makeBootstrapTrigger({...input,key:trigger}))&&!seen.has(input.challenge)&&seen.size<32);
   seen.add(input.challenge);
   const q=makeProbe(key,env.VERCEL_DEPLOYMENT_ID,now),[trusted,jwt]=await Promise.all([getTrustedSourceToken(),getAudienceToken(AUDIENCE)]);need(token(trusted)&&token(jwt)&&paused(env));
   const r=await fetcher(AUDIENCE,{method:'POST',headers:{'content-type':'application/json','x-vercel-trusted-oidc-idp-token':trusted,'x-dyad-bootstrap-probe-oidc':jwt},body:JSON.stringify(q),cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});need(r.ok&&jsonContent(r));
   const y=validResponse(await body(r,4096),q,key,now);need(paused(env));
   return reply({ok:true,challenge:input.challenge,source:SOURCE,network:y.network,transactionsEnabled:false,parentDeploymentId:y.parentDeploymentId,parentCommitSha:y.parentCommitSha,parentProjectId:y.parentProjectId,parentRef:y.parentRef,parentEnvironment:y.parentEnvironment,signerDeploymentId:y.signerDeploymentId,signerProjectId:y.signerProjectId,parentFlags:y.parentFlags,signerFlags:flags(env),signerReadOnlyMessageSigning:env.DYAD_NATIVE_SIGNING_ENABLED==='1'});
  }catch{return reply({code:'proof-denied'},403);}
 };
}
