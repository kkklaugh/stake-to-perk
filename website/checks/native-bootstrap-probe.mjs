import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {SOURCE,PARENT,PATH,AUDIENCE,PARENT_PROJECT,SIGNER_PROJECT,createBootstrapParent,createBootstrapSigner,makeBootstrapTrigger} from '../core/scripts/native-bootstrap-probe.mjs';
import {reviewedBootstrapParentPin,reviewedBootstrapSignerPin} from '../core/scripts/native-bootstrap-probe-pins.mjs';

const rand=()=>randomBytes(32).toString('hex'),key=rand(),trigger=rand(),now=Date.now();
const signerDeploymentId='dpl_syntheticSigner123',parentDeploymentId='dpl_syntheticParent123',signerHost='dyad-native-fixture.vercel.app';
const parentPin={enabled:true,source:SOURCE,ownerSlug:'uni-ser-vity',ownerId:'team_synthetic12345678',signerProjectSlug:'dyad-native-wallet-preprod',signerDeploymentId},signerPin={enabled:true,source:SOURCE,parent:PARENT};
const parentEnv={VERCEL_PROJECT_ID:PARENT_PROJECT,VERCEL_ENV:'preview',VERCEL_DEPLOYMENT_ID:parentDeploymentId,VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED:'1',DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET:key,DYAD_PAY_WALLET_V3_WRITES:'0',DYAD_PAY_WALLET_V3_CHARGES:'0',DYAD_AUTOPAY_ENROLLMENT:'0'};
const signerEnv={VERCEL_PROJECT_ID:SIGNER_PROJECT,VERCEL_ENV:'production',VERCEL_DEPLOYMENT_ID:signerDeploymentId,VERCEL_URL:signerHost,DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED:'1',DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET:key,DYAD_NATIVE_BOOTSTRAP_TRIGGER_SECRET:trigger,DYAD_NATIVE_SIGNING_ENABLED:'1'};
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048}),jwk={...publicKey.export({format:'jwk'}),kid:'fixture',use:'sig',alg:'RS256'};
const jwt=changes=>{const t=Math.floor(now/1000),claims={iss:'https://oidc.vercel.com/'+parentPin.ownerSlug,aud:AUDIENCE,sub:'owner:'+parentPin.ownerSlug+':project:'+parentPin.signerProjectSlug+':environment:production',owner:parentPin.ownerSlug,owner_id:parentPin.ownerId,project:parentPin.signerProjectSlug,project_id:SIGNER_PROJECT,deployment_id:signerDeploymentId,environment:'production',iat:t,nbf:t,exp:t+3600,...changes};const h=Buffer.from(JSON.stringify({typ:'JWT',alg:'RS256',kid:'fixture'})).toString('base64url'),b=Buffer.from(JSON.stringify(claims)).toString('base64url'),m=h+'.'+b;return m+'.'+sign('RSA-SHA256',Buffer.from(m),privateKey).toString('base64url');};
assert.equal(reviewedBootstrapSignerPin,null);
assert.deepEqual(reviewedBootstrapParentPin,{enabled:true,source:SOURCE,ownerSlug:'uni-ser-vity',ownerId:'team_6rs1KeTK7oIfAiubUPSel9pp',signerProjectSlug:'dyad-native-wallet-preprod',signerDeploymentId:'dpl_7kDuson3rdCUNye31wfpMDR2Lset'});
assert.equal(createBootstrapParent({env:{},pin:reviewedBootstrapParentPin}),null);
let mode='ok',calls=0,jwks=0;
const parent=createBootstrapParent({env:parentEnv,pin:parentPin,now:()=>now,fetcher:async(url,opts)=>{jwks++;assert.equal(url,'https://oidc.vercel.com/uni-ser-vity/.well-known/jwks');assert.equal(opts.redirect,'error');return Response.json({keys:[jwk]});}});
assert.equal(createBootstrapParent({env:parentEnv,pin:null}),null);
for(const bad of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{DYAD_PAY_WALLET_V3_WRITES:'1'},{DYAD_NATIVE_PARENT_INTENT_ENABLED:'1'},{DYAD_NATIVE_INTENT_HMAC_SECRET:key}])assert.equal(createBootstrapParent({env:{...parentEnv,...bad},pin:parentPin}),null);
const signer=createBootstrapSigner({env:signerEnv,pin:signerPin,now:()=>now,getTrustedSourceToken:async()=>'fixture.trusted.sig',getAudienceToken:async aud=>{assert.equal(aud,AUDIENCE);if(mode==='exchange-denied')throw Error('fixture denied');return jwt(mode==='bad-audience'?{aud:PARENT}:{})},fetcher:async(url,opt)=>{calls++;assert.equal(url,AUDIENCE);assert.equal(opt.credentials,'omit');assert(!opt.headers.cookie);const res=await parent(new Request(url,{method:opt.method,headers:opt.headers,body:opt.body}));if(mode==='tamper'){const m=await res.json();m.body.transactionsEnabled=true;return Response.json(m);}return res;}});
assert.equal(createBootstrapSigner({env:signerEnv,pin:null}),null);
const request=(x,{source='https://'+signerHost,path='/api/probe/run',extra={},mac=makeBootstrapTrigger({...x,key:trigger})}={})=>new Request(source+path,{method:'POST',headers:{'content-type':'application/json','x-dyad-bootstrap-trigger-mac':mac,...extra},body:JSON.stringify(x)});
const first={challenge:rand(),issuedAt:now};assert.equal((await signer(request(first,{path:'/wallet'}))).status,403);assert.equal((await signer(request(first,{source:'https://dyad-native-wallet-preprod.vercel.app'}))).status,403);assert.equal((await signer(request(first,{extra:{origin:PARENT}}))).status,403);assert.equal((await signer(request(first,{mac:rand()}))).status,403);
assert.equal(calls,0);const result=await signer(request(first));assert.equal(result.status,200);const r=await result.json();assert.equal(r.parentDeploymentId,parentDeploymentId);assert.equal(r.signerDeploymentId,signerDeploymentId);assert.equal(r.transactionsEnabled,false);assert.equal(r.signerReadOnlyMessageSigning,true);assert.equal(r.challenge,first.challenge);assert(!JSON.stringify(r).includes(key)&&!JSON.stringify(r).includes(trigger)&&!Object.hasOwn(r,'jwt'));assert.equal(calls,1);assert.equal(jwks,1);
assert.equal((await signer(request(first))).status,403);assert.equal(calls,1);
mode='exchange-denied';assert.equal((await signer(request({challenge:rand(),issuedAt:now}))).status,403);assert.equal(calls,1);
mode='bad-audience';assert.equal((await signer(request({challenge:rand(),issuedAt:now}))).status,403);assert.equal(calls,2);assert.equal(jwks,1);
mode='tamper';assert.equal((await signer(request({challenge:rand(),issuedAt:now}))).status,403);assert.equal(calls,3);

