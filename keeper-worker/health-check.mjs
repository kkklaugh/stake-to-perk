import assert from 'node:assert/strict';
import {keeperHealth,keeperBootstrapStatus,keeperRecoveryStatus,healthOrigin,healthPath} from './health.mjs';
import {normalPolicy} from './durable.mjs';
const now=10_000_000;
const env={VERCEL_ENV:'production',DYAD_KEEPER_NETWORK:'preprod',DYAD_KEEPER_POLICY_GENERATION:'member-fee-v1',DYAD_KEEPER_MODE:'public',DYAD_KEEPER_ORIGIN:'https://stake-to-perk-preprod.vercel.app',DYAD_KEEPER_STORE_ADAPTER:'redis',DYAD_KEEPER_SUBMIT:'1',DYAD_KEEPER_SUBMIT_UNTIL_MS:String(now+100000),DYAD_KEEPER_RECOVERY_VERIFIED:'1',DYAD_KEEPER_REDIS_DURABILITY_VERIFIED:'1',DYAD_KEEPER_CATALOG_NAMESPACE:'11'.repeat(16),DYAD_KEEPER_JOURNAL_NAMESPACE:'22'.repeat(16),DYAD_KEEPER_HEALTH_TOKEN:'33'.repeat(32),DYAD_KEEPER_TOKEN:'44'.repeat(32),DYAD_KEEPER_JOURNAL_AES_KEY:'55'.repeat(32),KV_REST_API_URL:'https://example.upstash.io',KV_REST_API_TOKEN:'full'.repeat(12),KV_REST_API_READ_ONLY_TOKEN:'readonly'.repeat(8)};
const record={version:1,network:'preprod',namespace:env.DYAD_KEEPER_CATALOG_NAMESPACE,journalNamespace:env.DYAD_KEEPER_JOURNAL_NAMESPACE,policy:normalPolicy,periodMs:2_592_000_000,keeperPayment:'aa'.repeat(28),funded:true,healthy:true,feeBudgetReady:true,submitEnabled:true,submitUntil:now+100000,observedAt:now-1000,fence:1};
let health=record,exists=1,fail=false,commands=[];
const fetcher=async(url,opt)=>{assert.equal(url,'https://example.upstash.io');assert.equal(opt.headers.Authorization,'Bearer '+env.KV_REST_API_READ_ONLY_TOKEN);assert.equal(opt.redirect,'error');const args=JSON.parse(opt.body);commands.push(args);if(fail)throw Error('provider secret not returned');if(args[0]==='GET'){assert.equal(args[1],'dyad:keeper:public:member-fee-v1:health:v1');return Response.json({result:JSON.stringify(health)});}assert.deepEqual(args,['EXISTS',`dyad-private-keeper/member-fee-v1/public/${env.DYAD_KEEPER_JOURNAL_NAMESPACE}/journal-v1.json`]);return Response.json({result:exists});};
const req=(url=healthOrigin+healthPath,token=env.DYAD_KEEPER_HEALTH_TOKEN,method='GET')=>new Request(url,{method,headers:{'x-dyad-keeper-health-token':token}});
const run=(request=req(),patch={})=>keeperHealth(request,{env:{...env,...patch},now:()=>now,fetcher});
for(const [request,patch] of [[req(undefined,'wrong'),{}],[req(undefined,'00'.repeat(32)),{}],[req('https://evil.example/api/health'),{}],[req(healthOrigin+healthPath+'?x=1'),{}],[req(undefined,undefined,'POST'),{}],[req(),{VERCEL_ENV:'preview'}],[req(),{VERCEL_ENV:'development'}],[req(),{DYAD_KEEPER_MODE:'staging-normal'}],[req(),{DYAD_KEEPER_TOKEN:env.DYAD_KEEPER_HEALTH_TOKEN}],[req(),{DYAD_KEEPER_REDIS_REST_TOKEN:env.DYAD_KEEPER_HEALTH_TOKEN}]]){const r=await run(request,patch);assert.equal(r.status,404);assert.equal(commands.length,0);assert.deepEqual(await r.json(),{error:'not-found'});}
let r=await run();assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);assert.deepEqual(await r.json(),{health:record});assert.equal(commands.length,2);
const afterGood=commands.length;for(const patch of [{DYAD_KEEPER_SUBMIT:'0'},{DYAD_KEEPER_INITIALIZE_JOURNAL:'1'},{DYAD_KEEPER_REDIS_DURABILITY_VERIFIED:'0'},{DYAD_KEEPER_RECOVERY_VERIFIED:'0'},{DYAD_KEEPER_RECOVERY_PROBE:'1'},{DYAD_KEEPER_SUBMIT_UNTIL_MS:String(now-1)}]){assert.deepEqual(await (await run(req(),patch)).json(),{health:null});assert.equal(commands.length,afterGood);}
exists=0;r=await run();assert.deepEqual(await r.json(),{health:null});exists=1;
health={...record,privateJournal:'unexpected hidden content'};assert.deepEqual(await (await run()).json(),{health:null});
health={...record,observedAt:now-2_800_000};assert.deepEqual(await (await run()).json(),{health:null});
health={...record,policy:'427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c'};assert.deepEqual(await (await run()).json(),{health:null});
health={...record,namespace:'99'.repeat(16)};assert.deepEqual(await (await run()).json(),{health:null});
health=record;fail=true;r=await run();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'unavailable'});fail=false;
r=await run(req(),{KV_REST_API_READ_ONLY_TOKEN:env.KV_REST_API_TOKEN});assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'unavailable'});
console.log('read-only keeper health endpoint: exact auth/scope, no-store, only GET health + EXISTS journal, no secret exposure, missing/stale/malformed/outage fail closed');

