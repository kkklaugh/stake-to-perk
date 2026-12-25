import {migrationConfig,migrateCatalogOnce,confirmCanonicalFreeze} from './catalog-migration-once.mjs';

// No user input, no network use for inactive/wrong-name jobs, no raw error logs.
// After success subsequent invocations read back exact bytes without writes.
export async function runPrivateMigration({metadata,env=process.env,getOidc,sdk,confirmFrozen=confirmCanonicalFreeze,now=Date.now,report=console.info}){
 if(metadata?.name!=='dyad-catalog-migrate-once')throw Error('migration-schedule');
 let config;
 try{config=migrationConfig(env,now());}catch{return 'not-armed';}
 try{
  const oidcToken=await getOidc();
  const evidence=await migrateCatalogOnce({sdk,oidcToken,config,confirmFrozen,now});
  report(JSON.stringify({verified:true}));
  return evidence.result;
 }catch{throw Error('migration-failed-closed');}
}
