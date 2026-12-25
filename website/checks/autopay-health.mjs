import assert from 'node:assert/strict';
import {createAutopayHealth,createAutopayHealthBridge,canonicalKeeperHealthEndpoint} from '../core/scripts/autopay-health.mjs';
import {normalPeriodMs} from '../core/scripts/autopay-scope.mjs';
const now=Date.now(),namespace='a'.repeat(32),journalNamespace='b'.repeat(32),url='https://fixture.upstash.io',readToken='test-only-'+'x'.repeat(24);
const health={version:1,network:'preprod',periodMs:normalPeriodMs,policy:'b'.repeat(56),observedAt:now,
  submitUntil:now+86400000,funded:true,healthy:true,submitEnabled:true,feeBudgetReady:true,keeperPayment:'c'.repeat(56),
  namespace,journalNamespace,fence:1};
let stored=null,outage=false,journalExists=true,reads=0;
const fetcher=async(endpoint,init)=>{
  assert.equal(endpoint,url+'/');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
  assert.equal(init.headers.authorization,'Bearer '+readToken);
  if(outage)return Response.json({}, {status:503});
  const [command,...args]=JSON.parse(init.body),result=value=>Response.json({result:value});reads++;
  if(command==='EXISTS'){assert.equal(args[0],'dyad-private-keeper/member-fee-v1/public/'+journalNamespace+'/journal-v1.json');return result(journalExists?1:0);}
  assert.equal(command,'GET');assert.equal(args[0],'dyad:keeper:public:member-fee-v1:health:v1');return result(stored);
};
const config={url,readToken,namespace,journalNamespace,fetcher},store=createAutopayHealth(config);
assert.deepEqual(Object.keys(store),['read']);
assert.equal(await store.read(),null);
stored=JSON.stringify(health);assert.deepEqual(await store.read(),health);
journalExists=false;const oldReads=reads;assert.equal(await store.read(),null);assert.equal(reads,oldReads+1);
journalExists=true;
for(const bad of [{...health,namespace:'e'.repeat(32)},{...health,journalNamespace:'f'.repeat(32)}]){
  stored=JSON.stringify(bad);assert.equal(await store.read(),null);
}
for(const bad of [{...health,keeperPayment:'bad'},{...health,fence:0}]){
  stored=JSON.stringify(bad);await assert.rejects(()=>store.read());
}
for(const badUrl of ['http://fixture.upstash.io','https://fixture.upstash.io.evil.test','https://fixture.upstash.io/path','https://evil@fixture.upstash.io','https://fixture.upstash.io?bad=1','https://127.0.0.1'])assert.equal(createAutopayHealth({...config,url:badUrl}),null);
assert.equal(createAutopayHealth({...config,readToken:undefined}),null);
assert.equal(createAutopayHealth({...config,namespace:'wrong'}),null);
assert.equal(createAutopayHealth({...config,journalNamespace:'wrong'}),null);
outage=true;await assert.rejects(()=>store.read());
outage=false;stored='malformed';await assert.rejects(()=>store.read());
console.log('Keeper health Redis REST read-only: exact scoped keys, journal EXISTS, no journal reads/writes, scope/identity schema, outage and invalid config fail closed (fixture only).');


const bridgeToken='d'.repeat(64),endpoint=canonicalKeeperHealthEndpoint;
let bridgeResponse={health},bridgeStatus=200,bridgeType='application/json',bridgeCalls=0;
const fixtureBridge=async(target,init)=>{
  bridgeCalls++;
  assert.equal(target,'https://dyad-pay-keeper-preprod.vercel.app/api/health');
  assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
  assert.equal(init.headers['x-dyad-keeper-health-token'],bridgeToken);
  assert.equal(init.headers.authorization,undefined);
  assert.equal(init.body,undefined);
  return new Response(JSON.stringify(bridgeResponse),{status:bridgeStatus,headers:{'content-type':bridgeType}});
};
const bridgeConfig={endpoint,token:bridgeToken,namespace,journalNamespace,fetcher:fixtureBridge};
const bridge=createAutopayHealthBridge(bridgeConfig);
assert.deepEqual(Object.keys(bridge),['read']);
assert.deepEqual(await bridge.read(),health);
bridgeResponse={health:null};assert.equal(await bridge.read(),null);
bridgeResponse={health:{...health,namespace:'e'.repeat(32)}};assert.equal(await bridge.read(),null);
bridgeResponse={health:{...health,journalNamespace:'f'.repeat(32)}};assert.equal(await bridge.read(),null);
bridgeResponse={health:{...health,keeperPayment:'bad'}};await assert.rejects(()=>bridge.read());
bridgeResponse={health,unexpected:'must not be accepted'};await assert.rejects(()=>bridge.read());
bridgeResponse={health};bridgeStatus=404;await assert.rejects(()=>bridge.read());
bridgeStatus=503;await assert.rejects(()=>bridge.read());
bridgeStatus=200;bridgeType='text/html';await assert.rejects(()=>bridge.read());
bridgeType='application/json';
const noCalls=bridgeCalls;
for(const bad of ['http://dyad-pay-keeper-preprod.vercel.app/api/health','https://dyad-pay-keeper-preprod.vercel.app/api/health?x=1',
 'https://dyad-pay-keeper-preprod.vercel.app.evil.test/api/health','https://dyad-pay-keeper-preprod.vercel.app/api/health/',
 'https://someone@dyad-pay-keeper-preprod.vercel.app/api/health','https://dyad-pay-keeper-preprod.vercel.app/api/other']){
 assert.equal(createAutopayHealthBridge({...bridgeConfig,endpoint:bad}),null);
}
assert.equal(createAutopayHealthBridge({...bridgeConfig,token:'bad'}),null);
assert.equal(createAutopayHealthBridge({...bridgeConfig,namespace:'bad'}),null);
assert.equal(createAutopayHealthBridge({...bridgeConfig,journalNamespace:'bad'}),null);
assert.equal(bridgeCalls,noCalls);
const outageBridge=createAutopayHealthBridge({...bridgeConfig,fetcher:async()=>{throw Error('simulated provider outage');}});
await assert.rejects(()=>outageBridge.read());
console.log('Keeper health bridge: exact host/path, capability, no redirect/cache, null/namespace/auth/outage/malformed fail closed (fixture only).');
