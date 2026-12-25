import assert from 'node:assert/strict';
import {redisJournal,keeperRedisConnection,verifyKeeperRedis} from './redis.mjs';
const map=new Map(),commands=[];
let ambiguous=false;
const mock=async (url,options)=>{
 assert.equal(url,'https://example.upstash.io');assert.equal(options.redirect,'error');
 const args=JSON.parse(options.body);commands.push(args[0]);
 if(args[0]==='GET')return Response.json({result:map.get(args[1])??null});
 assert.equal(args[0],'EVAL');
 const [,,n,k,expected,next]=args;
 if(n===2){const [,,,,healthKey,expectedVersion,payload]=args;const old=map.get(k);const previous=map.get(healthKey);if(!old||JSON.parse(old).version!==expectedVersion||previous&&(JSON.parse(previous).observedAt>JSON.parse(payload).observedAt||JSON.parse(previous).fence>JSON.parse(payload).fence))return Response.json({result:0});map.set(healthKey,payload);return Response.json({result:1});}
 assert.equal(n,1);
 const prev=map.get(k);if((prev?JSON.parse(prev).version:'')!==expected)return Response.json({result:0});
 map.set(k,next);
 if(ambiguous)throw Error('redis-commit-then-timeout');
 return Response.json({result:1});
};
const options={url:'https://example.upstash.io',token:'z'.repeat(32),keyHex:'ab'.repeat(32),path:'dyad-private-keeper/member-fee-v1/public/'+'ab'.repeat(16)+'/journal-v1.json',fetcher:mock};
const journal=redisJournal(options);
assert.deepEqual(await journal.read(),{state:null,version:null});
assert.equal(await journal.write(null,{pending:'private signed CBOR content'}),true);
assert.equal(await journal.write(null,{pending:'overwrite'}),false);
const v=await journal.read();assert.equal(v.state.pending,'private signed CBOR content');assert.ok(!map.get(options.path).includes('private signed CBOR content'));
ambiguous=true;await assert.rejects(()=>journal.write(v.version,{pending:'new CBOR'}),/redis-commit-then-timeout/);ambiguous=false;
assert.equal((await journal.read()).state.pending,'new CBOR');
const env=JSON.parse(map.get(options.path));env.ciphertext='AAAA';map.set(options.path,JSON.stringify(env));
await assert.rejects(()=>journal.read());
assert.throws(()=>redisJournal({...options,url:'https://evil.test'}));
assert.throws(()=>redisJournal({...options,path:'dyad-private-keeper/public/'+'ab'.repeat(16)+'/journal-v1.json'}),/keeper-redis-config/);
console.log('encrypted Redis journal mock: CAS conflict, authenticated envelope, ambiguous write retained, tamper rejection PASS');

map.delete(options.path);assert.equal(await journal.write(null,{ok:true}),true);const current=await journal.read();
assert.equal(await journal.publishHealth(current.version,{observedAt:200,fence:3}),true);
assert.equal(await journal.publishHealth(current.version,{observedAt:100,fence:3}),false);
assert.equal(await journal.publishHealth(current.version,{observedAt:300,fence:2}),false);
assert.equal(await journal.publishHealth('aa'.repeat(18),{observedAt:400,fence:4}),false);
map.delete(options.path);assert.equal(await journal.publishHealth(current.version,{observedAt:500,fence:4}),false);
console.log('fenced direct Redis health publish rejects stale version, timestamp, fence and missing journal');

const integration={VERCEL_ENV:'production',DYAD_KEEPER_NETWORK:'preprod',DYAD_KEEPER_POLICY_GENERATION:'member-fee-v1',DYAD_KEEPER_STORE_ADAPTER:'redis',KV_REST_API_URL:'https://example.upstash.io',KV_REST_API_TOKEN:'q'.repeat(32),KV_REST_API_READ_ONLY_TOKEN:'r'.repeat(32)};
assert.deepEqual(keeperRedisConnection(integration),{url:integration.KV_REST_API_URL,token:integration.KV_REST_API_TOKEN});
for(const patch of [{VERCEL_ENV:'preview'},{VERCEL_ENV:'development'},{DYAD_KEEPER_NETWORK:'mainnet'},{DYAD_KEEPER_POLICY_GENERATION:'legacy'},{DYAD_KEEPER_STORE_ADAPTER:'blob'},{KV_REST_API_TOKEN:integration.KV_REST_API_READ_ONLY_TOKEN},{DYAD_KEEPER_REDIS_REST_TOKEN:'mismatch'},{DYAD_KEEPER_REDIS_REST_URL:'https://different.upstash.io'}])assert.throws(()=>keeperRedisConnection({...integration,...patch}),/keeper-redis/);
console.log('dedicated Vercel integration fallback accepts production Preprod only; read-only/conflict blocked');

const probeEnv={...integration,DYAD_KEEPER_SUBMIT:'0',DYAD_KEEPER_INITIALIZE_JOURNAL:'1',DYAD_KEEPER_VERIFY_STORE:'1'};
const probeMap=new Map(),probeCommands=[];let denyWrites=true;
const probeFetch=async(url,opt)=>{const args=JSON.parse(opt.body),ro=opt.headers.Authorization==='Bearer '+probeEnv.KV_REST_API_READ_ONLY_TOKEN;probeCommands.push(args[0]);assert.equal(url,'https://example.upstash.io');assert.equal(opt.redirect,'error');assert.ok(args.slice(1).some(x=>typeof x==='string'&&x.includes('/probe-')));if(args[0]==='SET'){if(ro&&denyWrites)return Response.json({error:'NOPERM read-only token'}, {status:403});probeMap.set(args[1],args[2]);return Response.json({result:'OK'});}if(args[0]==='GET'){assert.ok(ro);return Response.json({result:probeMap.get(args[1])??null});}if(args[0]==='EXISTS'){assert.ok(ro);return Response.json({result:probeMap.has(args[1])?1:0});}if(args[0]==='EVAL'){assert.equal(ro,false);const [,,,key,expected,next]=args;const old=probeMap.get(key);if(JSON.parse(old).version!==expected)return Response.json({result:0});probeMap.set(key,next);return Response.json({result:1});}if(args[0]==='TTL')return Response.json({result:58});if(args[0]==='DEL'){assert.equal(ro,false);args.slice(1).forEach(key=>probeMap.delete(key));return Response.json({result:2});}throw Error('unexpected-command');};
assert.equal(await verifyKeeperRedis({env:probeEnv,path:options.path,fetcher:probeFetch}),true);assert.equal(probeMap.size,0);assert.ok(probeCommands.includes('TTL'));
denyWrites=false;await assert.rejects(()=>verifyKeeperRedis({env:probeEnv,path:options.path,fetcher:probeFetch}),/readonly-not-verified/);assert.equal(probeMap.size,0);
const n=probeCommands.length;await assert.rejects(()=>verifyKeeperRedis({env:{...probeEnv,DYAD_KEEPER_SUBMIT:'1'},path:options.path,fetcher:probeFetch}),/probe-scope/);assert.equal(probeCommands.length,n);
console.log('paused bootstrap disposable Redis probe: stale CAS conflict, exact CAS success, TTL, read-only writes denied and scratch cleanup; submit mode blocked');
