import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {migrationConfig,migrateCatalogOnce,confirmCanonicalFreeze} from './catalog-migration-once.mjs';
import {migrationStatus,migrationStatusPath,migrationSourceStatusPath} from './catalog-migration-status.mjs';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';
const legacy='dyad-evergreen-preprod/catalog-v1.json',ns='a'.repeat(32),target='dyad-evergreen-autopay-production/'+ns+'/catalog-v1.json';
const env={DYAD_CATALOG_MIGRATION_ARMED:'1',VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'review/member-fee-freeze-root-schedule-20261226',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:'a'.repeat(40),DYAD_AUTOPAY_RELEASE_MODE:'freeze',
 DYAD_CATALOG_MIGRATION_TARGET_NAMESPACE:ns,DYAD_CATALOG_MIGRATION_FROZEN_SINCE_MS:'1000',DYAD_CATALOG_MIGRATION_NOT_BEFORE_MS:'301000',DYAD_CATALOG_MIGRATION_UNTIL_MS:'400000',
 DYAD_CATALOG_STORE_ID:'store_test123456',VERCEL_DEPLOYMENT_ID:'dpl_fixture'};
const config=migrationConfig(env,302000);
for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)},{DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA:undefined},{DYAD_AUTOPAY_ENROLLMENT:'1'},{DYAD_AUTOPAY_TEST_PERIOD:'1'},{DYAD_CATALOG_MIGRATION_FROZEN_SINCE_MS:'20000'},{DYAD_AUTOPAY_RELEASE_MODE:'maintenance'},{DYAD_AUTOPAY_ENABLED:'1'},{DYAD_CATALOG_MIGRATION_ARMED:undefined},{DYAD_CATALOG_MIGRATION_TARGET_NAMESPACE:'../bad'},{DYAD_GATE_PUBLIC_STORE_ID:'test123456'},{DYAD_AUTOPAY_CATALOG_NAMESPACE:ns},{BLOB_READ_WRITE_TOKEN:'dummy'}])assert.throws(()=>migrationConfig({...env,...patch},302000));
assert.throws(()=>migrationConfig(env,400000));
assert.doesNotThrow(()=>migrationConfig({...env,DYAD_CATALOG_MIGRATION_UNTIL_MS:'2101000'},302000));
assert.throws(()=>migrationConfig({...env,DYAD_CATALOG_MIGRATION_UNTIL_MS:'2101001'},302000));
const owner='00'+'1'.repeat(56)+'2'.repeat(56),shop='3'.repeat(32);
const state={version:'dyad-evergreen-v1',shops:[{id:shop,address:owner,public:false,name:'Fixture merchant',offers:[],payOffers:[{id:'sPlus',perks:'Fixture perk',lovelace:'2000000'}]}],consumed:[['A'.repeat(22),12345]],joins:[{key:'4'.repeat(64),txHash:'5'.repeat(64),until:500}],payments:[{key:'6'.repeat(64),txHash:'7'.repeat(64),shop,tier:'sPlus',lovelace:'2000000',ownerAddress:owner,expiresAtSlot:700}],paySessions:[{id:'B'.repeat(22),expires:500}],payRevenue:{coverage:'all-recorded',entries:[{shop,lovelace:'2000000',count:1}]},futureField:{mustPreserve:['x',true,12]}};
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),raw=Buffer.from(JSON.stringify(state,null,2));
function fixture(){const blobs=new Map([[legacy,raw]]);let writes=0,readCount=0;const ctx={blobs,sdk:null,writes:()=>writes,freeze:true,etagFault:false,mutateOld:false,mutateAfterPut:false,ambiguousPut:false,conflict:false};
 const sdk={get:async(path,options)=>{assert.equal(options.access,'private');assert.equal(options.useCache,false);assert.ok([legacy,target].includes(path));readCount++;if(ctx.mutateOld&&path===legacy&&readCount>2)blobs.set(path,Buffer.from(JSON.stringify({...state,futureField:0})));const bytes=blobs.get(path);if(!bytes)return null;return {statusCode:200,blob:{etag:'W/"'+(path===legacy?ctx.sourceETag??hash(bytes):hash(bytes))+'"',url:'https://test123456.private.blob.vercel-storage.com/'+path,pathname:path},stream:new Response(bytes).body};},head:async(url)=>{const path=new URL(url).pathname.slice(1);const bytes=blobs.get(path);return {etag:'"'+(ctx.etagFault?'different':path===legacy?ctx.sourceETag??hash(bytes):hash(bytes))+'"'};},put:async(path,bytes,options)=>{assert.equal(path,target);assert.equal(options.allowOverwrite,false);assert.equal(options.addRandomSuffix,false);assert.equal(options.access,'private');if(blobs.has(path)||ctx.conflict)throw Error('mock-precondition');writes++;blobs.set(path,Buffer.from(bytes));if(ctx.mutateAfterPut)blobs.set(legacy,Buffer.from(JSON.stringify({...state,futureField:99})));if(ctx.ambiguousPut)throw Error('mock-unknown-outcome');}};
 ctx.sdk=sdk;ctx.time=302000;ctx.gates=0;ctx.onGate=()=>{};ctx.run=()=>migrateCatalogOnce({sdk,config,oidcToken:'fixture-only',confirmFrozen:async()=>{ctx.onGate(++ctx.gates);return ctx.freeze;},now:()=>ctx.time});return ctx;}
