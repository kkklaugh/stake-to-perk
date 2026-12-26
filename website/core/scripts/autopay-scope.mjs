import {payWalletPreviewOrigin,payWalletPublicOrigin,reviewedPublicPayWalletPin} from './pay-wallet-v3-pins.mjs';
import {exactNativeParentStage} from './native-terms-scope.mjs';
import {publicPayWalletScope,reviewedPublicPayWalletCutover} from './pay-wallet-v3-public.mjs';
export {payWalletPreviewOrigin};
export const memberFeePreviewOrigin='https://stake-to-perk-preprod-git-staging-member-fee-uni-ser-vity.vercel.app';
export const canonicalPreprod=payWalletPublicOrigin;
export const legacyCatalogPath='dyad-evergreen-preprod/catalog-v1.json';
export const normalPeriodMs=2_592_000_000;
export const testPeriodMs=300_000;
const namespacePattern=/^[a-f0-9]{32}$/;
const denied={allowed:false,path:null,enabled:false,periodMs:null,readOnly:true,enrollment:false,migrated:false};
const result=(path,options={})=>({allowed:true,path,enabled:false,periodMs:null,readOnly:false,enrollment:false,migrated:false,...options});

// Every public reader and writer selects the same namespace. No production
// fallback once monthly release is configured. Preview retains its old behavior.
export function evergreenAutopayScope(env,origin,reviewedPin=reviewedPublicPayWalletPin,reviewedCutover=reviewedPublicPayWalletCutover) {
 const preview=env.VERCEL_ENV==='preview',stage=preview&&env.VERCEL_GIT_COMMIT_REF==='staging';
 const ns=env.DYAD_AUTOPAY_CATALOG_NAMESPACE;
 const enabled=env.DYAD_AUTOPAY_ENABLED==='1',test=env.DYAD_AUTOPAY_TEST_PERIOD==='1';
 if(env.VERCEL_ENV==='production'){
  if(origin!==canonicalPreprod||env.VERCEL_GIT_COMMIT_REF!=='main'||test) return denied;
  const mode=env.DYAD_AUTOPAY_RELEASE_MODE;
  if(mode==='freeze'&&!ns&&!enabled)
   return result(legacyCatalogPath,{readOnly:true});
  if(!['monthly','maintenance'].includes(mode)||!enabled||!namespacePattern.test(ns??''))return denied;
  const path='dyad-evergreen-autopay-production/'+ns+'/catalog-v1.json';
  const walletV3=publicPayWalletScope(env,origin,ns,mode,reviewedPin,reviewedCutover);
  return result(path,{enabled:true,periodMs:normalPeriodMs,migrated:true,memberFee:true,namespace:ns,
   enrollment:mode==='monthly'&&env.DYAD_AUTOPAY_ENROLLMENT==='1'&&!walletV3?.uiEnabled,...(walletV3?{walletV3}:{})});
 }
 if(!preview||origin===canonicalPreprod||env.DYAD_AUTOPAY_RELEASE_MODE)return denied;
 if(env.VERCEL_GIT_COMMIT_REF==='staging-pay-wallet-v3'){
  if(!enabled||env.DYAD_AUTOPAY_TEST_PERIOD!=='0'||!namespacePattern.test(ns??'')||
     origin!==payWalletPreviewOrigin||origin!==env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN||
     env.DYAD_AUTOPAY_ENROLLMENT!=='0')return denied;
  // A separately provisioned, isolated Preview path. Never reuse the living
  // V2 catalog or enable the Public/Production worker from this beta.
  const uiEnabled=env.DYAD_PAY_WALLET_V3_UI==='1';
  return result('dyad-evergreen-pay-wallet-v3-preview/'+ns+'/catalog-v1.json',{
    enabled:true,periodMs:normalPeriodMs,namespace:ns,memberFee:true,enrollment:false,
    walletV3:{mode:'preview',uiEnabled,writesEnabled:uiEnabled&&env.DYAD_PAY_WALLET_V3_WRITES==='1',
      chargesEnabled:uiEnabled&&env.DYAD_PAY_WALLET_V3_CHARGES==='1',walletPreparationRecovery:true,walletPreparationEnabled:uiEnabled&&env.DYAD_PAY_WALLET_V3_WRITES==='1'&&exactNativeParentStage(env,origin)&&env.DYAD_NATIVE_WALLET_PREPARATION_ENABLED==='1'}
  });
 }
 if(env.VERCEL_GIT_COMMIT_REF==='staging-member-fee'){
  if(!enabled||env.DYAD_AUTOPAY_TEST_PERIOD!=='0'||!namespacePattern.test(ns??'')||
     origin!==memberFeePreviewOrigin||origin!==env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_ORIGIN)return denied;
  return result('dyad-evergreen-autopay-staging-member-fee/'+ns+'/catalog-v1.json',
    {enabled:true,periodMs:normalPeriodMs,namespace:ns,memberFee:true,enrollment:env.DYAD_AUTOPAY_ENROLLMENT==='1'});
 }
 if(env.VERCEL_GIT_COMMIT_REF==='staging-normal'){
  if(!enabled||env.DYAD_AUTOPAY_TEST_PERIOD!=='0'||!namespacePattern.test(ns??'')||
     !origin||origin!==env.DYAD_AUTOPAY_NORMAL_PREVIEW_ORIGIN||
     !/^https:\/\/[a-z0-9-]+\.vercel\.app$/.test(origin))return denied;
  return result('dyad-evergreen-autopay-staging-normal/'+ns+'/catalog-v1.json',
    {enabled:true,periodMs:normalPeriodMs,namespace:ns,enrollment:env.DYAD_AUTOPAY_ENROLLMENT==='1'});
 }
 if(env.DYAD_AUTOPAY_ENROLLMENT)return denied;
 const isolated=stage&&namespacePattern.test(ns??'');
 if((ns&&!isolated)||(enabled&&(!isolated||!test)))return denied;
 return result(isolated?'dyad-evergreen-autopay-staging/'+ns+'/catalog-v1.json':legacyCatalogPath,
  {enabled:enabled&&isolated&&test,periodMs:enabled&&isolated&&test?testPeriodMs:null,enrollment:enabled&&isolated&&test});
}

