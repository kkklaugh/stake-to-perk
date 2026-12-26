// Server-only public beta readiness gate. No public key, worker endpoint or
// old-writer cutover proof is approved in this source-only candidate.
import {payWalletPublicOrigin,reviewedPublicPayWalletPin,validReviewedPublicPayWalletPin} from './pay-wallet-v3-pins.mjs';
export const reviewedPublicPayWalletCutover=null;
const hex=(n,v)=>typeof v==='string'&&new RegExp('^[0-9a-f]{'+n+'}$').test(v);
const int=v=>Number.isSafeInteger(v)&&v>=0;
const uuid=v=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const own=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
const retiredWriterProof=v=>typeof v==='string'&&/^[a-zA-Z0-9_-]{8,120}$/.test(v);
const strongETag=v=>typeof v==='string'&&v.length>0&&v.length<=256&&!/^[Ww]\//.test(v)&&(/^"[!#-~]+"$/.test(v)||/^[A-Za-z0-9._:-]+$/.test(v));
const cutoverFields=['version','network','namespace','previousNamespace','mode','sourceSha256','sourceETag','retiredWriterProof'];
export function validPublicPayWalletCutover(cutover,namespace){
 return own(cutover,cutoverFields)&&cutover.version===1&&cutover.network==='preprod'&&cutover.namespace===namespace&&
  hex(32,namespace)&&hex(32,cutover.previousNamespace)&&['canonical-drained','isolated-namespace'].includes(cutover.mode)&&
  (cutover.mode==='canonical-drained'?cutover.previousNamespace===namespace:cutover.previousNamespace!==namespace)&&
  hex(64,cutover.sourceSha256)&&strongETag(cutover.sourceETag)&&retiredWriterProof(cutover.retiredWriterProof);
}
export function hasReviewedPublicPayWalletCutover(state,scope){
 const expected=scope?.walletV3?.cutover,actual=state?.payWalletV3Release;
 return validPublicPayWalletCutover(expected,scope?.namespace)&&validPublicPayWalletCutover(actual,scope?.namespace)&&
  cutoverFields.every(k=>actual[k]===expected[k]);
}
// This marker records the separately reviewed old-writer fencing proof; it
// does not itself fence immutable deployments. A future cutover must preserve
// complete migrated catalog state and prove prior writer cannot write.
export function validPublicPayWalletCapabilities(env){
 const keeper=env.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN,health=env.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN;
 if(!hex(64,keeper)||!hex(64,health)||keeper===health)return false;
 const forbidden=['DYAD_EVERGREEN_SECRET','DYAD_EVERGREEN_PREVIEW_SECRET','DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET',
  'DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET','DYAD_CATALOG_SIGNING_SECRET','DYAD_AUTOPAY_KEEPER_TOKEN',
  'DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN','DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN','DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN',
  'DYAD_AUTOPAY_HEALTH_TOKEN','DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN','DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN','DYAD_PAY_WALLET_V3_PREVIEW_SECRET'];
 return forbidden.every(k=>env[k]!==keeper&&env[k]!==health);
}
export function publicPayWalletScope(env,origin,namespace,releaseMode,pin=reviewedPublicPayWalletPin,cutover=reviewedPublicPayWalletCutover){
 if(env.VERCEL_ENV!=='production'||env.VERCEL_GIT_COMMIT_REF!=='main'||origin!==payWalletPublicOrigin||
    !['monthly','maintenance'].includes(releaseMode)||!hex(32,namespace)||!validReviewedPublicPayWalletPin(pin))return null;
 const matched=hex(56,env.DYAD_AUTOPAY_KEEPER_PAYMENT)&&env.DYAD_AUTOPAY_KEEPER_PAYMENT!==pin.keeperPayment&&env.DYAD_PAY_WALLET_V3_PUBLIC_ORIGIN===payWalletPublicOrigin&&
  env.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_PAYMENT===pin.keeperPayment&&env.DYAD_PAY_WALLET_V3_PUBLIC_POLICY===pin.policy&&
  env.DYAD_PAY_WALLET_V3_PUBLIC_SCRIPT_ADDRESS===pin.scriptAddress&&env.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_ENDPOINT===pin.healthEndpoint;
 const uiEnabled=matched&&env.DYAD_PAY_WALLET_V3_PUBLIC_UI==='1';
 // A reviewed static pin remains usable for historical accounting and owner
 // exits even if flags/env are paused or malformed. No new UI/work in that case.
 const approvedCutover=validPublicPayWalletCutover(cutover,namespace)?cutover:null;
 const active=releaseMode==='monthly'&&uiEnabled&&!!approvedCutover;
 return {mode:'public',pin,cutover:approvedCutover,matched,uiEnabled,
  writesRequested:active&&env.DYAD_PAY_WALLET_V3_PUBLIC_WRITES==='1',
  chargesRequested:active&&env.DYAD_PAY_WALLET_V3_PUBLIC_CHARGES==='1',
  writesEnabled:false,chargesEnabled:false};
}
const fields=['version','network','scheme','mode','policy','scriptAddress','keeperPayment','periodMs','namespace','journalNamespace','deploymentSha','healthy','funded','feeBudgetReady','submitEnabled','journalReady','backupReady','submitUntil','observedAt','fence','journalVersion','status','intent'];
const phases=new Set(['prepared','signed','reserved','archived']);
function validIntent(i){return own(i,['walletId','txHash','sourceVaultRef','shop','nonce','revision','baseReadyJournalVersion','phase'])&&
 hex(64,i.walletId)&&hex(64,i.txHash)&&own(i.sourceVaultRef,['txHash','outputIndex'])&&hex(64,i.sourceVaultRef.txHash)&&int(i.sourceVaultRef.outputIndex)&&
 hex(32,i.shop)&&typeof i.nonce==='string'&&/^\d+$/.test(i.nonce)&&BigInt(i.nonce)<9007199254740991n&&hex(64,i.revision)&&uuid(i.baseReadyJournalVersion)&&phases.has(i.phase);}
