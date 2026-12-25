import {timingSafeEqual} from 'node:crypto';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';
import {temporaryFreezeAllowed} from '../core/scripts/migration-freeze-scope.mjs';
import {migrationConfig,migrateCatalogOnce,confirmCanonicalFreeze} from './catalog-migration-once.mjs';
export const migrationStatusPath='/api/_dyad-migration/status';
export const migrationSourceStatusPath='/api/_dyad-migration/source-status';
const headers={'cache-control':'no-store, private','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const hidden=()=>new Response(null,{status:404,headers});
const reply=(verified,code)=>Response.json({verified,code},{status:verified?200:503,headers});
const hex64=/^[a-f0-9]{64}$/;
// Safe enumerations only. Never include provider error text, Blob paths, hashes,
// ETags, record fields, HTTP response bodies, identities or credentials.
function failureCode(phase,error){
 const m=error?.message;
 if(m==='migration-source-missing')return 'source-missing';
 if(m==='migration-source-changed')return 'source-changed';
 if(m==='migration-target-missing')return 'target-missing';
 if(m==='migration-target-not-identical')return 'target-mismatch';
 if(m==='migration-etag-disagreement')return phase.startsWith('source')?'source-etag':'target-etag';
 if(m==='migration-size')return phase.startsWith('source')?'source-size':'target-size';
 if(m==='migration-blob-url'||m==='migration-blob-path')return phase.startsWith('source')?'source-private-path':'target-private-path';
 return ({identity:'identity-unavailable','freeze-proof':'freeze-proof','source-read':'source-read','source-schema':'source-schema','source-marker':'source-etag','source-stability':'source-read','target-read':'target-read','target-validate':'target-mismatch','target-missing':'target-missing'})[phase]??'unknown';
}
function armed(env,now){
 const from=Number(env.DYAD_CATALOG_MIGRATION_NOT_BEFORE_MS),until=Number(env.DYAD_CATALOG_MIGRATION_UNTIL_MS);
 return env.DYAD_CATALOG_MIGRATION_ARMED==='1'&&Number.isSafeInteger(from)&&Number.isSafeInteger(until)&&until>from&&until-from<=1_800_000&&now>=from&&now<until;
}

export async function migrationStatus(req,{env=process.env,getOidc,sdk,confirmFrozen=confirmCanonicalFreeze,now=Date.now}){
 const u=new URL(req.url),token=env.DYAD_CATALOG_MIGRATION_STATUS_TOKEN,auth=req.headers.get('authorization')??'';
 if(u.origin!==canonicalPreprod||![migrationStatusPath,migrationSourceStatusPath].includes(u.pathname)||u.search||req.method!=='GET'||req.headers.has('origin')||
    !hex64.test(token??'')||!/^Bearer [a-f0-9]{64}$/.test(auth)||
    Object.entries(env).some(([name,value])=>name!=='DYAD_CATALOG_MIGRATION_STATUS_TOKEN'&&value===token)||
    !timingSafeEqual(Buffer.from(auth.slice(7),'hex'),Buffer.from(token,'hex')))return hidden();
 if(!temporaryFreezeAllowed(env,u.origin)||!armed(env,now()))return hidden();
 const sourceOnly=u.pathname===migrationSourceStatusPath;
 let config;
 try{config=migrationConfig(env,now());}catch{return reply(false,'configuration-invalid');}
 let phase='identity';
 try{
  // Read-only adapter deliberately has no put, list, copy or delete methods.
  const readOnlySdk={get:(...a)=>sdk.get(...a),head:(...a)=>sdk.head(...a)};
  await migrateCatalogOnce({sdk:readOnlySdk,oidcToken:await getOidc(),config,confirmFrozen,now,readOnly:true,sourceOnly,onStage:value=>{phase=value;}});
  return reply(true,sourceOnly?'source-ready':'verified');
 }catch(error){return reply(false,failureCode(phase,error));}
}
