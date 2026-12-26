import pg from 'pg';
import {getVercelOidcToken} from '@vercel/oidc';
import {nativePin,signerStageAllowed} from './pins.mjs';
import {nativeDbConfig,scopedPool} from './db-config.mjs';
import {nativeHttp} from './http.mjs';
import {nativeStore} from './store.mjs';
import {nativeChainRead} from './chain-read.mjs';
import {nativePasskeyStore} from './passkey-store.mjs';
import {nativePasskeyManagementStore,authorizePasskeyJournal} from './passkey-management-store.mjs';
// The candidate cannot be activated by environment variables alone.
const approvedSignerOrigin=nativePin.signer, approvedParentOrigin=nativePin.parent;
let cached=null;
export function nativeRuntime(env=process.env){
 if(!signerStageAllowed(env))return null;
 if(cached)return cached;
 const pool=scopedPool(new pg.Pool(nativeDbConfig(env,nativePin)));
 const merchantTerms=async()=>{
  const token=await getVercelOidcToken();if(!token)throw Error('native-trusted-source-unavailable');
  const r=await fetch(approvedParentOrigin+'/api/v2/evergreen/native-terms',{method:'GET',cache:'no-store',credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000),headers:{'x-vercel-trusted-oidc-idp-token':token,'x-dyad-native-terms-token':env.DYAD_NATIVE_TERMS_SHARED_SECRET}});
  if(!r.ok)throw Error('native-terms-unavailable');
  const data=await r.json();if(!Array.isArray(data.listings)||data.listings.length>80||data.network!=='preprod')throw Error('native-terms-invalid');
  return {listings:data.listings};
 };
 const management=env.DYAD_NATIVE_PASSKEYS_ENABLED==='1'&&env.DYAD_NATIVE_PASSKEY_RECOVERY_MANAGEMENT_ENABLED==='1';
 return cached=nativeHttp({origin:approvedSignerOrigin,clientId:env.DYAD_NATIVE_GOOGLE_CLIENT_ID,clientSecret:env.DYAD_NATIVE_GOOGLE_CLIENT_SECRET,store:nativeStore(pool),merchantTerms,chainRead:nativeChainRead({merchantTerms}),transactionsEnabled:false,signingEnabled:management&&env.DYAD_NATIVE_SIGNING_ENABLED==='1',passkeysEnabled:env.DYAD_NATIVE_PASSKEYS_ENABLED==='1',passkeyStore:env.DYAD_NATIVE_PASSKEYS_ENABLED==='1'?nativePasskeyStore(pool,{management}):undefined,managementStore:management?nativePasskeyManagementStore(pool):undefined,authorizePasskeyJournal:management?authorizePasskeyJournal:undefined});
}
