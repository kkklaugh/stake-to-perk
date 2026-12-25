import {createCipheriv,createDecipheriv,randomBytes,randomUUID} from 'node:crypto';
// Single atomic Redis command for compare-and-set, using version embedded in
// the private envelope. No expiration: pending signed bytes must survive crashes.
const compareSet=`local old=redis.call('GET',KEYS[1]); if old then local parsed=cjson.decode(old); if parsed.version~=ARGV[1] then return 0 end elseif ARGV[1]~='' then return 0 end; redis.call('SET',KEYS[1],ARGV[2]); return 1`;
export const publicHealthKey='dyad:keeper:public:health:v1';
const publishHealth=`local j=redis.call('GET',KEYS[1]); if not j or cjson.decode(j).version~=ARGV[1] then return 0 end; local old=redis.call('GET',KEYS[2]); if old then local prev=cjson.decode(old); local next=cjson.decode(ARGV[2]); if prev.observedAt>=next.observedAt or prev.fence>next.fence then return 0 end end; redis.call('SET',KEYS[2],ARGV[2],'EX',2700); return 1`;
export function redisJournal({url,token,keyHex,path,fetcher=fetch}){
 const origin=new URL(url);
 if(origin.protocol!=='https:'||!origin.hostname.endsWith('.upstash.io')||origin.username||origin.password||origin.port||origin.pathname!=='/'||origin.search||origin.hash||
    typeof token!=='string'||token.length<32||!/^[a-f0-9]{64}$/.test(keyHex??'')||!/^[a-z0-9-/]+\.json$/.test(path))throw Error('keeper-redis-config');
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
  async publishHealth(version,health){if(!/^dyad-private-keeper\/public\/[a-f0-9]{32}\/journal-v1\.json$/.test(path)||!/^[a-f0-9-]{36}$/.test(version??''))throw Error('keeper-health-scope');const res=await command(['EVAL',publishHealth,2,path,publicHealthKey,version,JSON.stringify(health)]);if(res!==0&&res!==1)throw Error('keeper-redis-invalid-response');return res===1;},
  async write(version,state){const next=randomUUID();const res=await command(['EVAL',compareSet,1,path,version??'',encrypt(state,next)]);if(res!==0&&res!==1)throw Error('keeper-redis-invalid-response');return res===1;}
 };
}
