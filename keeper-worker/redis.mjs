import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
import {keeperGeneration,publicHealthKey,journalPathPattern,publicJournalPattern} from './policy-scope.mjs';
export {publicHealthKey};
// Single atomic Redis command for compare-and-set, using version embedded in
// the private envelope. No expiration: pending signed bytes must survive crashes.
const compareSet=`local old=redis.call('GET',KEYS[1]); if old then local parsed=cjson.decode(old); if parsed.version~=ARGV[1] then return 0 end elseif ARGV[1]~='' then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1`;
const publishHealth=`local j=redis.call('GET',KEYS[1]); if not j or cjson.decode(j).version~=ARGV[1] then return 0 end; local old=redis.call('GET',KEYS[2]); if old then local prev=cjson.decode(old); local next=cjson.decode(ARGV[2]); if prev.observedAt>next.observedAt or prev.fence>next.fence then return 0 end end; redis.call('SET',KEYS[2],ARGV[2],'EX',2700); return 1`;
// The dedicated Vercel integration may inject the KV_REST_API_* names.
// Never read them from preview/dev and never fall back to a read-only token.
export function keeperRedisConnection(env=process.env){
 if(env.VERCEL_ENV!=='production'||env.DYAD_KEEPER_NETWORK!=='preprod'||env.DYAD_KEEPER_POLICY_GENERATION!==keeperGeneration||env.DYAD_KEEPER_STORE_ADAPTER!=='redis')throw Error('keeper-redis-scope');
 const choose=(explicit,integration)=>{if(explicit&&integration&&explicit!==integration)throw Error('keeper-redis-conflict');return explicit||integration;};
 const url=choose(env.DYAD_KEEPER_REDIS_REST_URL,env.KV_REST_API_URL),token=choose(env.DYAD_KEEPER_REDIS_REST_TOKEN,env.KV_REST_API_TOKEN);
 if(!url||!token||token===env.KV_REST_API_READ_ONLY_TOKEN)throw Error('keeper-redis-config');
 return {url,token};
}
export function redisJournal({url,token,keyHex,path,fetcher=fetch}){
 const origin=new URL(url);
 if(origin.protocol!=='https:'||!origin.hostname.endsWith('.upstash.io')||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||
    typeof token!=='string'||token.length<32||!/^[a-f0-9]{64}$/.test(keyHex??'')||!journalPathPattern.test(path))throw Error('keeper-redis-config');
 const key=Buffer.from(keyHex,'hex');
 const associated=version=>Buffer.from(path+'\n'+version);
 const encrypt=(state,version)=>{
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(associated(version));
  const bytes=Buffer.from(JSON.stringify(state));if(bytes.length>65536)throw Error('keeper-journal-size');
  const ciphertext=Buffer.concat([cipher.update(bytes),cipher.final()]);
  return JSON.stringify({version,iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')});
 };
 const decrypt=envelope=>{
  if(typeof envelope!=='string'||envelope.length>100000)throw Error('keeper-journal-size');
  const {version,iv,tag,ciphertext}=JSON.parse(envelope);
  if(!/^[0-9a-f-]{36}$/.test(version??'')||typeof ciphertext!=='string')throw Error('keeper-journal-format');
  const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'base64'));decipher.setAAD(associated(version));decipher.setAuthTag(Buffer.from(tag,'base64'));
  const bytes=Buffer.concat([decipher.update(Buffer.from(ciphertext,'base64')),decipher.final()]);
  return {version,state:JSON.parse(bytes.toString())};
 };
 const command=async args=>{
  const r=await fetcher(origin.origin,{method:'POST',body:JSON.stringify(args),headers:{Authorization:'Bearer '+token,'content-type':'application/json'},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('keeper-redis-unavailable');
  const result=await r.json();
  if(result.error||!Object.hasOwn(result,'result'))throw Error('keeper-redis-unavailable');
  return result.result;
 };
 return {
  async read(){const result=await command(['GET',path]);return result===null?{state:null,version:null}:decrypt(result);},
  async publishHealth(version,health){if(!publicJournalPattern.test(path)||!/^[a-f0-9-]{36}$/.test(version??''))throw Error('keeper-health-scope');const res=await command(['EVAL',publishHealth,2,path,publicHealthKey,version,JSON.stringify(health)]);if(res!==0&&res!==1)throw Error('keeper-redis-invalid-response');return res===1;},
  async write(version,state){const next=randomUUID();const res=await command(['EVAL',compareSet,1,path,version??'',encrypt(state,next)]);if(res!==0&&res!==1)throw Error('keeper-redis-invalid-response');return res===1;}
 };
}

// Disabled-only startup probe. All mutations are confined to unique expiring
// scratch keys; the production journal and health keys are never touched.
export async function verifyKeeperRedis({env=process.env,path,fetcher=fetch}){
 if(env.DYAD_KEEPER_SUBMIT==='1'||env.DYAD_KEEPER_INITIALIZE_JOURNAL!=='1'||env.DYAD_KEEPER_VERIFY_STORE!=='1'||!journalPathPattern.test(path))throw Error('keeper-probe-scope');
 const {url,token}=keeperRedisConnection(env),origin=new URL(url),readonly=env.KV_REST_API_READ_ONLY_TOKEN;
 if(origin.protocol!=='https:'||!origin.hostname.endsWith('.upstash.io')||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||token.length<32||typeof readonly!=='string'||readonly.length<32||readonly===token)throw Error('keeper-probe-config');
 const prefix=path.replace(/\/journal-v1\.json$/,'/probe-'+randomUUID()),key=prefix+'/cas',denyKey=prefix+'/readonly-denial';
 const version=randomUUID(),next=randomUUID(),a=JSON.stringify({version}),b=JSON.stringify({version:next});
 const send=async(args,credential=token,deny=false)=>{
   const r=await fetcher(origin.origin,{method:'POST',body:JSON.stringify(args),headers:{Authorization:'Bearer '+credential,'content-type':'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
   const body=await r.json();
   if(deny){if(typeof body?.error==='string'&&/NOPERM|read[- ]?only|not allowed|no permission|permission denied/i.test(body.error))return true;throw Error('keeper-probe-readonly-not-verified');}
   if(!r.ok||!body||body.error||!Object.hasOwn(body,'result'))throw Error('keeper-probe-provider');return body.result;
 };
 const cas=`local old=redis.call('GET',KEYS[1]); if not old or cjson.decode(old).version~=ARGV[1] then return 0 end; redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL'); return 1`;
 try{
  if(await send(['SET',key,a,'NX','EX',60])!=='OK'||await send(['GET',key],readonly)!==a||await send(['EXISTS',key],readonly)!==1)throw Error('keeper-probe-read');
  if(await send(['EVAL',cas,1,key,next,b])!==0||await send(['EVAL',cas,1,key,version,b])!==1||await send(['GET',key],readonly)!==b)throw Error('keeper-probe-cas');
  const ttl=await send(['TTL',key]);if(!Number.isSafeInteger(ttl)||ttl<=0||ttl>60)throw Error('keeper-probe-ttl');
  await send(['SET',denyKey,'read-only-probe','NX','EX',60],readonly,true);
  return true;
 }finally{
  // Both keys also auto-expire if cleanup fails/times out; no further retries.
  try{await send(['DEL',key,denyKey]);}catch{}
 }
}
