// Temporary private freeze-release migration, not an HTTP API.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
import {canonicalWriteETag} from '../core/scripts/blob-cas.mjs';
import {canonicalPreprod,legacyCatalogPath,normalPeriodMs,requireMonthlyCatalog} from '../core/scripts/autopay-scope.mjs';
import {temporaryFreezeAllowed} from '../core/scripts/migration-freeze-scope.mjs';
const maxBytes=196608;
const namespacePattern=/^[a-f0-9]{32}$/;
const storeId=value=>/^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(value??'')?value.replace(/^store_/,''):null;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const fail=code=>{throw Error(code);};

export function migrationConfig(env=process.env,now=Date.now()){
  const ns=env.DYAD_CATALOG_MIGRATION_TARGET_NAMESPACE;
  const from=Number(env.DYAD_CATALOG_MIGRATION_NOT_BEFORE_MS),until=Number(env.DYAD_CATALOG_MIGRATION_UNTIL_MS);
  const frozenSince=Number(env.DYAD_CATALOG_MIGRATION_FROZEN_SINCE_MS);
  const id=storeId(env.DYAD_CATALOG_STORE_ID),deployment=env.VERCEL_DEPLOYMENT_ID;
  const forbidden=[env.BLOB_STORE_ID,env.DYAD_GATE_PUBLIC_STORE_ID,env.DYAD_GATE_PREVIEW_STORE_ID,env.DYAD_EVERGREEN_PREVIEW_STORE_ID].map(storeId);
  if(env.DYAD_CATALOG_MIGRATION_ARMED!=='1'||!temporaryFreezeAllowed(env,canonicalPreprod)||env.BLOB_READ_WRITE_TOKEN||
    !namespacePattern.test(ns??'')||!id||forbidden.includes(id)||!/^dpl_[A-Za-z0-9]+$/.test(deployment??'')||
    !Number.isSafeInteger(frozenSince)||frozenSince<=0||!Number.isSafeInteger(from)||frozenSince>from-300_000||!Number.isSafeInteger(until)||until<=from||until-from>1_800_000||now<from||now>=until)
    fail('migration-not-armed');
  return {namespace:ns,storeId:id,deployment,from,until};
}

