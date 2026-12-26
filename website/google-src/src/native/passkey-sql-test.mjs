// Local-only rollback fixture. Install @electric-sql/pglite in an isolated
// directory and pass its absolute ESM path; never point at an online DB.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {nativePasskeyStore} from './passkey-store.mjs';
import {PASSKEY_ORIGIN as origin,PASSKEY_RP_ID as rpId} from './passkey-protocol.mjs';
if(!process.argv[2])throw Error('local PGlite module path required');
const {PGlite}=await import(pathToFileURL(process.argv[2]).href);
const db=new PGlite();
const rand=()=>randomBytes(32).toString('base64url');
const hex=n=>randomBytes(n).toString('hex');
try{
 await db.exec('create role anon; create role authenticated; create role service_role;');
 await db.exec(await readFile(new URL('./schema.sql',import.meta.url),'utf8'));
 await db.exec(await readFile(new URL('./passkey-schema.sql',import.meta.url),'utf8'));
 const policy=await db.query("select relname,relrowsecurity,relforcerowsecurity from pg_class where oid in ('dyad_native.passkey_credentials'::regclass,'dyad_native.passkey_flows'::regclass) order by relname");
 assert.equal(policy.rows.length,2);assert(policy.rows.every(x=>x.relrowsecurity&&x.relforcerowsecurity));
 for(const name of ['anon','authenticated','service_role']){
  const acl=await db.query("select has_schema_privilege($1,'dyad_native','USAGE') as u,has_table_privilege($1,'dyad_native.passkey_credentials','SELECT') as c,has_table_privilege($1,'dyad_native.passkey_flows','INSERT') as f",[name]);
  assert.deepEqual(acl.rows[0],{u:false,c:false,f:false});
 }
 const priv=await db.query("select has_table_privilege('dyad_native_runtime','dyad_native.passkey_credentials','DELETE') as d,has_column_privilege('dyad_native_runtime','dyad_native.passkey_credentials','envelope','UPDATE') as e,has_column_privilege('dyad_native_runtime','dyad_native.passkey_credentials','counter','UPDATE') as c");
 assert.deepEqual(priv.rows[0],{d:false,e:false,c:true});
 const s={sessionId:rand(),subject:rand(),origin,expires:Date.now()+600000},other={...s,sessionId:rand(),subject:rand()};
 const now=Date.now();
 for(const who of [s,other])await db.query("insert into dyad_native.sessions(bearer_hash,session_id,subject,origin,expires) values($1,$2,$3,$4,$5)",[createHash('sha256').update(rand()).digest('hex'),who.sessionId,who.subject,origin,who.expires]);
 await db.exec('set role dyad_native_runtime;');
 const pool={query:(...a)=>db.query(...a),connect:async()=>({query:(...a)=>db.query(...a),release(){}})};
 const store=nativePasskeyStore(pool),f={...s,id:rand(),phase:'register-create',challenge:rand(),prfSalt:hex(32),expires:now+120000};
 assert(await store.createFlow(f,now));assert.equal(await store.consumeFlow(other,f.id,f.phase,now),null);
 const both=await Promise.all([store.consumeFlow(s,f.id,f.phase,now),store.consumeFlow(s,f.id,f.phase,now)]);assert.equal(both.filter(Boolean).length,1);
 const old={...f,id:rand(),expires:now-1};assert.equal(await store.createFlow(old,now),false);assert.equal(await store.consumeFlow(s,old.id,old.phase,now),null);
 const address='00'+hex(56);
 const item=(who,addr,id=rand())=>{const prfSalt=hex(32);return {id,address:addr,publicKey:rand(),counter:1,multiDevice:true,backupState:true,prfSalt,envelope:{version:2,subject:who.subject,address:addr,credentialId:id,rpId,prfSalt,hkdfSalt:hex(32),iv:hex(12),ciphertext:hex(48)}};};
 const x=item(s,address);assert(await store.enroll(s,x,now));
 assert.equal((await store.list(s.subject)).length,1);assert.equal((await store.list(other.subject)).length,0);
 const got=await store.getCredential(s.subject,x.id);assert.equal(got.counter,1);assert.deepEqual(got.envelope,x.envelope);
 assert.equal(await store.getCredential(other.subject,x.id),null);
 assert.equal(await store.enroll(s,item(s,'00'+hex(56)),now),false);
 assert.equal(await store.enroll(other,item(other,address),now),false); // unique owner address
 assert.equal(await store.enroll(other,item(other,'00'+hex(56),x.id),now),false); // credential conflict rolls back newly inserted binding
 assert.equal((await db.query('select count(*)::int n from dyad_native.bindings where subject=$1',[other.subject])).rows[0].n,0);
 const bad=item(other,'00'+hex(56));bad.envelope={...bad.envelope,plaintext:'must-not-store'};
 await assert.rejects(store.enroll(other,bad,now));
 assert.equal((await db.query('select count(*)::int n from dyad_native.bindings where subject=$1',[other.subject])).rows[0].n,0);
 assert(await store.advanceCounter(s,got,{counter:2,backupState:true},now));assert.equal(await store.advanceCounter(s,got,{counter:3,backupState:true},now),false);
 assert.equal((await store.getCredential(s.subject,x.id)).counter,2);
 await assert.rejects(db.query('update dyad_native.passkey_credentials set envelope=$1::jsonb where credential_id=$2',[JSON.stringify(x.envelope),x.id]));
 await assert.rejects(db.query('delete from dyad_native.passkey_credentials where credential_id=$1',[x.id]));
 const pending={...f,id:rand()};assert(await store.createFlow(pending,now));
 await db.query('delete from dyad_native.sessions where session_id=$1',[s.sessionId]);
 assert.equal(await store.consumeFlow(s,pending.id,pending.phase,now),null);
 assert.equal(await store.enroll(s,item(s,address),now),false);
 const after=await store.getCredential(s.subject,x.id);assert.equal(after.address,address);
 await db.exec('reset role;');
 console.log('Local PostgreSQL/PGlite passkey migration, RLS/ACL, unique subject+credential binding, atomic cross-owner/conflict/malformed rollback, one-use flow, stale counter CAS, revoked sessions, immutable ciphertext PASS (no live database writes).');
}finally{await db.close();}
