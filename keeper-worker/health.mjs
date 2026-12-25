import {timingSafeEqual} from 'node:crypto';
import {normalPolicy,normalPeriodMs,keeperGeneration,publicHealthKey,keeperJournalPath} from './policy-scope.mjs';
export const healthOrigin='https://dyad-pay-keeper-preprod.vercel.app';
export const healthPath='/api/health';
const canonicalCatalog='https://stake-to-perk-preprod.vercel.app';
const fields=['version','network','namespace','journalNamespace','policy','periodMs','keeperPayment','funded','healthy','feeBudgetReady','submitEnabled','submitUntil','observedAt','fence'];
const hex64=/^[a-f0-9]{64}$/;
const ns=/^[a-f0-9]{32}$/;
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const json=(body,status)=>Response.json(body,{status,headers:{'cache-control':'private, no-store, max-age=0','pragma':'no-cache','x-content-type-options':'nosniff','vary':'x-dyad-keeper-health-token'}});
const equal=(a,b)=>typeof a==='string'&&typeof b==='string'&&hex64.test(a)&&hex64.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
function scope(env){
 const catalogNamespace=env.DYAD_KEEPER_CATALOG_NAMESPACE,journalNamespace=env.DYAD_KEEPER_JOURNAL_NAMESPACE,auth=env.DYAD_KEEPER_HEALTH_TOKEN;
 if(env.VERCEL_ENV!=='production'||env.DYAD_KEEPER_NETWORK!=='preprod'||env.DYAD_KEEPER_POLICY_GENERATION!==keeperGeneration||!/^[a-f0-9]{56}$/.test(normalPolicy)||env.DYAD_KEEPER_MODE!=='public'||env.DYAD_KEEPER_ORIGIN!==canonicalCatalog||env.DYAD_KEEPER_STORE_ADAPTER!=='redis'||!ns.test(catalogNamespace??'')||!ns.test(journalNamespace??'')||catalogNamespace===journalNamespace||!hex64.test(auth??'')||[env.DYAD_KEEPER_TOKEN,env.DYAD_KEEPER_JOURNAL_AES_KEY,env.KV_REST_API_TOKEN,env.KV_REST_API_READ_ONLY_TOKEN,env.DYAD_KEEPER_REDIS_REST_TOKEN,env.DYAD_KEEPER_RECOVERY_AES_KEY].some(value=>value&&value===auth))throw Error('health-scope');
 return {catalogNamespace,journalNamespace,auth};
}
function validate(raw,{catalogNamespace,journalNamespace},now){
 if(typeof raw!=='string'||raw.length>2048)return null;
 let h;try{h=JSON.parse(raw);}catch{return null;}
 if(!h||typeof h!=='object'||Array.isArray(h)||Object.keys(h).length!==fields.length||!fields.every(f=>Object.hasOwn(h,f))||h.version!==1||h.network!=='preprod'||h.namespace!==catalogNamespace||h.journalNamespace!==journalNamespace||h.policy!==normalPolicy||h.periodMs!==normalPeriodMs||!/^[a-f0-9]{56}$/.test(h.keeperPayment??'')||!['funded','healthy','feeBudgetReady','submitEnabled'].every(k=>typeof h[k]==='boolean')||!safe(h.observedAt)||h.observedAt>now+5000||h.observedAt<=now-2_700_000||!safe(h.submitUntil)||!safe(h.fence)||h.fence<1)return null;
 // Only the explicitly enumerated harmless health metadata may cross projects.
 return Object.fromEntries(fields.map(f=>[f,h[f]]));
}
function readOnlyRedis(env,fetcher){
 const raw=env.KV_REST_API_URL||env.DYAD_KEEPER_REDIS_REST_URL;
 if(env.KV_REST_API_URL&&env.DYAD_KEEPER_REDIS_REST_URL&&env.KV_REST_API_URL!==env.DYAD_KEEPER_REDIS_REST_URL)throw Error('health-config');
 const url=new URL(raw),token=env.KV_REST_API_READ_ONLY_TOKEN;
 if(url.protocol!=='https:'||!url.hostname.endsWith('.upstash.io')||url.username||url.password||url.port||url.pathname!=='/'||url.search||url.hash||typeof token!=='string'||token.length<32||[env.KV_REST_API_TOKEN,env.DYAD_KEEPER_REDIS_REST_TOKEN,env.DYAD_KEEPER_HEALTH_TOKEN].some(value=>value&&token===value))throw Error('health-config');
 return async args=>{
  // Hard allowlist: no Redis write or journal read command from this handler.
  if(!['GET','EXISTS'].includes(args[0])||args.length!==2)throw Error('health-command');
  const r=await fetcher(url.origin,{method:'POST',body:JSON.stringify(args),headers:{Authorization:'Bearer '+token,'content-type':'application/json'},redirect:'error',cache:'no-store',signal:AbortSignal.timeout(6000)});
  if(!r.ok)throw Error('health-provider');const data=await r.json();if(!data||data.error||!Object.hasOwn(data,'result'))throw Error('health-provider');return data.result;
 };
}
export async function keeperHealth(request,{env=process.env,fetcher=fetch,now=Date.now}={}){
 let s;
 try{const url=new URL(request.url);s=scope(env);if(request.method!=='GET'||url.origin!==healthOrigin||url.pathname!==healthPath||url.search||url.hash||!equal(request.headers.get('x-dyad-keeper-health-token'),s.auth))return json({error:'not-found'},404);}catch{return json({error:'not-found'},404);}
 try{
  // A current worker pause/config change invalidates previously positive health immediately.
  const until=Number(env.DYAD_KEEPER_SUBMIT_UNTIL_MS||0),t=now();
  if(env.DYAD_KEEPER_SUBMIT!=='1'||env.DYAD_KEEPER_INITIALIZE_JOURNAL==='1'||env.DYAD_KEEPER_REDIS_DURABILITY_VERIFIED!=='1'||env.DYAD_KEEPER_RECOVERY_VERIFIED!=='1'||env.DYAD_KEEPER_RECOVERY_PROBE==='1'||!safe(until)||until<=t||until>t+366*86400000)return json({health:null},200);
  const read=readOnlyRedis(env,fetcher);
  const health=validate(await read(['GET',publicHealthKey]),s,now());
  if(!health||health.submitUntil!==until)return json({health:null},200);
  // Check existence AFTER reading health, never retrieve the encrypted journal.
  const exists=await read(['EXISTS',keeperJournalPath('public',s.journalNamespace)]);
  if(exists===0)return json({health:null},200);if(exists!==1)throw Error('health-provider');
  return json({health},200);
 }catch{return json({error:'unavailable'},503);}
}