const a=fixture(),report=await a.run();assert.equal(report.result,'copied');assert.equal(report.sourceSha256,hash(raw));assert.equal(a.writes(),1);assert.ok(a.blobs.get(legacy).equals(raw));
const {releaseMigration,...rest}=JSON.parse(a.blobs.get(target));assert.deepEqual(rest,state);assert.equal(releaseMigration.sourceSha256,hash(raw));assert.equal(releaseMigration.sourceETag,'"'+hash(raw)+'"');assert.equal((await a.run()).result,'existing-identical');assert.equal(a.writes(),1);
const notFrozen=fixture();notFrozen.freeze=false;await assert.rejects(notFrozen.run,/freeze-not-proved/);assert.equal(notFrozen.writes(),0);
const expired=fixture();expired.onGate=n=>{if(n===2)expired.time=config.until;};await assert.rejects(expired.run,/freeze-not-proved/);assert.equal(expired.writes(),0);
const short=fixture();short.onGate=n=>{if(n===2)short.time=config.until-5000;};await assert.rejects(short.run,/window-too-short/);assert.equal(short.writes(),0);
const changed=fixture();changed.mutateOld=true;await assert.rejects(changed.run,/source-changed|target-not-identical/);assert.equal(changed.writes(),0);
const late=fixture();late.mutateAfterPut=true;await assert.rejects(late.run,/source-changed/);assert.equal(late.writes(),1);assert.ok(late.blobs.has(target));
const ambiguous=fixture();ambiguous.ambiguousPut=true;await assert.rejects(ambiguous.run,/mock-unknown-outcome/);assert.equal(ambiguous.writes(),1);ambiguous.ambiguousPut=false;assert.equal((await ambiguous.run()).result,'existing-identical');assert.equal(ambiguous.writes(),1);
const malformed=fixture();malformed.blobs.set(legacy,Buffer.from('{broken'));await assert.rejects(malformed.run,/schema/);assert.equal(malformed.writes(),0);
const marked=fixture();marked.blobs.set(legacy,Buffer.from(JSON.stringify({...state,releaseMigration:{}})));await assert.rejects(marked.run,/source-unexpected/);assert.equal(marked.writes(),0);
const etag=fixture();etag.etagFault=true;await assert.rejects(etag.run,/etag-disagreement/);assert.equal(etag.writes(),0);
const mismatch=fixture();mismatch.blobs.set(target,Buffer.from('{"unrelated":true}'));await assert.rejects(mismatch.run,/target-not-identical/);assert.equal(mismatch.writes(),0);
const conflict=fixture();conflict.conflict=true;await assert.rejects(conflict.run,/mock-precondition/);assert.equal(conflict.writes(),0);
const missing=fixture();missing.blobs.delete(legacy);await assert.rejects(missing.run,/source-missing/);assert.equal(missing.writes(),0);
const fakeFreeze=async(deployment,code='maintenance')=>Response.json({code},{status:503,headers:{'x-dyad-freeze-deployment':deployment}});
assert.equal(await confirmCanonicalFreeze(config.deployment,()=>fakeFreeze(config.deployment)),true);
assert.equal(await confirmCanonicalFreeze(config.deployment,()=>fakeFreeze('dpl_old')),false);
assert.equal(await confirmCanonicalFreeze(config.deployment,()=>fakeFreeze(config.deployment,'directory-unavailable')),false);
console.log('Private catalog migration fixture: exact metadata preservation, strong ETag, source race, no overwrite, idempotence, schema and freeze proof passed. No provider access.');

