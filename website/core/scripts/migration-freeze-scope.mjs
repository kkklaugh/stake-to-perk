import {canonicalPreprod,legacyCatalogPath} from './autopay-scope.mjs';

// Only this explicitly reviewed TEMPORARY source branch can carry a production
// migration schedule. The normal app does not contain this file. Never fake
// the Vercel Git ref; operator pins the exact reviewed deployment commit SHA.
export const migrationFreezeRef='review/member-fee-freeze-root-schedule-20261226';
const off=value=>value===undefined||value===''||value==='0';
const sha40=/^[a-f0-9]{40}$/;
export function temporaryFreezeAllowed(env,origin){
 return env.VERCEL_ENV==='production'&&origin===canonicalPreprod&&
   env.VERCEL_GIT_COMMIT_REF===migrationFreezeRef&&sha40.test(env.VERCEL_GIT_COMMIT_SHA??'')&&
   env.VERCEL_GIT_COMMIT_SHA===env.DYAD_CATALOG_MIGRATION_DEPLOYMENT_SHA&&
   env.DYAD_AUTOPAY_RELEASE_MODE==='freeze'&&!env.DYAD_AUTOPAY_CATALOG_NAMESPACE&&
   off(env.DYAD_AUTOPAY_ENABLED)&&off(env.DYAD_AUTOPAY_ENROLLMENT)&&off(env.DYAD_AUTOPAY_TEST_PERIOD);
}
const denied={allowed:false,path:null,enabled:false,periodMs:null,readOnly:true,enrollment:false,migrated:false};
export function temporaryEvergreenScope(env,origin){
 if(!temporaryFreezeAllowed(env,origin))return denied;
 return {allowed:true,path:legacyCatalogPath,enabled:false,periodMs:null,readOnly:true,enrollment:false,migrated:false};
}