// Temporary authenticated no-submit bootstrap status. Never returns identifiers,
// journal contents, credentials or any positive enrollment state.
export async function keeperBootstrapStatus(request,{env=process.env,fetcher=fetch}={}){
 let s;
 try{
  const url=new URL(request.url);s=scope(env);
  if(request.method!=='GET'||url.origin!==healthOrigin||url.pathname!=='/api/bootstrap-status'||url.search||url.hash||!equal(request.headers.get('x-dyad-keeper-health-token'),s.auth)||env.DYAD_KEEPER_SUBMIT!=='0'||env.DYAD_KEEPER_INITIALIZE_JOURNAL!=='1'||env.DYAD_KEEPER_VERIFY_STORE!=='1')return json({error:'not-found'},404);
 }catch{return json({error:'not-found'},404);}
 try{
  const read=readOnlyRedis(env,fetcher);
  const exists=await read(['EXISTS',keeperJournalPath('public',s.journalNamespace)]);
  if(exists!==0&&exists!==1)throw Error('health-provider');
  // Redis bootstrap is permitted only after successful store verification in this
  // one-time mode. A previously initialized unrelated namespace is never reused.
  return json({journalInitialized:exists===1,storeVerified:exists===1},200);
 }catch{return json({error:'unavailable'},503);}
}

export async function keeperRecoveryStatus(request,{env=process.env,readProbe}={}){
 try{const url=new URL(request.url),s=scope(env);
 if(request.method!=='GET'||url.origin!==healthOrigin||url.pathname!=='/api/recovery-status'||url.search||url.hash||!equal(request.headers.get('x-dyad-keeper-health-token'),s.auth)||env.DYAD_KEEPER_SUBMIT!=='0'||env.DYAD_KEEPER_RECOVERY_PROBE!=='1'||env.DYAD_KEEPER_INITIALIZE_JOURNAL==='1'||env.DYAD_KEEPER_VERIFY_STORE==='1')return json({error:'not-found'},404);
 }catch{return json({error:'not-found'},404);}
 try{const result=await readProbe();if(typeof result!=='boolean')throw Error('keeper-recovery-probe');return json({recoveryVerified:result},200);}catch{return json({error:'unavailable'},503);}
}
