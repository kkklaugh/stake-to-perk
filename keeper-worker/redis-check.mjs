import assert from 'node:assert/strict';
import {redisJournal} from './redis.mjs';
const map=new Map(),commands=[];
let ambiguous=false;
const mock=async (url,options)=>{
 assert.equal(url,'https://example.upstash.io');assert.equal(options.redirect,'error');
 const args=JSON.parse(options.body);commands.push(args[0]);
 if(args[0]==='GET')return Response.json({result:map.get(args[1])??null});
 assert.equal(args[0],'EVAL');
 const [,,n,k,expected,next]=args;
 if(n===2){const [,,,,healthKey,expectedVersion,payload]=args;const old=map.get(k);const previous=map.get(healthKey);if(!old||JSON.parse(old).version!==expectedVersion||previous&&(JSON.parse(previous).observedAt>=JSON.parse(payload).observedAt||JSON.parse(previous).fence>JSON.parse(payload).fence))return Response.json({result:0});map.set(healthKey,payload);return Response.json({result:1});}
 assert.equal(n,1);
 const prev=map.get(k);if((prev?JSON.parse(prev).version:'')!==expected)return Response.json({result:0});
 map.set(k,next);
 if(ambiguous)throw Error('redis-commit-then-timeout');
 return Response.json({result:1});
};
const options={url:'https://example.upstash.io',token:'z'.repeat(32),keyHex:'ab'.repeat(32),path:'dyad-private-keeper/public/'+'ab'.repeat(16)+'/journal-v1.json',fetcher:mock};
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
console.log('encrypted Redis journal mock: CAS conflict, authenticated envelope, ambiguous write retained, tamper rejection PASS');

map.delete(options.path);assert.equal(await journal.write(null,{ok:true}),true);const current=await journal.read();
assert.equal(await journal.publishHealth(current.version,{observedAt:200,fence:3}),true);
assert.equal(await journal.publishHealth(current.version,{observedAt:100,fence:3}),false);
assert.equal(await journal.publishHealth(current.version,{observedAt:300,fence:2}),false);
assert.equal(await journal.publishHealth('aa'.repeat(18),{observedAt:400,fence:4}),false);
map.delete(options.path);assert.equal(await journal.publishHealth(current.version,{observedAt:500,fence:4}),false);
console.log('fenced direct Redis health publish rejects stale version, timestamp, fence and missing journal');
