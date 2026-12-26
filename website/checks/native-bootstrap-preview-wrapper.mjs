import assert from 'node:assert/strict';
import {generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {SOURCE,PARENT,PATH,AUDIENCE,PARENT_PROJECT,SIGNER_PROJECT,createBootstrapSigner,makeBootstrapTrigger} from '../core/scripts/native-bootstrap-probe.mjs';
import {nativeManualOwnerPin,nativeManualPath} from '../core/scripts/native-manual-owner-wire.mjs';
import {reviewedBootstrapParentPin as pin} from '../core/scripts/native-bootstrap-probe-pins.mjs';
const key=randomBytes(32).toString('hex'),trigger=randomBytes(32).toString('hex'),challenge=()=>randomBytes(32).toString('hex');
const fixed=new URL(PARENT),generated='fixture-immutable.vercel.app',signerOrigin='https://dyad-native-wallet-preprod.vercel.app';
// Vercel injects real branch credentials and OIDC into the build process.
// This fixture must NEVER read/use them. A configured parent correctly
// rejects an unauthenticated service request with 403; our deliberately
// unconfigured synthetic parent must instead fail at configuration (503).
// Scrub only this child process before importing the generated live wrapper.
for(const name of Object.keys(process.env))if(/^(?:DYAD_|BLOB_|VERCEL_)/.test(name))delete process.env[name];
for(const name of ['DYAD_NATIVE_MANUAL_OWNER_TRANSPORT_SECRET','DYAD_NATIVE_MANUAL_OWNER_DIGEST','DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT','DYAD_PAY_WALLET_V3_PREVIEW_SECRET','DYAD_EVERGREEN_PREVIEW_STORE_ID','DYAD_AUTOPAY_CATALOG_NAMESPACE','BLOB_READ_WRITE_TOKEN','VERCEL_OIDC_TOKEN'])assert.equal(process.env[name],undefined);
Object.assign(process.env,{VERCEL_PROJECT_ID:PARENT_PROJECT,VERCEL_ENV:'preview',VERCEL_URL:generated,VERCEL_BRANCH_URL:fixed.host,VERCEL_DEPLOYMENT_ID:'dpl_syntheticParent123',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED:'1',DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET:key,DYAD_PAY_WALLET_V3_WRITES:'0',DYAD_PAY_WALLET_V3_CHARGES:'0',DYAD_AUTOPAY_ENROLLMENT:'0'});
const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'fixture',use:'sig',alg:'RS256'};
let jwks=0;
globalThis.fetch=async(url,opt)=>{
 assert.equal(url,'https://oidc.vercel.com/uni-ser-vity/.well-known/jwks');assert.equal(opt.redirect,'error');jwks++;return Response.json({keys:[jwk]});
};
// This is the actual Vercel Preview wrapper and its assembled live-entry
// bundle, not a stand-in for the gate. All network is mocked above.
const {default:wrapper}=await import('../api/dyad.mjs');
const jwt=changes=>{const t=Math.floor(Date.now()/1000),claims={iss:'https://oidc.vercel.com/'+pin.ownerSlug,aud:AUDIENCE,sub:'owner:'+pin.ownerSlug+':project:'+pin.signerProjectSlug+':environment:production',owner:pin.ownerSlug,owner_id:pin.ownerId,project:pin.signerProjectSlug,project_id:SIGNER_PROJECT,deployment_id:pin.signerDeploymentId,environment:'production',iat:t,nbf:t,exp:t+3600,...changes};const h=Buffer.from(JSON.stringify({typ:'JWT',alg:'RS256',kid:'fixture'})).toString('base64url'),b=Buffer.from(JSON.stringify(claims)).toString('base64url'),m=h+'.'+b;return m+'.'+sign('RSA-SHA256',Buffer.from(m),privateKey).toString('base64url');};
const rewritten=(origin,path)=>new URL('/api/dyad?__dyad_path='+path,origin);
let changes={},wrapperCalls=0,edgeConsumesDefault=false,tamperHmac=false,stripCustom=false,malformedRaw=false;
const signer=createBootstrapSigner({env:{VERCEL_PROJECT_ID:SIGNER_PROJECT,VERCEL_ENV:'production',VERCEL_DEPLOYMENT_ID:pin.signerDeploymentId,VERCEL_URL:'fixture-signer.vercel.app',DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED:'1',DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET:key,DYAD_NATIVE_BOOTSTRAP_TRIGGER_SECRET:trigger},pin:{enabled:true,source:SOURCE,parent:PARENT},getTrustedSourceToken:async()=>'fixture.trusted.sig',getAudienceToken:async aud=>{assert.equal(aud,AUDIENCE);return jwt(changes)},fetcher:async(url,opt)=>{assert.equal(url,AUDIENCE);assert.equal(opt.redirect,'error');assert(!opt.headers.origin);assert.equal(opt.headers['x-vercel-trusted-oidc-idp-token'],'fixture.trusted.sig');wrapperCalls++;const headers=new Headers(opt.headers);if(edgeConsumesDefault)headers.delete('x-vercel-trusted-oidc-idp-token');if(stripCustom)headers.delete('x-dyad-bootstrap-probe-oidc');if(malformedRaw)headers.set('x-vercel-trusted-oidc-idp-token','malformed');const envelope=JSON.parse(opt.body);if(tamperHmac)envelope.mac='0'.repeat(64);return wrapper.fetch(new Request(rewritten(PARENT,PATH),{method:opt.method,headers,body:JSON.stringify(envelope)}));}});
const run=async()=>{const x={challenge:challenge(),issuedAt:Date.now()};return signer(new Request('https://fixture-signer.vercel.app/api/probe/run',{method:'POST',headers:{'content-type':'application/json','x-dyad-bootstrap-trigger-mac':makeBootstrapTrigger({...x,key:trigger})},body:JSON.stringify(x)}));};
const deny=async(origin,path,method='POST',headers={},query='')=>wrapper.fetch(new Request(rewritten(origin,path)+query,{method,headers,...(method==='POST'?{body:'{}'}:{})}));
const deniedOrigin=async r=>{assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'Untrusted origin'});};
if(nativeManualOwnerPin){
 // Once the independent personal-test pin exists, no legacy probe or
 // writer may pass even if every private manual credential is absent.
 for(const [origin,path] of [[PARENT,PATH],['https://'+generated,PATH],[PARENT,'/api/v3/pay-wallet/open-quote'],[PARENT,'/api/v3/pay-wallet/assemble'],[PARENT,'/api/v2/autopay/charge-quote'],[PARENT,'/api/v2/evergreen/quote'],[PARENT,'/api/google-wallet/test']]){
  const r=await deny(origin,path);assert.equal(r.status,503);assert.equal((await r.json()).code,'native-manual-isolation-paused');
 }
 const unauth=await deny(PARENT,nativeManualPath,'POST',{origin:PARENT,'content-type':'application/json'});assert.equal(unauth.status,403);
 const noPrivateConfig=await deny(PARENT,nativeManualPath,'POST',{'content-type':'application/json'});assert.equal(noPrivateConfig.status,503);assert.equal((await noPrivateConfig.json()).code,'directory-unavailable');
 assert.equal(jwks,0);console.log('Actual bundled Preview manual pin freezes legacy probe/all ordinary writers, missing private config fails closed, browser denied PASS');
}else{
await deniedOrigin(await deny('https://'+generated,PATH));
await deniedOrigin(await deny('https://not-the-site.vercel.app',PATH));
await deniedOrigin(await deny('http://'+fixed.host,PATH));
await deniedOrigin(await deny(PARENT,PATH,'GET'));
for(const header of ['origin','cookie','referer','sec-fetch-site','sec-fetch-mode','sec-fetch-dest','sec-fetch-user','sec-fetch-extra'])await deniedOrigin(await deny(PARENT,PATH,'POST',{[header]:PARENT}));
await deniedOrigin(await deny(PARENT,PATH,'POST',{},'&unexpected=1'));
for(const other of ['/api/v2/evergreen/native-transport-probe-extra','/api/v2/evergreen/native-transport-probe/','/api/v2/evergreen/quote','/api/v2/directory/update','/api/v2/merchant/register','/api/google-wallet/test'])await deniedOrigin(await deny(PARENT,other));
await deniedOrigin(await deny(PARENT,'/api/v2/evergreen/quote','POST',{origin:'https://alien.invalid'}));
await deniedOrigin(await deny(PARENT,'/api/partner/v1/challenge','POST',{origin:PARENT}));
assert.equal(jwks,0);
// Exact originless probe reaches separate app verifier; missing credentials
// denied by its exact code (not Preview origin denial).
const unauth=await deny(PARENT,PATH,'POST',{'content-type':'application/json'});
assert.equal(unauth.status,403);assert.deepEqual(await unauth.json(),{code:'proof-denied'});
assert.equal(jwks,0);
const good=await run();assert.equal(good.status,200);const body=await good.json();assert.equal(body.signerDeploymentId,pin.signerDeploymentId);assert.equal(body.transactionsEnabled,false);assert.equal(body.parentRef,'staging-pay-wallet-v3');assert.equal(wrapperCalls,1);assert.equal(jwks,1);
// Simulate Vercel having successfully consumed the reserved admission token.
// Full custom signed deployment proof + HMAC is sufficient at the app gate.
edgeConsumesDefault=true;const originalNbf=Math.floor(Date.now()/1000)-1800;changes={nbf:originalNbf,exp:originalNbf+7200};const stripped=await run();assert.equal(stripped.status,200);assert.equal((await stripped.json()).transactionsEnabled,false);assert.equal(wrapperCalls,2);assert.equal(jwks,2);changes={};
stripCustom=true;assert.equal((await run()).status,403);assert.equal(jwks,2);stripCustom=false;
changes={deployment_id:'dpl_syntheticWrongPeer123'};const wrong=await run();assert.equal(wrong.status,403);assert.equal(jwks,2);changes={};
tamperHmac=true;assert.equal((await run()).status,403);assert.equal(jwks,3);tamperHmac=false;
malformedRaw=true;assert.equal((await run()).status,403);assert.equal(jwks,3);malformedRaw=false;
process.env.DYAD_PAY_WALLET_V3_WRITES='1';const off=await run();assert.equal(off.status,403);assert.equal(jwks,3);
console.log('Actual bundled Preview router: exact originless probe admitted only to independent JWT+HMAC+zero-money check; wrong host/path/method/browser headers, normal POST CSRF and prior partner rule preserved PASS');

}
