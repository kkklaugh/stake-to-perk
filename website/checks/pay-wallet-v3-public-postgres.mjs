import assert from 'node:assert/strict';
import {publicV3PostgresStore} from '../keeper/pay-wallet-v3-public-postgres.mjs';
const namespace='ab'.repeat(16),journalKey='dyad-private-keeper/v3-public-v1/public/'+namespace+'/journal-v1.json';let row=null,health=null,healthVersion=null,now=1000000,archives=0;
const query=async(sql,p)=>{
 const rows=[];assert.ok(sql.includes('dyad_v3_private.'));assert.ok(sql.includes('$1'));assert.ok(!sql.includes(journalKey));assert.equal(p[0],sql.startsWith('select h.payload')?'dyad:keeper:public:v3-public-v1:health:v1':journalKey);
 const owned=()=>row&&row.owner===p[1]&&row.fence===p[2]&&row.until>now;
 if(sql.startsWith('insert into dyad_v3_private.journal')){if(!row){row={version:p[1],fence:0,owner:null,until:0,encrypted:p[2]};rows.push({version:row.version});}}
 else if(sql.startsWith('update dyad_v3_private.journal set owner=$2')){if(row&&(!row.owner||row.until<=now)){row.owner=p[1];row.fence++;row.until=now+180000;rows.push({fence:row.fence,until:row.until});}}
 else if(sql.startsWith('select journal_key')){if(row)rows.push({journal_key:journalKey});}
 else if(sql.startsWith('select version,fence,encrypted')){if(owned())rows.push({...row});}
 else if(sql.startsWith('update dyad_v3_private.journal set version')){if(owned()&&row.version===p[3]&&row.until>now+30000){row.version=p[4];row.encrypted=p[5];rows.push({...row});}}
 else if(sql.startsWith('with held as')){assert.ok(sql.includes('for update'));if(owned()&&row.version===p[3]&&(!health||health.fence<=p[2]&&health.observedAt<=p[5])){health=JSON.parse(p[6]);healthVersion=row.version;rows.push({fence:row.fence});}}
 else if(sql.startsWith('update dyad_v3_private.journal set owner=null')){if(owned()&&row.version===p[3]){row.owner=null;row.until=0;rows.push({fence:row.fence});}}
 else if(sql.startsWith('select h.payload')){assert.ok(sql.includes('j.version=h.journal_version'));if(row&&health?.fence===row.fence&&healthVersion===row.version)rows.push({payload:health,version:row.version});}
 else throw Error('unexpected sql');
 return {rows};
};
const opts={query,journalKey,keyHex:'cd'.repeat(32),archive:async()=>{archives++;return true;}},a=publicV3PostgresStore(opts),b=publicV3PostgresStore(opts);
const o1='11111111-1111-1111-1111-111111111111',o2='22222222-2222-2222-2222-222222222222',initial={pending:null};
await assert.rejects(()=>a.acquire(o1,180000));assert.equal(await a.initialize(initial),'initialized');assert.equal(await a.initialize(initial),'already-initialized');
const l=await a.acquire(o1,180000);assert.equal(await b.acquire(o2,180000),null);
const r=await a.read(l);assert.deepEqual(r.state,initial);
await assert.rejects(()=>a.cas(l,'bad',initial));
const s=await a.cas(l,r.version,{pending:'synthetic secret'});assert.ok(!row.encrypted.includes('synthetic secret'));
assert.equal(await a.publish(l,s.version,{fence:l.fence,journalVersion:s.version,observedAt:now,status:'ready'}),true);assert.equal((await b.health()).status,'ready');
assert.equal(await a.archive(l,s.version,s.state),true);assert.equal(archives,1);
const after=await a.cas(l,s.version,{pending:'another test'});assert.equal(await b.health(),null);assert.equal(await a.publish(l,after.version,{fence:l.fence,journalVersion:after.version,observedAt:now,status:'processing-known'}),true);assert.equal((await b.health()).status,'processing-known');
now+=181000;const l2=await b.acquire(o2,180000);assert.equal(await b.health(),null);await assert.rejects(()=>a.read(l));assert.equal(await a.release(l,s.version),false);
const r2=await b.read(l2);assert.deepEqual(r2.state,after.state);
const wrong=publicV3PostgresStore({...opts,keyHex:'ef'.repeat(32)});await assert.rejects(()=>wrong.read(l2));
assert.equal(await b.release(l2,r2.version),true);row=null;await assert.rejects(()=>b.acquire(o2,180000));
console.log('future public V3 encrypted Postgres CAS model: no initialization on missing key, exclusive fence, stale health invalidation, stale owner/lease/corrupt key denied (SQL mock; no DB live)');