// The migrator adds this marker to the exact preserved production catalog.
// Missing catalog MUST NOT bootstrap as an empty public catalog.
// The private Blob SDK may provide a quoted HTTP strong ETag or a bare
// canonical opaque tag. Require one exact non-weak value, not a list/control.
function strongMigrationETag(value) {
 if(typeof value!=='string'||value.length>256||!value||value.startsWith('W/'))return false;
 return /^"[!#-~]+"$/.test(value)||/^[A-Za-z0-9._:-]+$/.test(value);
}
export function requireMonthlyCatalog(state,scope) {
 if(!scope.migrated)return state;
 const m=state?.releaseMigration;
 if(!m||m.version!==1||m.network!=='preprod'||m.namespace!==scope.namespace||
    m.periodMs!==normalPeriodMs||m.sourcePath!==legacyCatalogPath||
    !/^[a-f0-9]{64}$/.test(m.sourceSha256??'')||
    (scope.memberFee===true&&!strongMigrationETag(m.sourceETag))||
    !Array.isArray(state.autopayVaults??[])||
    (state.autopayVaults??[]).some(row=>row.periodMs!==normalPeriodMs))throw Error('monthly-catalog-marker');
 return state;
}

export const heartbeatMaxAgeMs=45*60_000;
export function validKeeperHeartbeat(value){
 if(!value||value.version!==1||value.network!=='preprod'||value.periodMs!==normalPeriodMs||
   !/^[a-f0-9]{56}$/.test(value.policy??'')||!Number.isSafeInteger(value.observedAt)||
   !Number.isSafeInteger(value.submitUntil)||typeof value.funded!=='boolean'||
   typeof value.submitEnabled!=='boolean'||typeof value.healthy!=='boolean'||typeof value.feeBudgetReady!=='boolean'||
   !/^[a-f0-9]{56}$/.test(value.keeperPayment??'')||!namespacePattern.test(value.namespace??'')||
   !namespacePattern.test(value.journalNamespace??'')||!Number.isSafeInteger(value.fence)||value.fence<1)throw Error('keeper-heartbeat');
 return value;
}
export function canOpenWithHeartbeat(heartbeat,scope,terms,now=Date.now(),keeperPayment){
 if(!scope.enrollment||!/^[a-f0-9]{56}$/.test(keeperPayment??''))return false;
 try{
 const h=validKeeperHeartbeat(heartbeat);
 return h.namespace===scope.namespace&&h.policy===terms.policy&&h.periodMs===terms.periodMs&&h.funded&&h.healthy&&h.submitEnabled&&h.feeBudgetReady&&h.keeperPayment===keeperPayment&&
  h.observedAt<=now&&now-h.observedAt<=heartbeatMaxAgeMs&&h.submitUntil>now+5*60_000;
 }catch{return false;}
}
export function freezeReadOnlyRequest(req){
 const path=new URL(req.url).pathname;
 if(req.method==='GET')return path==='/api/v2/evergreen'||path==='/api/v2/evergreen/';
 // Positional reads, existing access checks and revenue queries need no write.
 return req.method==='POST'&&/^\/api\/v2\/evergreen\/(?:position|positions|access-check|merchant-revenue|public-profile)$/.test(path);
}