export async function confirmCanonicalFreeze(deployment,fetcher=fetch){
  // Intentionally malformed challenge: neither old nor new handler can write.
  // The temporary freeze build must include the deployment-ID response header.
  const r=await fetcher(canonicalPreprod+'/api/v2/evergreen/challenge',{
    method:'POST',headers:{origin:canonicalPreprod,'content-type':'application/json','x-dyad-freeze-probe':'1'},body:'{}',
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
  if(r.status!==503||r.redirected||r.headers.get('x-dyad-freeze-deployment')!==deployment)return false;
  const text=await r.text();if(text.length>256)return false;
  try{return JSON.parse(text)?.code==='maintenance';}catch{return false;}
}

async function readStable(sdk,connection,path){
  const raw=await sdk.get(path,{...connection,useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:AbortSignal.timeout(6000)});
  if(raw===null)return null;
  if(raw?.statusCode!==200||!raw.stream||!raw.blob?.etag||typeof raw.blob.url!=='string')fail('migration-read');
  const u=new URL(raw.blob.url);
  if(u.protocol!=='https:'||!u.hostname.endsWith('.private.blob.vercel-storage.com')||u.pathname!=='/'+path||u.username||u.password||u.port||u.search||u.hash)fail('migration-blob-url');
  if(raw.blob.pathname!==undefined&&raw.blob.pathname!==path)fail('migration-blob-path');
  const reader=raw.stream.getReader(),chunks=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)fail('migration-size');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const bytes=Buffer.concat(chunks);
  const metadata=await sdk.head(raw.blob.url,{...connection,abortSignal:AbortSignal.timeout(6000)});
  const etag=canonicalWriteETag(raw.blob.etag,metadata?.etag);
  if(!etag)fail('migration-etag-disagreement');
  return {bytes,etag,sha256:digest(bytes)};
}
const same=(a,b)=>a&&b&&a.etag===b.etag&&a.sha256===b.sha256&&a.bytes.equals(b.bytes);
function parse(bytes){
  try{return checkEvergreenState(JSON.parse(bytes.toString('utf8')));}catch{fail('migration-schema');}
}

export async function migrateCatalogOnce({sdk,oidcToken,config,confirmFrozen,now=Date.now,readOnly=false,sourceOnly=false,onStage=()=>{}}){
  if(sourceOnly&&!readOnly)fail('migration-source-proof-readonly');
  onStage('identity');
  // Caller supplies the current runtime OIDC token, never logs or returns it.
  if(typeof oidcToken!=='string'||!oidcToken||!namespacePattern.test(config?.namespace??'')||!storeId(config?.storeId))fail('migration-connection');
  const connection={access:'private',storeId:config.storeId,oidcToken};
  const sourcePath=legacyCatalogPath,targetPath='dyad-evergreen-autopay-production/'+config.namespace+'/catalog-v1.json';
  async function gate(){onStage('freeze-proof');if(now()<config.from||now()>=config.until||!await confirmFrozen(config.deployment)||now()<config.from||now()>=config.until)fail('migration-freeze-not-proved');}
  await gate();
  onStage('source-read');
  const original=await readStable(sdk,connection,sourcePath);
  if(!original)fail('migration-source-missing');
  onStage('source-schema');
  const state=parse(original.bytes);
  // Legacy public version had no recurring vaults. Unexpected rows require human review;
  // never infer that a staged or other-policy vault is safe to copy into production.
  if(Object.hasOwn(state,'releaseMigration')||(state.autopayVaults??[]).length!==0)fail('migration-source-unexpected');
  const marker={version:1,network:'preprod',namespace:config.namespace,periodMs:normalPeriodMs,sourcePath,sourceSha256:original.sha256,sourceETag:original.etag};
  const migrated={...state,releaseMigration:marker};
  const scope={migrated:true,memberFee:true,namespace:config.namespace};
  onStage('source-marker');
  requireMonthlyCatalog(checkEvergreenState(migrated),scope);
  onStage('source-schema');
  const expected=Buffer.from(JSON.stringify(migrated));
  const pending=(state.payments??[]).filter(row=>row.confirmedAt===undefined).length;
  if(expected.length+pending*190>maxBytes)fail('migration-size');
  if(sourceOnly){
    onStage('source-stability');
    if(!same(original,await readStable(sdk,connection,sourcePath)))fail('migration-source-changed');
    await gate();
    return {result:'source-ready'};
  }
  onStage('target-read');
  let target=await readStable(sdk,connection,targetPath),created=false;
  // Check source twice and prove that canonical routing is still frozen before writing.
  onStage('source-stability');
  if(!same(original,await readStable(sdk,connection,sourcePath)))fail('migration-source-changed');
  await gate();
  if(target===null){
    onStage('target-missing');
    if(readOnly)fail('migration-target-missing');
    if(now()+6000>=config.until)fail('migration-window-too-short');
    // No source write or deletion is ever made. A concurrent/ambiguous result
    // aborts this invocation; a later manually invoked readback can verify it.
    await sdk.put(targetPath,expected,{...connection,allowOverwrite:false,addRandomSuffix:false,contentType:'application/json',abortSignal:AbortSignal.timeout(6000)});
    created=true;
  }
  onStage('target-read');
  target=await readStable(sdk,connection,targetPath);
  onStage('target-validate');
  if(!target||!target.bytes.equals(expected))fail('migration-target-not-identical');
  const parsed=requireMonthlyCatalog(parse(target.bytes),scope);
  const {releaseMigration,...preserved}=parsed;
  if(!isDeepStrictEqual(releaseMigration,marker)||!isDeepStrictEqual(preserved,state))fail('migration-target-not-identical');
  onStage('source-stability');
  if(!same(original,await readStable(sdk,connection,sourcePath)))fail('migration-source-changed');
  await gate();
  // Private operator evidence only. Never return user records or addresses.
  return {result:created?'copied':'existing-identical',sourceSha256:original.sha256,sourceETag:original.etag,
    targetSha256:target.sha256,targetETag:target.etag,namespace:config.namespace,
    merchantCount:state.shops.length,nonceCount:state.consumed.length,joinCount:(state.joins??[]).length,
    pendingPayCount:pending,paymentCount:(state.payments??[]).length,sessionCount:(state.paySessions??[]).length};
}
