import {createHash} from 'node:crypto';
import {isCredentialId,isHex,isSubject} from './passkey-protocol.mjs';
const exactly=r=>r.rows.length===1;
const first=r=>r.rows[0]??null;
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const passkeyStateVersion=records=>hash(records.map(c=>[c.id,c.recoveryVerified===true]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0));
export const passkeySubjectLock=(c,subject)=>c.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['dyad-native-passkey:'+subject]);
const active='not exists(select 1 from dyad_native.passkey_revocations v where v.credential_id=p.credential_id)';
export async function activePasskeyList(c,subject){
 return (await c.query(`select p.credential_id as id,p.address,p.prf_salt as "prfSalt",exists(select 1 from dyad_native.passkey_recoveries r where r.credential_id=p.credential_id) as "recoveryVerified" from dyad_native.passkey_credentials p where p.subject=$1 and ${active} order by p.created_at,p.credential_id limit 6`,[subject])).rows;
}
const live=async(c,s,now)=>exactly(await c.query('select 1 from dyad_native.sessions where session_id=$1 and subject=$2 and origin=$3 and expires>$4',[s.sessionId,s.subject,s.origin,now]));
const status=records=>({recoveryReady:records.filter(r=>r.recoveryVerified).length>=2,stateVersion:passkeyStateVersion(records)});
function targetOk(records,f){
 return records.length>=2&&status(records).stateVersion===f.stateVersion&&f.credentialId!==f.targetId&&records.some(x=>x.id===f.targetId&&x.address===f.address)&&records.some(x=>x.id===f.credentialId&&x.address===f.address&&x.recoveryVerified===true);
}
export async function passkeySessionState(c,s,now){
 const records=await activePasskeyList(c,s.subject);
 if(records.length>5)throw Error('recovery-catalog-invalid');
 const r=first(await c.query('select credential_id as id,proof_version as version from dyad_native.passkey_session_proofs where subject=$1 and session_id=$2 and origin=$3 and expires>$4',[s.subject,s.sessionId,s.origin,now]));
 const matched=records.some(x=>x.id===r?.id&&x.recoveryVerified);
 return {...status(records),passkeySessionVerified:!!matched,passkeyVerifiedCredentialId:matched?r.id:null,passkeyVerificationVersion:matched?r.version:null};
}
// Caller must execute this inside the same DB transaction as reserve/attempt,
// before the address lock, so revocation and signing authorization serialize.
export async function authorizePasskeyJournal(c,s,address,now,credentialId,verificationVersion){
 await passkeySubjectLock(c,s.subject);if(!await live(c,s,now))return false;
 const state=await passkeySessionState(c,s,now);
 return state.recoveryReady&&state.passkeySessionVerified&&state.passkeyVerifiedCredentialId===credentialId&&state.passkeyVerificationVersion===verificationVersion&&exactly(await c.query('select 1 from dyad_native.passkey_session_proofs where session_id=$1 and subject=$2 and origin=$3 and address=$4 and expires>$5',[s.sessionId,s.subject,s.origin,address,now]));
}
export function nativePasskeyManagementStore(pool){
 const tx=async fn=>{
  const c=await pool.connect();
  try{await c.query('begin');const x=await fn(c);await c.query(x===false?'rollback':'commit');return x;}
  catch(e){try{await c.query('rollback');}catch{}if(e.code==='23503'||e.code==='23505')return false;throw e;}finally{c.release();}
 };
 return {
  state:(s,now)=>passkeySessionState(pool,s,now),
  async recordRecovery(s,f,now){
   return tx(async c=>{
    await passkeySubjectLock(c,s.subject);if(!await live(c,s,now))return false;
    if(!(await activePasskeyList(c,s.subject)).some(x=>x.id===f.credentialId&&x.address===f.address)||!isSubject(f.id))return false;
    await c.query('insert into dyad_native.passkey_recoveries(credential_id,subject,address,verified_at) values($1,$2,$3,$4) on conflict(credential_id) do nothing',[f.credentialId,s.subject,f.address,now]);
    // A new proof replaces the current session-specific ticket. No refresh
    // from list/status; expiry <=120s, independently checked by journal.
    await c.query('delete from dyad_native.passkey_session_proofs where session_id=$1 and subject=$2 and origin=$3',[s.sessionId,s.subject,s.origin]);
    return exactly(await c.query(`insert into dyad_native.passkey_session_proofs(session_id,subject,origin,address,credential_id,proof_version,proved_at,expires)
     select $1,$2,$3,$4,$5,$6,$7,least($7::bigint+120000,expires) from dyad_native.sessions where session_id=$1 and subject=$2 and origin=$3 and expires>$7 returning session_id`,[s.sessionId,s.subject,s.origin,f.address,f.credentialId,f.id,now]));
   });
  },
  async createRevokeFlow(f,now){
   if(!isSubject(f.id)||!isSubject(f.challenge)||!isCredentialId(f.credentialId)||!isCredentialId(f.targetId)||!isHex(f.stateVersion,64)||f.expires<=now||f.expires>now+120000)return false;
   return tx(async c=>{
    await passkeySubjectLock(c,f.subject);if(!await live(c,f,now)||!targetOk(await activePasskeyList(c,f.subject),f))return false;
    await c.query('delete from dyad_native.passkey_revoke_flows where id in(select id from dyad_native.passkey_revoke_flows where expires<=$1 limit 100)',[now]);
    if(Number(first(await c.query('select count(*) as n from dyad_native.passkey_revoke_flows where subject=$1',[f.subject])).n)>=8)return false;
    return exactly(await c.query(`insert into dyad_native.passkey_revoke_flows(id,subject,session_id,origin,phase,challenge,prf_salt,expires,credential_id,target_id,address,state_version,envelope_digest)
     select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13 where exists(select 1 from dyad_native.sessions where session_id=$3 and subject=$2 and origin=$4 and expires>$14 and expires>=$8) returning id`,
     [f.id,f.subject,f.sessionId,f.origin,f.phase,f.challenge,f.prfSalt,f.expires,f.credentialId,f.targetId,f.address,f.stateVersion,f.envelopeDigest??null,now]));
   });
  },
  async consumeRevokeFlow(s,id,phase,now){
   const r=first(await pool.query(`delete from dyad_native.passkey_revoke_flows where id=$1 and phase=$2 and subject=$3 and session_id=$4 and origin=$5 and expires>$6 and exists(select 1 from dyad_native.sessions where session_id=$4 and subject=$3 and origin=$5 and expires>$6) returning id,subject,session_id as "sessionId",origin,phase,challenge,prf_salt as "prfSalt",expires,credential_id as "credentialId",target_id as "targetId",address,state_version as "stateVersion",envelope_digest as "envelopeDigest"`,[id,phase,s.subject,s.sessionId,s.origin,now]));
   return r&&{...r,expires:Number(r.expires)};
  },
  async revoke(s,f,now){
   return tx(async c=>{
    await passkeySubjectLock(c,s.subject);if(!await live(c,s,now)||!targetOk(await activePasskeyList(c,s.subject),f))return false;
    if(!exactly(await c.query('insert into dyad_native.passkey_revocations(credential_id,subject,address,authorizer_id,state_version,proof_version,revoked_at) values($1,$2,$3,$4,$5,$6,$7) returning credential_id',[f.targetId,s.subject,f.address,f.credentialId,f.stateVersion,f.id,now])))return false;
    // Never clear journal or terminal; all login sessions, proofs, challenges
    // and pending auth flows die together. Fresh Google login alone is not
    // enough to unlock or issue new signatures.
    await c.query('delete from dyad_native.sessions where subject=$1',[s.subject]);return true;
   });
  }
 };
}
