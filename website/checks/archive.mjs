import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
for (const key of Object.keys(process.env)) if (/^(DYAD_|VERCEL_|BLOB_)/.test(key)) delete process.env[key];
process.env.VERCEL_URL='archive.invalid';
process.env.VERCEL_ENV='preview';
let calls=0;
globalThis.fetch=()=>{calls++;throw Error('No external IO during archive checks')};
const api=(await import('../api/dyad.mjs')).default;
const get=path=>api.fetch(new Request('https://'+process.env.VERCEL_URL+'/api/dyad?__dyad_path='+path));
const expected={
 '/google/google-wallet.mjs':'ad07aa6b9be2adf02154b253354552d951ec324e2b6ab3a9437306fcde010a45',
 '/google/utxos-browser.mjs':'8a54e985fc03748acd1e796517fec39b29c91a84ee54312fb50c3dcbe3304fd8',
 '/member-gate':'d16d4f51da57f04512946f38fdaf96c6805c709972a17b00ceadb09162df474b',
 '/member-gate.css':'103b739ea6527b3511156cf36e191523c3829ca57a0c1c1cadf5ab64b2757c87',
 '/member-gate.mjs':'761fd859a2ed002fa1daf142b7681f79515e8d0d95d2997ecdb438a617176504',
 '/access-demo':'b6487d865ba2fd8c0b11b162cd2bd576fc8d3991a6734369fd53906236aefac7'
};
const config=JSON.parse(readFileSync('vercel.json'));
for(const file of ['../vercel.json','vercel.json']){
 const settings=JSON.parse(readFileSync(file));
 assert.equal(settings.git.deploymentEnabled['archive/public-site-20261217'],false);
 assert.equal(settings.git.deploymentEnabled['review/v2-evergreen-preprod'],false);
 const merchant=settings.routes.find(r=>r.src&&new RegExp('^'+r.src+'$').test('/v2/merchant/create'));
 assert.equal(merchant.dest,'/v2.html');
}
assert.match(readFileSync('public/google/google-wallet.mjs','utf8'),/wallet\.cardano\.signData\(c\.bech32,payload\)/);
for(const [path,hash] of Object.entries(expected)){
 const dest=config.routes.find(r=>r.src&&new RegExp('^'+r.src+'$').test(path)&&!r.dest.startsWith('/api/'))?.dest??path;
 const bytes=path==='/'?Buffer.from(await (await get('/')).arrayBuffer()):readFileSync('public'+dest);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),hash,path);
}
for(const p of ['member-gate/prefill','member-gate/readiness','google-wallet/config','stake-exchange','v2/evergreen'])
 assert.equal((await get('/api/'+p)).status,503,p);
assert.equal((await api.fetch(new Request('https://archive.invalid/api/dyad?__dyad_path=/api/v2/directory/update',{
 method:'POST',headers:{origin:'https://archive.invalid'},body:'{}'
}))).status,405);
for (const action of ['quote','assemble','confirm','status','positions','access-check']) {
 const response=await api.fetch(new Request('https://archive.invalid/api/dyad?__dyad_path=/api/v2/evergreen/pay-'+action,{
  method:'POST',headers:{origin:'https://archive.invalid','content-type':'application/json'},body:'{}'
 }));
 assert.equal(response.status,503,action);
 assert.equal((await response.json()).code,'directory-unavailable',action);
}
process.env.DYAD_GOOGLE_PROJECT_ID='offline-production-id';
assert.equal((await get('/api/google-wallet/config')).status,503);
process.env.DYAD_GOOGLE_PREVIEW_PROJECT_ID='offline-test-id';
assert.equal((await (await get('/api/google-wallet/config')).json()).network,'preprod');
process.env.VERCEL_ENV='production';
process.env.VERCEL_URL='stake-to-perk-preprod.vercel.app';
assert.equal((await (await get('/api/google-wallet/config')).json()).projectId,'offline-production-id');
const home=await get('/');
assert.equal(home.status,200);
const homeText=await home.text();
assert.match(homeText,/href="\/v2">V2 Preprod/);
assert.match(homeText,/<a class="brand" href="#top">Dyad<\/a>/);
assert.equal((await get('/api/v2/directory')).status,503);
for (const path of ['/v2.html','/v2-merchant.html','/merchant.html','/demo-google.html']) {
 const bytes=readFileSync('public'+path,'utf8');
 assert.match(bytes,/href="\/surface.css"/);
}
assert.match(readFileSync('public/demo-google.html','utf8'),/id="networkBadge"/);
assert.equal(readFileSync('public/v2.html','utf8'),readFileSync('public/v2-merchant.html','utf8'));
for(const path of ['public-profile','merchant-revenue','access-check'])assert.equal((await api.fetch(new Request('https://stake-to-perk-preprod.vercel.app/api/dyad?__dyad_path=/api/v2/evergreen/'+path,{method:'POST',headers:{origin:'https://stake-to-perk-preprod.vercel.app','content-type':'application/json'},body:'{}'}))).status,503);
assert.equal(calls,0);
console.log('Existing route hashes and shared styles checked. Unconfigured services unavailable. No network calls.');
