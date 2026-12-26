// Synthetic scope/config/health only; no authoritative public pins, no
// external requests, no deployment/config mutation.
import assert from 'node:assert/strict';
import {evergreenAutopayScope,canonicalPreprod,payWalletPreviewOrigin,requireMonthlyCatalog,legacyCatalogPath} from '../core/scripts/autopay-scope.mjs';
import {reviewedPublicPayWalletPin,reviewedPreviewPayWalletPin,validReviewedPublicPayWalletPin,existingPublicV2KeeperPayment} from '../core/scripts/pay-wallet-v3-pins.mjs';
import {reviewedPublicPayWalletCutover,publicPayWalletScope,hasReviewedPublicPayWalletCutover,validPublicPayWalletCutover,validPublicPayWalletCapabilities,createPublicPayWalletHealth,validatePublicPayWalletHealth,publicHealthFence,exactPublicHealthIntent} from '../core/scripts/pay-wallet-v3-public.mjs';
const pin={keeperPayment:'ac'.repeat(28),policy:'bc'.repeat(28),scriptAddress:'addr_test1w'+'q'.repeat(52),healthEndpoint:'https://fixture-v3-public-worker.vercel.app/api/health'};
assert.equal(reviewedPublicPayWalletPin,null);assert.equal(reviewedPublicPayWalletCutover,null);
assert(validReviewedPublicPayWalletPin(pin));assert.equal(validReviewedPublicPayWalletPin({...pin,...reviewedPreviewPayWalletPin}),false);
assert(!validReviewedPublicPayWalletPin({...pin,keeperPayment:existingPublicV2KeeperPayment}));
assert(!validReviewedPublicPayWalletPin({...pin,policy:'314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b'}));
assert(!validReviewedPublicPayWalletPin({...pin,scriptAddress:'addr_test1wqc5mnfs2j0e0hjaj0g4e024jktagf0ucv2wl3qht6rwswcf9gmxx'}));
const namespace='ab'.repeat(16),journalNamespace='cd'.repeat(16),deploymentSha='ee'.repeat(20),prior='12'.repeat(16);
const cutover={version:1,network:'preprod',namespace,previousNamespace:prior,mode:'isolated-namespace',sourceSha256:'01'.repeat(32),sourceETag:'"fixture-etag"',retiredWriterProof:'fixture-proof-id'};
const env={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main',VERCEL_GIT_COMMIT_SHA:deploymentSha,
 DYAD_AUTOPAY_RELEASE_MODE:'monthly',DYAD_AUTOPAY_KEEPER_PAYMENT:existingPublicV2KeeperPayment,DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'0',DYAD_AUTOPAY_ENROLLMENT:'1',DYAD_AUTOPAY_CATALOG_NAMESPACE:namespace,
 DYAD_PAY_WALLET_V3_PUBLIC_ORIGIN:canonicalPreprod,DYAD_PAY_WALLET_V3_PUBLIC_UI:'1',DYAD_PAY_WALLET_V3_PUBLIC_WRITES:'1',DYAD_PAY_WALLET_V3_PUBLIC_CHARGES:'1',
 DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_PAYMENT:pin.keeperPayment,DYAD_PAY_WALLET_V3_PUBLIC_POLICY:pin.policy,DYAD_PAY_WALLET_V3_PUBLIC_SCRIPT_ADDRESS:pin.scriptAddress,DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_ENDPOINT:pin.healthEndpoint};
const tokenEnv={...env,DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN:'ab'.repeat(32),DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN:'cd'.repeat(32)};
assert(validPublicPayWalletCapabilities(tokenEnv));
for(const change of [{DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN:undefined},{DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN:'bad'},
 {DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN:tokenEnv.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN},
 {DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN:tokenEnv.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN},
 {DYAD_AUTOPAY_HEALTH_TOKEN:tokenEnv.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN},
 {DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN:tokenEnv.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN},
 {DYAD_EVERGREEN_SECRET:tokenEnv.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN}])assert(!validPublicPayWalletCapabilities({...tokenEnv,...change}));
const absent=evergreenAutopayScope(env,canonicalPreprod);assert.equal(absent.walletV3,undefined);assert.equal(absent.enrollment,true);
const maintenance=evergreenAutopayScope(env,canonicalPreprod,pin);assert.equal(maintenance.walletV3.uiEnabled,true);assert.equal(maintenance.walletV3.writesRequested,false);assert.equal(maintenance.walletV3.chargesRequested,false);assert.equal(maintenance.enrollment,false);
const approved=evergreenAutopayScope(env,canonicalPreprod,pin,cutover);
assert.equal(approved.path,absent.path);assert.equal(approved.migrated,true);assert.equal(approved.memberFee,true);assert.equal(approved.enrollment,false);
assert.equal(approved.walletV3.uiEnabled,true);assert.equal(approved.walletV3.writesRequested,true);assert.equal(approved.walletV3.chargesRequested,true);
assert.equal(approved.walletV3.writesEnabled,false);assert.equal(approved.walletV3.chargesEnabled,false);
// Combined preparation source must stay dormant even under synthetic future
// public opt-in settings. Public recovery is not delegated to the stage route.
assert.notEqual(approved.walletV3.walletPreparationEnabled,true);
assert.notEqual(approved.walletV3.walletPreparationRecovery,true);