const statusToken='c'.repeat(64),statusEnv={...env,DYAD_CATALOG_MIGRATION_STATUS_TOKEN:statusToken};
const statusReq=(url=canonicalPreprod+migrationStatusPath,token=statusToken,method='GET',headers={})=>new Request(url,{method,headers:{authorization:'Bearer '+token,...headers}});
const poll=fixture();let statusOidc=0;
const statusOptions={env:statusEnv,getOidc:async()=>{statusOidc++;return 'fixture-only';},sdk:poll.sdk,confirmFrozen:async()=>poll.freeze,now:()=>poll.time};
for(const [req,patch] of [[statusReq(undefined,'f'.repeat(64)),{}],[statusReq('https://evil.example'+migrationStatusPath),{}],
 [statusReq(canonicalPreprod+migrationStatusPath+'?ns=foo'),{}],[statusReq(undefined,statusToken,'POST'),{}],
 [statusReq(undefined,statusToken,'GET',{origin:canonicalPreprod}),{}],[statusReq(),{DYAD_CATALOG_SIGNING_SECRET:statusToken}],
 [statusReq(),{DYAD_CATALOG_MIGRATION_ARMED:'0'}],[statusReq(),{VERCEL_ENV:'preview'}],[statusReq(),{DYAD_AUTOPAY_RELEASE_MODE:'monthly'}]]){
  assert.equal((await migrationStatus(req,{...statusOptions,env:{...statusEnv,...patch}})).status,404);
}
assert.equal(statusOidc,0);assert.equal(poll.writes(),0);
let response=await migrationStatus(statusReq(),statusOptions);
assert.equal(response.status,503);assert.deepEqual(await response.json(),{verified:false,code:'target-missing'});assert.equal(poll.writes(),0);
response=await migrationStatus(statusReq(canonicalPreprod+migrationSourceStatusPath),statusOptions);assert.equal(response.status,200);assert.deepEqual(await response.json(),{verified:true,code:'source-ready'});assert.equal(poll.writes(),0);
await poll.run();assert.equal(poll.writes(),1);
response=await migrationStatus(statusReq(),statusOptions);
assert.equal(response.status,200);assert.deepEqual(await response.json(),{verified:true,code:'verified'});assert.equal(poll.writes(),1);
poll.sourceETag='same-content-different-version';
response=await migrationStatus(statusReq(),statusOptions);assert.equal(response.status,503);assert.deepEqual(await response.json(),{verified:false,code:'target-mismatch'});assert.equal(poll.writes(),1);
delete poll.sourceETag;poll.freeze=false;response=await migrationStatus(statusReq(),statusOptions);assert.equal(response.status,503);assert.deepEqual(await response.json(),{verified:false,code:'freeze-proof'});
poll.freeze=true;poll.time=config.until;assert.equal((await migrationStatus(statusReq(),statusOptions)).status,404);
poll.time=302000;poll.blobs.set(legacy,Buffer.from(JSON.stringify({...state,futureField:'changed'})));
response=await migrationStatus(statusReq(),statusOptions);assert.equal(response.status,503);assert.deepEqual(await response.json(),{verified:false,code:'target-mismatch'});
assert.equal(poll.writes(),1);
poll.blobs.set(legacy,raw);poll.blobs.delete(target);response=await migrationStatus(statusReq(),statusOptions);assert.equal(response.status,503);assert.equal(poll.writes(),1);
console.log('Read-only capability exact authorization, namespace freeze and original source ETag identity pass; absent/tampered/wrong-host/expired states never write.');

