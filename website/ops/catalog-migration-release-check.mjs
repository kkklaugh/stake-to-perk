import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {migrationFreezeResponse} from '../core/scripts/migration-freeze-response.mjs';
import {temporaryEvergreenScope} from '../core/scripts/migration-freeze-scope.mjs';
import {runPrivateMigration} from './catalog-migration-run.mjs';
import {confirmCanonicalFreeze} from './catalog-migration-once.mjs';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';
import {POST} from '../api/catalog-migrate-private.mjs';

const env={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'review/member-fee-freeze-esm-schedule-20261226',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:'a'.repeat(40),DYAD_AUTOPAY_RELEASE_MODE:'freeze',VERCEL_DEPLOYMENT_ID:'dpl_fixture',
 DYAD_CATALOG_MIGRATION_ARMED:'1',DYAD_CATALOG_MIGRATION_TARGET_NAMESPACE:'1'.repeat(32),DYAD_CATALOG_MIGRATION_FROZEN_SINCE_MS:'1000',
 DYAD_CATALOG_MIGRATION_NOT_BEFORE_MS:'301000',DYAD_CATALOG_MIGRATION_UNTIL_MS:'400000',DYAD_CATALOG_STORE_ID:'store_fixture1234'};
function probe({path='/api/v2/evergreen/challenge',method='POST',body='{}',headers={}}={}){
 return new Request(canonicalPreprod+path,{method,headers:{origin:canonicalPreprod,'content-type':'application/json','content-length':'2','x-dyad-freeze-probe':'1',...headers},...(method==='POST'?{body}:{})});
}
assert.equal((await migrationFreezeResponse(probe(),env)).headers.get('x-dyad-freeze-deployment'),'dpl_fixture');
for(const req of [probe({body:'[]'}),probe({path:'/api/v2/evergreen/prove'}),probe({headers:{'content-length':'3'}}),probe({headers:{'x-dyad-freeze-probe':''}}),probe({path:'/api/v2/evergreen/challenge?dpl=old'}),probe({method:'GET'}),probe({headers:{origin:'https://evil.example'}})]){
 const r=await migrationFreezeResponse(req,env);assert.equal(r.status,503);assert.equal(r.headers.get('x-dyad-freeze-deployment'),null);
}
for(const patch of [{VERCEL_ENV:'preview'},{DYAD_AUTOPAY_RELEASE_MODE:'monthly'},{VERCEL_GIT_COMMIT_REF:'other'},{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)},{DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:undefined},{DYAD_AUTOPAY_ENROLLMENT:'1'},{DYAD_AUTOPAY_TEST_PERIOD:'1'},{DYAD_AUTOPAY_CATALOG_NAMESPACE:'b'.repeat(32)}]){
 assert.equal((await migrationFreezeResponse(probe(),{...env,...patch})).headers.get('x-dyad-freeze-deployment'),null);
}
assert.equal(temporaryEvergreenScope(env,canonicalPreprod).readOnly,true);
assert.equal(temporaryEvergreenScope({...env,VERCEL_ENV:'preview'},'https://preview-fixture.vercel.app').allowed,false);
assert.equal(temporaryEvergreenScope({...env,DYAD_CATALOG_MIGRATION_ARMED:'0'},canonicalPreprod).allowed,true);
assert.equal(temporaryEvergreenScope({...env,VERCEL_GIT_COMMIT_REF:'main'},canonicalPreprod).allowed,false);
assert.equal(temporaryEvergreenScope({...env,DYAD_AUTOPAY_RELEASE_MODE:'monthly'},canonicalPreprod).allowed,false);
assert.equal(temporaryEvergreenScope(env,'https://bad.example').allowed,false);
assert.equal(await confirmCanonicalFreeze('dpl_fixture',async(url,init)=>{
 assert.equal(url,canonicalPreprod+'/api/v2/evergreen/challenge');assert.equal(init.headers['x-dyad-freeze-probe'],'1');assert.equal(init.redirect,'error');
 return migrationFreezeResponse(probe({headers:init.headers}),env);
}),true);
let oidc=0,db=0,logs=0;
const options={metadata:{name:'dyad-catalog-migrate-once'},env,getOidc:async()=>{oidc++;return 'fixture-only';},sdk:{get:async()=>{db++;throw Error('raw provider secret');}},confirmFrozen:async()=>true,now:()=>302000,report:()=>logs++};
for(const patch of [{DYAD_CATALOG_MIGRATION_ARMED:'0'},{VERCEL_ENV:'preview'},{DYAD_CATALOG_MIGRATION_FROZEN_SINCE_MS:'20000'},{DYAD_AUTOPAY_ENABLED:'1'}]){
 assert.equal(await runPrivateMigration({...options,env:{...env,...patch}}),'not-armed');
}
assert.equal(await runPrivateMigration({...options,now:()=>400000}),'not-armed');
await assert.rejects(runPrivateMigration({...options,metadata:{name:'wrong'}}),/migration-schedule/);
assert.deepEqual([oidc,db,logs],[0,0,0]);
await assert.rejects(runPrivateMigration(options),{message:'migration-failed-closed'});
assert.deepEqual([oidc,db,logs],[1,1,0]);
const verify=JSON.parse(await readFile(new URL('../vercel.json',import.meta.url),'utf8'));
assert.deepEqual(verify.functions['api/catalog-migrate-private.mjs'].experimentalTriggers,[{type:'schedule/v1beta'}]);
assert.deepEqual(verify.schedules['dyad-catalog-migrate-once'],{schedule:'*/15 * * * *',function:'api/catalog-migrate-private'});
assert.equal(verify.routes[0].status,404);assert.match(verify.routes[0].src,/^\/api\/catalog-migrate-private/);
const direct=await POST(new Request(canonicalPreprod+'/api/catalog-migrate-private',{method:'POST',body:'{}'}));
assert.equal(direct.status,400);
console.log('Private schedule wrapper, invalid-body attestation, exact production freeze/drain/window, HTTP denial, no raw errors and inactive no-op passed.');