// Exercise the exact actual reviewed non-secret peer pin with a wholly
// synthetic signer JWT/JWKS. Never obtain or use real Vercel credentials.
const actualPin=reviewedBootstrapParentPin;
const actualParent=createBootstrapParent({env:parentEnv,pin:actualPin,now:()=>now,fetcher:async()=>Response.json({keys:[jwk]})});
let actualTokenId=actualPin.signerDeploymentId;
const actualSigner=createBootstrapSigner({env:{...signerEnv,VERCEL_DEPLOYMENT_ID:actualPin.signerDeploymentId},pin:signerPin,now:()=>now,getTrustedSourceToken:async()=>'fixture.trusted.sig',getAudienceToken:async()=>jwt({owner_id:actualPin.ownerId,deployment_id:actualTokenId}),fetcher:async(url,opt)=>actualParent(new Request(url,{method:opt.method,headers:opt.headers,body:opt.body}))});
const verifiedActual=await actualSigner(request({challenge:rand(),issuedAt:now}));assert.equal(verifiedActual.status,200);assert.equal((await verifiedActual.json()).signerDeploymentId,actualPin.signerDeploymentId);
actualTokenId='dpl_49BgL4WHEZsxJ8MRSdCQaqHcG5wd';assert.equal((await actualSigner(request({challenge:rand(),issuedAt:now}))).status,403);
console.log('Bootstrap proof-only integrated nofund: real synthetic RSA exact signer deployment/audience, independent HMAC trigger/probe/response, actual self metadata/zero flags, wrong role/host/route/secret/replay/claim/response denied, exchange failure no fallback, no wallet/DB/tx code PASS');