// The scheduler's private log is intentionally just a boolean, even if the
// internal copy evidence contains merchant counts, hashes and ETags.
const {runPrivateMigration}=await import('./catalog-migration-run.mjs');
const logged=fixture(),reports=[];
const runOpts={metadata:{name:'dyad-catalog-migrate-once'},env:statusEnv,getOidc:async()=> 'fixture-only',
  sdk:logged.sdk,confirmFrozen:async()=>true,now:()=>logged.time,report:msg=>reports.push(JSON.parse(msg))};
assert.equal(await runPrivateMigration(runOpts),'copied');
assert.equal(await runPrivateMigration(runOpts),'existing-identical');
assert.deepEqual(reports,[{verified:true},{verified:true}]);assert.equal(logged.writes(),1);
console.log('Automatic two-tick arm, exact 30-minute cap and minimal private boolean log passed.');

// Authenticated exact enums only: intentionally inject raw private-looking
// provider text and confirm it never escapes the response.
const diag=fixture();
const dOpts={...statusOptions,sdk:diag.sdk,confirmFrozen:async()=>diag.freeze,now:()=>diag.time};
let d=await migrationStatus(statusReq(),{...dOpts,env:{...statusEnv,DYAD_CATALOG_STORE_ID:'invalid'}});
assert.equal(d.status,503);assert.deepEqual(await d.json(),{verified:false,code:'configuration-invalid'});
d=await migrationStatus(statusReq(),{...dOpts,getOidc:async()=>{throw Error('secret provider token fixture');}});
assert.deepEqual(await d.json(),{verified:false,code:'identity-unavailable'});
d=await migrationStatus(statusReq(),{...dOpts,sdk:{...diag.sdk,get:async()=>{throw Error('private source provider payload fixture');}}});
assert.deepEqual(await d.json(),{verified:false,code:'source-read'});
diag.etagFault=true;d=await migrationStatus(statusReq(),dOpts);assert.deepEqual(await d.json(),{verified:false,code:'source-etag'});
diag.etagFault=false;diag.blobs.set(legacy,Buffer.from('{malformed'));d=await migrationStatus(statusReq(),dOpts);
assert.deepEqual(await d.json(),{verified:false,code:'source-schema'});
diag.blobs.delete(legacy);d=await migrationStatus(statusReq(),dOpts);assert.deepEqual(await d.json(),{verified:false,code:'source-missing'});
diag.blobs.set(legacy,raw);d=await migrationStatus(statusReq(canonicalPreprod+migrationSourceStatusPath),{...dOpts,sdk:{...diag.sdk,get:async(path,...a)=>{assert.equal(path,legacy);return diag.sdk.get(path,...a);}}});
assert.deepEqual(await d.json(),{verified:true,code:'source-ready'});assert.equal(diag.writes(),0);
let sourceReads=0;d=await migrationStatus(statusReq(canonicalPreprod+migrationSourceStatusPath),{...dOpts,sdk:{...diag.sdk,get:async(path,...a)=>{if(++sourceReads===2)diag.blobs.set(legacy,Buffer.from(JSON.stringify({...state,futureField:'changed-during-read'})));return diag.sdk.get(path,...a);}}});assert.deepEqual(await d.json(),{verified:false,code:'source-changed'});assert.equal(diag.writes(),0);
console.log('Diagnostic fixed safe enums, bounded authenticated source-only proof/no writes, identity/source/config/freeze/mismatch cases passed.');
