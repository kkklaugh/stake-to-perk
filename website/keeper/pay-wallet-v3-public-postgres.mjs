// Source-only parameterized Postgres fenced CAS. Inject a dedicated scoped
// transaction/query connection; do not use a service-role/admin token.
import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
const keyPattern=/^dyad-private-keeper\/v3-public-v1\/public\/[0-9a-f]{32}\/journal-v1[.]json$/;
const healthKey='dyad:keeper:public:v3-public-v1:health:v1';
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;const safe=n=>Number.isSafeInteger(n)&&n>=0;
const fail=()=>{throw Error('v3-public-store');};
export function publicV3PostgresStore({query,journalKey,keyHex,archive}){
 if(typeof query!=='function'||typeof archive!=='function'||!keyPattern.test(journalKey??'')||!/^[a-f0-9]{64}$/.test(keyHex??''))fail();
 const key=Buffer.from(keyHex,'hex');
 const data=(state,version)=>{
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(journalKey+'\n'+version));
  const raw=Buffer.from(JSON.stringify(state));if(raw.length>800000)fail();
  const ciphertext=Buffer.concat([c.update(raw),c.final()]);
  return JSON.stringify({v:1,iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex'),data:ciphertext.toString('base64')});
 };
 const open=(bytes,version)=>{
  if(typeof bytes!=='string'||bytes.length>1200000||!uuid.test(version??''))fail();
  const o=JSON.parse(bytes);if(o.v!==1||!/^[a-f0-9]{24}$/.test(o.iv??'')||!/^[a-f0-9]{32}$/.test(o.tag??'')||typeof o.data!=='string')fail();
  const d=createDecipheriv('aes-256-gcm',key,Buffer.from(o.iv,'hex'));d.setAAD(Buffer.from(journalKey+'\n'+version));d.setAuthTag(Buffer.from(o.tag,'hex'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString());
 };
 const q=async(sql,params)=>{const r=await query(sql,params);if(!Array.isArray(r?.rows)||r.rows.length>1)fail();return r.rows;};
 const rec=(r,fence)=>{if(!r||!uuid.test(r.version??'')||Number(r.fence)!==fence)fail();return {version:r.version,state:open(r.encrypted,r.version)};};
 const read=async(lease)=>{
  const rows=await q('select version,fence,encrypted from dyad_v3_private.journal where journal_key=$1 and owner=$2::uuid and fence=$3::bigint and lease_until>clock_timestamp()', [journalKey,lease.owner,lease.fence]);return rec(rows[0],lease.fence);
 };
 return {
  async initialize(state){
   const v=randomUUID();const rows=await q('insert into dyad_v3_private.journal(journal_key,version,fence,encrypted) values($1,$2::uuid,0,$3) on conflict do nothing returning version',[journalKey,v,data(state,v)]);
   return rows.length===1?'initialized':'already-initialized';
  },
  async acquire(owner,leaseMs){
   if(!uuid.test(owner??'')||leaseMs!==180000)fail();
   // Keep encrypted payload AAD's version unchanged when only acquiring lease;
   // fence monotonically increments, owner checks in every later statement.
   const rows=await q('update dyad_v3_private.journal set owner=$2::uuid,fence=fence+1,lease_until=clock_timestamp()+interval \'180 seconds\' where journal_key=$1 and (owner is null or lease_until<=clock_timestamp()) returning fence,extract(epoch from lease_until)*1000 as until',[journalKey,owner]);
   if(!rows.length){const present=await q('select journal_key from dyad_v3_private.journal where journal_key=$1',[journalKey]);if(!present.length)fail();return null;}
   const fence=Number(rows[0].fence),until=Math.floor(Number(rows[0].until));if(!safe(fence)||fence<1||!safe(until))fail();return {owner,fence,until};
  },
  read,
  async cas(lease,version,state){
   const next=randomUUID();
   const rows=await q('update dyad_v3_private.journal set version=$5::uuid,encrypted=$6 where journal_key=$1 and owner=$2::uuid and fence=$3::bigint and version=$4::uuid and lease_until>clock_timestamp()+interval \'30 seconds\' returning version,fence,encrypted',[journalKey,lease.owner,lease.fence,version,next,data(state,next)]);
   return rec(rows[0],lease.fence);
  },
  async publish(lease,version,health){
   if(health.fence!==lease.fence||health.journalVersion!==version||!safe(health.observedAt)||JSON.stringify(health).length>8192)fail();
   // Lock the authoritative journal row in the SAME statement as health CAS.
   // A fence takeover cannot publish stale positive metadata after this lock.
   const rows=await q('with held as (select journal_key,version from dyad_v3_private.journal where journal_key=$1 and owner=$2::uuid and fence=$3::bigint and version=$4::uuid and lease_until>clock_timestamp()+interval \'30 seconds\' for update) insert into dyad_v3_private.health as h(health_key,journal_key,fence,journal_version,observed_at,payload) select $5,held.journal_key,$3::bigint,held.version,$6::bigint,$7::jsonb from held on conflict(health_key) do update set journal_key=excluded.journal_key,fence=excluded.fence,journal_version=excluded.journal_version,observed_at=excluded.observed_at,payload=excluded.payload where h.journal_key=excluded.journal_key and h.fence<=excluded.fence and h.observed_at<=excluded.observed_at returning fence',[journalKey,lease.owner,lease.fence,version,healthKey,health.observedAt,JSON.stringify(health)]);
   return rows.length===1&&Number(rows[0].fence)===lease.fence;
  },
  async archive(lease,version,state){
   const live=await read(lease);if(live.version!==version||JSON.stringify(live.state)!==JSON.stringify(state))fail();
   // Independent encrypted/create-only exact readback adapter supplied by
   // operator; never archive into same DB or V2 store. Recheck afterward.
   if(await archive({version,state,scope:journalKey,fence:lease.fence})!==true)return false;
   const again=await read(lease);return again.version===version&&JSON.stringify(again.state)===JSON.stringify(state);
  },
  async release(lease,version){
   const rows=await q('update dyad_v3_private.journal set owner=null,lease_until=null where journal_key=$1 and owner=$2::uuid and fence=$3::bigint and version=$4::uuid returning fence',[journalKey,lease.owner,lease.fence,version]);return rows.length===1;
  },
  async health(){
   const rows=await q('select h.payload,j.version from dyad_v3_private.health h join dyad_v3_private.journal j on h.journal_key=j.journal_key where h.health_key=$1 and j.journal_key=$2 and j.fence=h.fence and j.version=h.journal_version',[healthKey,journalKey]);
   const row=rows[0];if(!row)return null;if(!uuid.test(row.version??'')||row.payload?.journalVersion!==row.version)fail();return row.payload;
  }
 };
}
