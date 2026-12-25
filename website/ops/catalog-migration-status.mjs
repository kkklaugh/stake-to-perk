import {timingSafeEqual} from 'node:crypto';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';
import {migrationConfig,migrateCatalogOnce,confirmCanonicalFreeze} from './catalog-migration-once.mjs';
export const migrationStatusPath='/api/_dyad-migration/status';
const headers={'cache-control':'no-store, private','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const hidden=()=>new Response(null,{status:404,headers});
const reply=verified=>Response.json({verified},{status:verified?200:503,headers});
const hex64=/^[a-f0-9]{64}$/;

export async function migrationStatus(req,{env=process.env,getOidc,sdk,confirmFrozen=confirmCanonicalFreeze,now=Date.now}){
 const u=new URL(req.url),token=env.DYAD_CATALOG_MIGRATION_STATUS_TOKEN,auth=req.headers.get('authorization')??'';
 if(u.origin!==canonicalPreprod||u.pathname!==migrationStatusPath||u.search||req.method!=='GET'||req.headers.has('origin')||
    !hex64.test(token??'')||!/^Bearer [a-f0-9]{64}$/.test(auth)||
    Object.entries(env).some(([name,value])=>name!=='DYAD_CATALOG_MIGRATION_STATUS_TOKEN'&&value===token)||
    !timingSafeEqual(Buffer.from(auth.slice(7),'hex'),Buffer.from(token,'hex')))return hidden();
 let config;
 try{config=migrationConfig(env,now());}catch{return hidden();}
 try{
  // Read-only adapter deliberately has no put, list, copy or delete methods.
  const readOnlySdk={get:(...a)=>sdk.get(...a),head:(...a)=>sdk.head(...a)};
  await migrateCatalogOnce({sdk:readOnlySdk,oidcToken:await getOidc(),config,confirmFrozen,now,readOnly:true});
  return reply(true);
 }catch{return reply(false);}
}
