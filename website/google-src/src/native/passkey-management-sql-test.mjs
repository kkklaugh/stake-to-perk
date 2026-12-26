import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomBytes} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {nativePasskeyStore} from './passkey-store.mjs';
import {nativePasskeyManagementStore,authorizePasskeyJournal} from './passkey-management-store.mjs';
import {nativeStore} from './store.mjs';
import {PASSKEY_ORIGIN as origin,PASSKEY_RP_ID as rpId} from './passkey-protocol.mjs';
if(!process.argv[2])throw Error('local PGlite module path required');
const {PGlite}=await import(pathToFileURL(process.argv[2]).href),db=new PGlite();
const rand=()=>randomBytes(32).toString('base64url'),hex=n=>randomBytes(n).toString('hex');
const pool={query:(...a)=>db.query(...a),connect:async()=>({query:(...a)=>db.query(...a),release(){}})};
try{
 await db.exec('create role anon; create role authenticated; create role service_role;');
 for(const file of ['schema.sql','passkey-schema.sql','passkey-management-schema.sql'])await db.exec(await readFile(new URL(file,import.meta.url),'utf8'));
 const names=['passkey_recoveries','passkey_revocations','passkey_session_proofs','passkey_revoke_flows'];
 for(const name of names){
  const q='dyad_native.'+name;
  assert((await db.query('select relrowsecurity and relforcerowsecurity as r from pg_class where oid=$1::regclass',[q])).rows[0].r);
  for(const role of ['anon','authenticated','service_role'])assert.equal((await db.query("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE') as x",[role,q])).rows[0].x,false);
 }
 const now=Date.now(),subject=rand(),address='00'+hex(56),s={sessionId:rand(),subject,origin,expires:now+600000},fresh={...s,sessionId:rand()},other={...s,sessionId:rand(),subject:rand()};
 for(const who of [s,fresh,other])await db.query('insert into dyad_native.sessions(bearer_hash,session_id,subject,origin,expires) values($1,$2,$3,$4,$5)',[hex(32),who.sessionId,who.subject,origin,who.expires]);
 await db.exec('set role dyad_native_runtime;');
 const store=nativePasskeyStore(pool,{management:true}),legacy=nativePasskeyStore(pool),m=nativePasskeyManagementStore(pool),core=nativeStore(pool);
 const item=()=>{const id=rand(),prfSalt=hex(32);return {id,address,publicKey:rand(),counter:0,multiDevice:true,backupState:true,prfSalt,envelope:{version:2,subject,address,credentialId:id,rpId,prfSalt,hkdfSalt:hex(32),iv:hex(12),ciphertext:hex(48)}};};
 const a=item(),b=item(),c=item();assert(await store.enroll(s,a,now));assert(await store.enroll(s,b,now));
 const proof=(cred)=>({id:rand(),address,credentialId:cred.id});
 const p1=proof(a);assert(await m.recordRecovery(s,p1,now));assert.equal((await m.state(s,now)).recoveryReady,false);
 assert(await m.recordRecovery(s,proof(a),now+1));assert.equal((await m.state(s,now+2)).recoveryReady,false); // same ID twice
 assert.equal(await m.recordRecovery(other,proof(a),now),false);
 const p2=proof(b);assert(await m.recordRecovery(s,p2,now+3));const ready=await m.state(s,now+4);
 assert(ready.recoveryReady&&ready.passkeySessionVerified);assert.equal(ready.passkeyVerifiedCredentialId,b.id);assert.equal(ready.passkeyVerificationVersion,p2.id);
 assert.equal((await m.state(s,now+120004)).passkeySessionVerified,false);
 assert.equal((await m.state(fresh,now+4)).passkeySessionVerified,false);
 const f={...s,id:rand(),challenge:rand(),phase:'revoke-assert',expires:now+100000,address,prfSalt:b.prfSalt,targetId:a.id,credentialId:b.id,stateVersion:ready.stateVersion};
 assert.equal(await m.createRevokeFlow({...f,targetId:b.id},now),false);
 assert.equal(await m.createRevokeFlow({...f,stateVersion:hex(32)},now),false);
 assert(await m.createRevokeFlow(f,now));assert.equal(await m.consumeRevokeFlow(fresh,f.id,f.phase,now),null);
 assert.equal(await m.consumeRevokeFlow(s,f.id,f.phase,now).then(x=>x.id),f.id);
 assert.equal(await m.consumeRevokeFlow(s,f.id,f.phase,now),null);
 assert(await store.enroll(s,c,now+5));assert.equal(await m.revoke(s,f,now+6),false); // stale catalog
 const p3=proof(c);assert(await m.recordRecovery(fresh,p3,now+7));const actual=await m.state(fresh,now+8);
 const authorize=(session,id,version,ts=now+8)=>db=>authorizePasskeyJournal(db,session,address,ts,id,version);
 const journal={address,hash:hex(32),unsigned:'aa'};
 assert.equal(await core.journalReserve(subject,journal,authorize(fresh,c.id,p2.id)),false);
 assert.equal(await core.journalReserve(subject,journal,authorize(fresh,c.id,p3.id,now+120008)),false);
 assert(await core.journalReserve(subject,journal,authorize(fresh,c.id,p3.id)));
 const rev={...f,id:rand(),sessionId:fresh.sessionId,credentialId:c.id,targetId:a.id,stateVersion:actual.stateVersion};
 assert(await m.revoke(fresh,rev,now+9));assert.equal(await store.getCredential(subject,a.id),null);
 assert.equal(await legacy.getCredential(subject,a.id),null); // DB RLS blocks old code
 assert.equal((await m.state(fresh,now+10)).passkeySessionVerified,false);
 assert.equal(await core.journalMark(subject,address,journal.hash,authorize(fresh,c.id,p3.id)),false);
 assert.equal((await core.journalRead(subject,address)).hash,journal.hash);
 assert.equal((await db.query('select count(*)::int n from dyad_native.sessions where subject=$1',[subject])).rows[0].n,0);
 assert.equal((await db.query('select count(*)::int n from dyad_native.sessions where subject=$1',[other.subject])).rows[0].n,1);
 assert.equal(await m.revoke(fresh,rev,now+10),false);
 for(const q of ['update dyad_native.passkey_revocations set revoked_at=1','delete from dyad_native.passkey_revocations','delete from dyad_native.passkey_recoveries','update dyad_native.passkey_credentials set envelope=\'{}\''])await assert.rejects(db.query(q));
 await db.exec('reset role');
 assert.equal((await db.query('select count(*)::int n from dyad_native.passkey_credentials')).rows[0].n,3);
 assert.equal((await db.query('select count(*)::int n from dyad_native.passkey_revocations')).rows[0].n,1);
 console.log('Recovery management SQL: ACL/FORCE RLS, distinct recovery IDs, state version CAS, challenge replay/cross-session, journal authorization expiry/version, all-session revoke, pending preserved, immutable tombstone and old-runtime read blocked PASS.');
}finally{await db.close();}