export function validatePublicPayWalletHealth(h,{pin,namespace,journalNamespace,deploymentSha,now=Date.now()}){
 if(!validReviewedPublicPayWalletPin(pin)||!own(h,fields)||h.version!==1||h.network!=='preprod'||h.scheme!=='dyad-pay-wallet-v3'||h.mode!=='public'||
 h.policy!==pin.policy||h.scriptAddress!==pin.scriptAddress||h.keeperPayment!==pin.keeperPayment||h.periodMs!==2592000000||
 !hex(32,namespace)||!hex(32,journalNamespace)||namespace===journalNamespace||h.namespace!==namespace||h.journalNamespace!==journalNamespace||
 !hex(40,deploymentSha)||h.deploymentSha!==deploymentSha||!int(h.observedAt)||!int(h.submitUntil)||!int(h.fence)||h.fence<1||!uuid(h.journalVersion)||
 h.observedAt>now+5000||now-h.observedAt>(h.status==='processing-known'?120_000:45*60_000)||h.submitUntil<=now||
 !['ready','processing-known','unknown','paused','unhealthy'].includes(h.status)||
 !['healthy','funded','feeBudgetReady','submitEnabled','journalReady','backupReady'].every(k=>typeof h[k]==='boolean')||
 (h.status==='processing-known'?(!validIntent(h.intent)||h.journalVersion===h.intent.baseReadyJournalVersion):h.intent!==null))return null;
 if(!['healthy','funded','feeBudgetReady','submitEnabled','journalReady','backupReady'].every(k=>h[k]===true))return null;
 if(h.status==='ready'&&h.submitUntil<=now+5*60_000)return null;
 if(!['ready','processing-known'].includes(h.status))return null;
 return h;
}
export function publicHealthFence(h){return {fence:h.fence,deploymentSha:h.deploymentSha,namespace:h.namespace,journalNamespace:h.journalNamespace,submitUntil:h.submitUntil,readyJournalVersion:h.status==='processing-known'?h.intent.baseReadyJournalVersion:h.journalVersion};}
export function samePublicHealthFence(a,b){const keys=['fence','deploymentSha','namespace','journalNamespace','submitUntil','readyJournalVersion'];return own(a,keys)&&own(b,keys)&&keys.every(k=>a[k]===b[k]);}
export function exactPublicHealthIntent(h,claim,phase){
 if(h?.status!=='processing-known'||!validIntent(h.intent)||!claim?.preview||!int(claim.expires)||h.observedAt<claim.expires-120_000-5000||!samePublicHealthFence(claim.publicHealth,publicHealthFence(h)))return false;
 const i=h.intent,allowed=phase==='before-sign'?['prepared','signed']:phase==='assemble'?['signed','reserved','archived']:phase==='before-submit'?['archived']:[];
 return i.walletId===claim.walletId&&i.txHash===claim.preview.txHash&&i.sourceVaultRef.txHash===claim.fromTx&&i.sourceVaultRef.outputIndex===claim.fromIndex&&
  i.shop===claim.shop&&i.nonce===claim.nonce&&i.revision===claim.revision&&allowed.includes(i.phase);
}
export function createPublicPayWalletHealth({pin,endpoint,token,namespace,journalNamespace,deploymentSha,fetcher=fetch,clock=Date.now}={}){
 if(!validReviewedPublicPayWalletPin(pin)||endpoint!==pin.healthEndpoint||!hex(64,token)||!hex(32,namespace)||!hex(32,journalNamespace)||
 namespace===journalNamespace||!hex(40,deploymentSha))return null;
 return {async read(){
  try{
   const res=await fetcher(endpoint,{method:'GET',redirect:'error',cache:'no-store',headers:{'x-dyad-keeper-health-token':token,accept:'application/json'},signal:AbortSignal.timeout(6000)});
   if(!res.ok||res.redirected||!res.headers.get('content-type')?.includes('application/json'))return null;
   const raw=await res.text();if(raw.length>4096)return null;const body=JSON.parse(raw);if(!own(body,['health']))return null;
   return validatePublicPayWalletHealth(body.health,{pin,namespace,journalNamespace,deploymentSha,now:clock()});
  }catch{return null;}
 }};
}
