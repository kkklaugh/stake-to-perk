import {activePasskeyList} from './passkey-management-store.mjs';
// Private scoped pool only. No general SQL or direct browser database access.
const credentialCols='credential_id as "id",subject,address,public_key as "publicKey",counter,multi_device as "multiDevice",backup_state as "backupState",prf_salt as "prfSalt",envelope';
const flowCols='id,subject,session_id as "sessionId",origin,phase,challenge,prf_salt as "prfSalt",expires,credential_id as "credentialId",public_key as "publicKey",counter,multi_device as "multiDevice",backup_state as "backupState",address,envelope_digest as "envelopeDigest"';
const exactly=r=>r.rows.length===1;
const normalize=x=>x&&{...x,...(x.counter==null?{}:{counter:Number(x.counter)}),...(x.expires==null?{}:{expires:Number(x.expires)})};
const first=r=>normalize(r.rows[0]??null);
export function nativePasskeyStore(pool,{management=false}={}){
 const active=management?" and not exists(select 1 from dyad_native.passkey_revocations v where v.credential_id=p.credential_id)":"";
 const withTx=async fn=>{
  const c=await pool.connect();
  try{
   await c.query('begin');
   const r=await fn(c);
   if(r===false){await c.query('rollback');return false;}
   await c.query('commit');return r;
  }catch(e){try{await c.query('rollback');}catch{}if(e.code==='23505'||e.code==='23503')return false;throw e;}finally{c.release();}
 };
 const live=async(c,s,now)=>exactly(await c.query('select 1 from dyad_native.sessions where session_id=$1 and subject=$2 and origin=$3 and expires>$4',[s.sessionId,s.subject,s.origin,now]));
 const lock=async(c,s)=>c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['dyad-native-passkey:'+s.subject]);
 return {
  async list(subject){if(management)return activePasskeyList(pool,subject);return (await pool.query('select credential_id as id,prf_salt as "prfSalt",address from dyad_native.passkey_credentials where subject=$1 order by created_at,credential_id limit 5',[subject])).rows;},
  async createFlow(r,now){
   if(!Number.isSafeInteger(now)||!Number.isSafeInteger(r.expires)||r.expires<=now||r.expires>now+120000)return false;
   return withTx(async c=>{
    await lock(c,r);if(!await live(c,r,now))return false;
    await c.query('delete from dyad_native.passkey_flows where id in (select id from dyad_native.passkey_flows where expires<=$1 limit 100)',[now]);
    const n=first(await c.query('select count(*) as n from dyad_native.passkey_flows where subject=$1',[r.subject]));
    if(Number(n.n)>=12)return false;
    return exactly(await c.query(`insert into dyad_native.passkey_flows(id,subject,session_id,origin,phase,challenge,prf_salt,expires,credential_id,public_key,counter,multi_device,backup_state,address,envelope_digest)
    select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15 where exists(select 1 from dyad_native.sessions where session_id=$3 and subject=$2 and origin=$4 and expires>$16 and expires>=$8) returning id`,
    [r.id,r.subject,r.sessionId,r.origin,r.phase,r.challenge,r.prfSalt,r.expires,r.credentialId??null,r.publicKey??null,r.counter??null,r.multiDevice??null,r.backupState??null,r.address??null,r.envelopeDigest??null,now]));
   });
  },
  async consumeFlow(s,id,phase,now){
   return first(await pool.query(`delete from dyad_native.passkey_flows where id=$1 and phase=$2 and subject=$3 and session_id=$4 and origin=$5 and expires>$6 and exists
   (select 1 from dyad_native.sessions where session_id=$4 and subject=$3 and origin=$5 and expires>$6) returning ${flowCols}`,[id,phase,s.subject,s.sessionId,s.origin,now]));
  },
  async getCredential(subject,id){
   return first(await pool.query(`select ${credentialCols} from dyad_native.passkey_credentials p where subject=$1 and credential_id=$2${active}`,[subject,id]));
  },
  async enroll(s,r,now){
   return withTx(async c=>{
    await lock(c,s);if(!await live(c,s,now))return false;
    const n=first(await c.query('select count(*) as n from dyad_native.passkey_credentials p where subject=$1'+active,[s.subject]));
    if(Number(n.n)>=5)return false;
    if(management&&Number(first(await c.query('select count(*) as n from dyad_native.passkey_revocations where subject=$1',[s.subject])).n)+Number(n.n)>=50)return false;
    // Atomic address assertion and envelope insert. Existing binding only
    // accepts exactly that address; a conflicting target rolls back everything.
    await c.query(`insert into dyad_native.bindings(subject,address) select $1,$2 where exists(select 1 from dyad_native.sessions where session_id=$3 and subject=$1 and origin=$4 and expires>$5) on conflict(subject) do nothing`,[s.subject,r.address,s.sessionId,s.origin,now]);
    const bound=first(await c.query('select address from dyad_native.bindings where subject=$1',[s.subject]));
    if(bound?.address!==r.address)return false;
    const x=await c.query(`insert into dyad_native.passkey_credentials(credential_id,subject,address,public_key,counter,multi_device,backup_state,prf_salt,envelope,created_at)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10 where exists(select 1 from dyad_native.sessions where session_id=$11 and subject=$2 and origin=$12 and expires>$10) returning credential_id`,
    [r.id,s.subject,r.address,r.publicKey,r.counter,r.multiDevice,r.backupState,r.prfSalt,JSON.stringify(r.envelope),now,s.sessionId,s.origin]);
    return exactly(x);
   });
  },
  async advanceCounter(s,credential,assertion,now){
   if(!Number.isSafeInteger(assertion.counter)||assertion.counter<0||assertion.counter>4294967295||!Number.isSafeInteger(credential.counter)||assertion.counter<credential.counter||typeof assertion.backupState!=='boolean'||assertion.backupState&&!credential.multiDevice)return false;
   const run=async c=>exactly(await c.query(`update dyad_native.passkey_credentials p set counter=$1,backup_state=$2 where subject=$3 and credential_id=$4 and address=$5 and counter=$6 and multi_device=$7${active} and exists(select 1 from dyad_native.sessions where session_id=$8 and subject=$3 and origin=$9 and expires>$10) returning credential_id`,
    [assertion.counter,assertion.backupState,s.subject,credential.id,credential.address,credential.counter,credential.multiDevice,s.sessionId,s.origin,now]));
   return management?withTx(async c=>{await lock(c,s);if(!await live(c,s,now))return false;return run(c);}):run(pool);
  }
 };
}
