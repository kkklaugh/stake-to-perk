import {nativeManualParent,nativeManualOwnerPin,manualHash as hash,manualOwnerScopeCommitment} from './native-manual-owner-wire.mjs';
// Existing stage canonical origin only. Detached static null pin, no env-only
// enable, ordinary stage writes/charges/enrollment must be off.
export function nativeManualScope(env,origin,scope,pin=nativeManualOwnerPin,{statusOnly=false}={}){
 const namespace=env.DYAD_AUTOPAY_CATALOG_NAMESPACE,ownerDigest=env.DYAD_NATIVE_MANUAL_OWNER_DIGEST,salt=env.DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT;
 if(!pin||Object.hasOwn(pin,'namespace')||Object.hasOwn(pin,'ownerDigest')||!hash(pin.ownerScopeCommitment)||! /^[a-f0-9]{32}$/.test(namespace??'')||!hash(ownerDigest)||!hash(salt)||salt===ownerDigest||Object.entries(env).some(([k,v])=>k!=='DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT'&&/^(?:DYAD_|BLOB_)/.test(k)&&v===salt)||manualOwnerScopeCommitment({namespace,ownerDigest,salt})!==pin.ownerScopeCommitment||origin!==nativeManualParent||env.VERCEL_PROJECT_ID!=='prj_EYivUZaVUygMTVNrrihY5OFMLzhj'||env.VERCEL_ENV!=='preview'||env.VERCEL_GIT_COMMIT_REF!=='staging-pay-wallet-v3'||env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN!==origin||(!statusOnly&&env.DYAD_NATIVE_MANUAL_OWNER_ENABLED!=='1')||env.DYAD_PAY_WALLET_V3_WRITES!=='0'||env.DYAD_PAY_WALLET_V3_CHARGES!=='0'||env.DYAD_AUTOPAY_ENROLLMENT!=='0'||scope?.walletV3?.mode!=='preview'||scope.walletV3.writesEnabled||scope.walletV3.chargesEnabled||scope.namespace!==namespace||scope.path!=='dyad-evergreen-pay-wallet-v3-preview/'+namespace+'/catalog-v1.json')return null;
 return Object.freeze({...pin,namespace,ownerDigest});
}