for(const change of [{DYAD_AUTOPAY_KEEPER_PAYMENT:undefined},{DYAD_AUTOPAY_KEEPER_PAYMENT:pin.keeperPayment},{DYAD_PAY_WALLET_V3_PUBLIC_ORIGIN:'https://wrong.vercel.app'},{DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_PAYMENT:reviewedPreviewPayWalletPin.keeperPayment},{DYAD_PAY_WALLET_V3_PUBLIC_POLICY:'cc'.repeat(28)},{DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_ENDPOINT:'https://wrong.vercel.app/api/health'},{DYAD_PAY_WALLET_V3_PUBLIC_UI:'0'}]){
 const s=evergreenAutopayScope({...env,...change},canonicalPreprod,pin,cutover);
 assert.equal(s.walletV3.uiEnabled,false);assert.equal(s.walletV3.writesRequested,false);assert.equal(s.walletV3.chargesRequested,false);assert.equal(s.enrollment,true);
}
const paused=evergreenAutopayScope({...env,DYAD_AUTOPAY_RELEASE_MODE:'maintenance'},canonicalPreprod,pin,cutover);
assert.equal(paused.walletV3.uiEnabled,true);assert.equal(paused.walletV3.writesRequested,false);assert.equal(paused.walletV3.chargesRequested,false);
for(const change of [{VERCEL_GIT_COMMIT_REF:'old-main'},{VERCEL_ENV:'preview'},{DYAD_AUTOPAY_TEST_PERIOD:'1'}])assert.equal(evergreenAutopayScope({...env,...change},canonicalPreprod,pin,cutover).allowed,false);
assert.equal(evergreenAutopayScope(env,'https://old-immutable-deployment.vercel.app',pin,cutover).allowed,false);
const stage=evergreenAutopayScope({...env,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',DYAD_AUTOPAY_RELEASE_MODE:undefined,DYAD_AUTOPAY_ENROLLMENT:'0',DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:payWalletPreviewOrigin,DYAD_PAY_WALLET_V3_UI:'1'},payWalletPreviewOrigin,pin,cutover);
assert.equal(stage.walletV3.mode,'preview');assert.equal(stage.walletV3.walletPreparationEnabled,false);assert.equal(stage.walletV3.walletPreparationRecovery,true);assert.notEqual(stage.path,approved.path);
assert(validPublicPayWalletCutover(cutover,namespace));assert.equal(validPublicPayWalletCutover({...cutover,previousNamespace:namespace},namespace),false);
assert.equal(validPublicPayWalletCutover({...cutover,sourceETag:'W/"weak"'},namespace),false);
const retained={releaseMigration:{version:1,network:'preprod',namespace,periodMs:2592000000,sourcePath:legacyCatalogPath,sourceSha256:'33'.repeat(32),sourceETag:'"existing-original-etag"'},payWalletV3Release:cutover,autopayVaults:[]};
assert.equal(requireMonthlyCatalog(retained,approved),retained);assert(hasReviewedPublicPayWalletCutover(retained,approved));
assert(!hasReviewedPublicPayWalletCutover({...retained,payWalletV3Release:undefined},approved));
assert(!hasReviewedPublicPayWalletCutover({...retained,payWalletV3Release:{...cutover,retiredWriterProof:'wrong-proof'}},approved));
assert(!hasReviewedPublicPayWalletCutover(retained,maintenance));assert.throws(()=>requireMonthlyCatalog({...retained,releaseMigration:undefined},approved));
const readyJournalVersion='11111111-1111-4111-8111-111111111111',currentJournalVersion='22222222-2222-4222-8222-222222222222';
const now=1798182387000,meta={pin,namespace,journalNamespace,deploymentSha,now};
const ready={version:1,network:'preprod',scheme:'dyad-pay-wallet-v3',mode:'public',policy:pin.policy,scriptAddress:pin.scriptAddress,keeperPayment:pin.keeperPayment,periodMs:2592000000,namespace,journalNamespace,deploymentSha,healthy:true,funded:true,feeBudgetReady:true,submitEnabled:true,journalReady:true,backupReady:true,submitUntil:now+600000,observedAt:now,fence:1,journalVersion:readyJournalVersion,status:'ready',intent:null};
assert.equal(validatePublicPayWalletHealth(ready,meta),ready);
for(const patch of [{status:'unknown'},{status:'unhealthy'},{status:'paused'},{healthy:false},{funded:false},{feeBudgetReady:false},{journalReady:false},{backupReady:false},{submitEnabled:false},{observedAt:now-45*60_000-1},{observedAt:now+5001},{submitUntil:now+5*60_000},{deploymentSha:'ab'.repeat(20)},{namespace:prior},{journalNamespace:namespace},{keeperPayment:reviewedPreviewPayWalletPin.keeperPayment},{policy:reviewedPreviewPayWalletPin.policy},{fence:0},{journalVersion:'wrong'},{extra:'unknown'}])assert.equal(validatePublicPayWalletHealth({...ready,...patch},meta),null);
const intent={walletId:'11'.repeat(32),txHash:'22'.repeat(32),sourceVaultRef:{txHash:'33'.repeat(32),outputIndex:0},shop:'44'.repeat(16),nonce:'1',revision:'55'.repeat(32),baseReadyJournalVersion:readyJournalVersion,phase:'prepared'};
const processing={...ready,journalVersion:currentJournalVersion,status:'processing-known',intent};
assert.equal(validatePublicPayWalletHealth(processing,meta),processing);
assert.equal(validatePublicPayWalletHealth({...processing,observedAt:now-120001},meta),null);
assert.equal(validatePublicPayWalletHealth({...processing,intent:{...intent,phase:'unknown'}},meta),null);
assert.equal(validatePublicPayWalletHealth({...processing,journalVersion:readyJournalVersion},meta),null);
assert.equal(validatePublicPayWalletHealth({...processing,intent:{...intent,baseReadyJournalVersion:'wrong'}},meta),null);
const claim={walletId:intent.walletId,preview:{txHash:intent.txHash},fromTx:intent.sourceVaultRef.txHash,fromIndex:0,shop:intent.shop,nonce:intent.nonce,revision:intent.revision,expires:now+120000,publicHealth:publicHealthFence(ready)};
assert(exactPublicHealthIntent(processing,claim,'before-sign'));assert(!exactPublicHealthIntent(processing,claim,'assemble'));assert(!exactPublicHealthIntent(processing,claim,'before-submit'));
assert(exactPublicHealthIntent({...processing,intent:{...intent,phase:'signed'}},claim,'assemble'));
assert(exactPublicHealthIntent({...processing,intent:{...intent,phase:'archived'}},claim,'before-submit'));
assert(!exactPublicHealthIntent({...processing,fence:2},claim,'before-sign'));assert(!exactPublicHealthIntent({...processing,intent:{...intent,baseReadyJournalVersion:'33333333-3333-4333-8333-333333333333'}},claim,'before-sign'));assert(!exactPublicHealthIntent({...processing,intent:{...intent,txHash:'ad'.repeat(32)}},claim,'before-sign'));
assert(!exactPublicHealthIntent(ready,claim,'before-sign'));assert(!exactPublicHealthIntent({...processing,observedAt:now-5001},claim,'before-sign'));
let calls=0;const token='ab'.repeat(32),fetcher=async(url,init)=>{calls++;assert.equal(url,pin.healthEndpoint);assert.equal(init.method,'GET');assert.equal(init.redirect,'error');assert.equal(init.headers['x-dyad-keeper-health-token'],token);return Response.json({health:ready});};
const bridge=createPublicPayWalletHealth({pin,endpoint:pin.healthEndpoint,token,namespace,journalNamespace,deploymentSha,fetcher,clock:()=>now});
assert.deepEqual(await bridge.read(),ready);assert.equal(calls,1);
assert.equal(createPublicPayWalletHealth({pin,endpoint:'https://other.vercel.app/api/health',token,namespace,journalNamespace,deploymentSha,fetcher}),null);
assert.equal(createPublicPayWalletHealth({pin,endpoint:pin.healthEndpoint,token,namespace,journalNamespace:namespace,deploymentSha,fetcher}),null);
assert.equal(calls,1);
const outage=createPublicPayWalletHealth({pin,endpoint:pin.healthEndpoint,token,namespace,journalNamespace,deploymentSha,fetcher:async()=>{throw Error('fixture outage');},clock:()=>now});
assert.equal(await outage.read(),null);
console.log('Public V3 static pin/cutover default disabled, canonical scope, unchanged migrated catalog/legacy enrollment, old host/runtime deny, maintenance, exact fresh health and phase fence checks PASS (no network)');
