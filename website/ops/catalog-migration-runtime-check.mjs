import assert from 'node:assert/strict';
import production from '../runtime/production.mjs';
import {migrationStatusPath,migrationSourceStatusPath} from './catalog-migration-status.mjs';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';

// These deliberately invalid requests cannot access OIDC or Blob. Check the
// actual production request rewrite/early capability route after app build.
const realFetch=globalThis.fetch;
const fixtureEnv={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'review/member-fee-freeze-root-schedule-20261226',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:'a'.repeat(40),VERCEL_DEPLOYMENT_ID:'dpl_fixture',DYAD_AUTOPAY_RELEASE_MODE:'freeze',
 DYAD_AUTOPAY_CATALOG_NAMESPACE:undefined,DYAD_AUTOPAY_ENABLED:'0',DYAD_AUTOPAY_ENROLLMENT:'0',DYAD_AUTOPAY_TEST_PERIOD:'0',DYAD_CATALOG_MIGRATION_ARMED:'0'};
const prior=Object.fromEntries(Object.keys(fixtureEnv).map(k=>[k,process.env[k]]));
const set=values=>{for(const [k,v] of Object.entries(values)){if(v===undefined)delete process.env[k];else process.env[k]=v;}};
set(fixtureEnv);
const probe=()=>new Request(canonicalPreprod+'/api/dyad?__dyad_path='+encodeURIComponent('/api/v2/evergreen/challenge'),{method:'POST',headers:{origin:canonicalPreprod,'content-type':'application/json','content-length':'2','x-dyad-freeze-probe':'1'},body:'{}'});
globalThis.fetch=async()=>{throw Error('unexpected external call');};
try{
 for(const [url,method] of [
  [canonicalPreprod+migrationStatusPath,'GET'],
  [canonicalPreprod+migrationSourceStatusPath,'GET'],
  [canonicalPreprod+'/api/dyad?__dyad_path='+encodeURIComponent(migrationSourceStatusPath),'GET'],
  [canonicalPreprod+'/api/dyad?__dyad_path='+encodeURIComponent(migrationStatusPath),'GET'],
  [canonicalPreprod+migrationStatusPath+'?ns=arbitrary','GET'],
  [canonicalPreprod+migrationStatusPath,'POST'],
  ['https://wrong.example'+migrationStatusPath,'GET'],
 ]){
  const r=await production.fetch(new Request(url,{method}));
  assert.equal(r.status,404);assert.equal(await r.text(),'');assert.match(r.headers.get('cache-control'),/no-store/);
 }
 const allowed=await production.fetch(probe());
 assert.equal(allowed.status,503);assert.deepEqual(await allowed.json(),{code:'maintenance'});assert.equal(allowed.headers.get('x-dyad-freeze-deployment'),'dpl_fixture');
 for(const patch of [{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)},{DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:undefined},{DYAD_AUTOPAY_RELEASE_MODE:'monthly'},{DYAD_AUTOPAY_ENROLLMENT:'1'}]){
   set({...fixtureEnv,...patch});const denied=await production.fetch(probe());
   assert.equal(denied.status,503);assert.equal(denied.headers.get('x-dyad-freeze-deployment'),null);assert.deepEqual(await denied.json(),{code:'directory-unavailable'});
 }
}finally{globalThis.fetch=realFetch;set(prior);}
console.log('Actual production runtime migration-status generic 404 and exact temporary ref/SHA freeze challenge/denials passed without provider access.');
