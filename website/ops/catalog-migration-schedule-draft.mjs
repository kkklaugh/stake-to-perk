// DRAFT ONLY: not under api/ and not configured as a route or schedule.
// Wire into one temporary production freeze build only after operator approval.
import {handleSchedule} from '@vercel/schedules';
import {getVercelOidcToken} from '@vercel/oidc';
import * as sdk from '@vercel/blob';
import {migrationConfig,migrateCatalogOnce,confirmCanonicalFreeze} from './catalog-migration-once.mjs';
export const POST=handleSchedule(async metadata=>{
 if(metadata.name!=='dyad-catalog-migrate-once')throw Error('migration-schedule');
 try{
   const config=migrationConfig();
   const oidcToken=await getVercelOidcToken();
   const evidence=await migrateCatalogOnce({sdk,oidcToken,config,confirmFrozen:confirmCanonicalFreeze});
   // Private operator log, counts/hash/ETag only. Never print source bytes,
   // parsed records, OIDC token, Blob URL, merchant or member addresses.
   console.info(JSON.stringify(evidence));
 }catch{throw Error('migration-failed-closed');}
});