const bootstrapEnv={...env,DYAD_KEEPER_SUBMIT:'0',DYAD_KEEPER_INITIALIZE_JOURNAL:'1',DYAD_KEEPER_VERIFY_STORE:'1'};
const bootstrapReq=(token=env.DYAD_KEEPER_HEALTH_TOKEN,method='GET',url=healthOrigin+'/api/bootstrap-status')=>new Request(url,{method,headers:{'x-dyad-keeper-health-token':token}});
const bootstrap=(request=bootstrapReq(),patch={})=>keeperBootstrapStatus(request,{env:{...bootstrapEnv,...patch},fetcher});
const n=commands.length;for(const [request,patch] of [[bootstrapReq('wrong'),{}],[bootstrapReq(undefined,'POST'),{}],[bootstrapReq(undefined,'GET',healthOrigin+'/api/health'),{}],[bootstrapReq(),{VERCEL_ENV:'preview'}],[bootstrapReq(),{DYAD_KEEPER_SUBMIT:'1'}],[bootstrapReq(),{DYAD_KEEPER_INITIALIZE_JOURNAL:'0'}],[bootstrapReq(),{DYAD_KEEPER_VERIFY_STORE:'0'}]]){const r=await bootstrap(request,patch);assert.equal(r.status,404);assert.deepEqual(await r.json(),{error:'not-found'});assert.equal(commands.length,n);}
exists=0;let status=await bootstrap();assert.equal(status.status,200);assert.match(status.headers.get('cache-control'),/no-store/);assert.deepEqual(await status.json(),{journalInitialized:false,storeVerified:false});
exists=1;status=await bootstrap();assert.deepEqual(await status.json(),{journalInitialized:true,storeVerified:true});assert.equal(commands.length,n+2);assert.ok(commands.slice(n).every(c=>c[0]==='EXISTS'));
fail=true;status=await bootstrap();assert.equal(status.status,503);assert.deepEqual(await status.json(),{error:'unavailable'});fail=false;
console.log('authenticated paused-only bootstrap status: boolean EXISTS only, no journal contents, no positive health, unauthorized/submit mode and outage fail closed');

const probeEnv={...env,DYAD_KEEPER_SUBMIT:'0',DYAD_KEEPER_RECOVERY_PROBE:'1'};
const probeReq=token=>new Request(healthOrigin+'/api/recovery-status',{headers:{'x-dyad-keeper-health-token':token}});
let reads=0;const readProbe=async()=>{reads++;return true;};
assert.equal((await keeperRecoveryStatus(probeReq('wrong'),{env:probeEnv,readProbe})).status,404);assert.equal(reads,0);
assert.equal((await keeperRecoveryStatus(probeReq(env.DYAD_KEEPER_HEALTH_TOKEN),{env:{...probeEnv,DYAD_KEEPER_SUBMIT:'1'},readProbe})).status,404);assert.equal(reads,0);
assert.deepEqual(await (await keeperRecoveryStatus(probeReq(env.DYAD_KEEPER_HEALTH_TOKEN),{env:probeEnv,readProbe})).json(),{recoveryVerified:true});assert.equal(reads,1);
console.log('paused-only recovery status authenticates before provider access; returns boolean only');
