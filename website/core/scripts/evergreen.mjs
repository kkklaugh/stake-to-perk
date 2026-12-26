import {createNativeManualOwnerApi} from './native-manual-owner.mjs';
import {nativeManualEndpointMode} from './native-manual-owner-endpoint.mjs';
import {manualDigest,manualOwner,manualHash,manualJournalDigest} from './native-manual-owner-wire.mjs';
import {createNativeOwnerTerminal} from './native-owner-terminal.mjs';
import {nativeHandoffScope,nativeHandoffParentIssuer} from './native-handoff.mjs';
import {createNativeHandoffSnapshot} from './native-handoff-snapshot.mjs';
import {timingSafeEqual} from 'node:crypto';
import {nativeTermsStageAccess} from './native-terms-scope.mjs';
import {nativeStakeQuoteScope} from './parent-chain-read.mjs';
import {createWalletPreparationRuntime} from './wallet-preparation-runtime.mjs';
import {createPayWalletChain,payWalletPolicyFor} from './pay-wallet-chain.mjs';
import {reviewedPreviewPayWalletPin} from './pay-wallet-v3-pins.mjs';
import {createPublicPayWalletHealth,hasReviewedPublicPayWalletCutover,validPublicPayWalletCapabilities} from './pay-wallet-v3-public.mjs';
import {payWalletPath} from './pay-wallet-api.mjs';
import {createAutopayChain,memberFeeScheme} from './autopay-chain.mjs';
import {canonicalPreprod,evergreenAutopayScope,requireMonthlyCatalog,canOpenWithHeartbeat,freezeReadOnlyRequest} from './autopay-scope.mjs';
import {createAutopayHealth,createAutopayHealthBridge} from './autopay-health.mjs';
import {parsePartnerConfig,partnerPath} from './partner-api.mjs';
import {getVercelOidcToken} from '@vercel/oidc';
import {verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';
import {privateStore} from './shared-directory.mjs';
import {checkEvergreenState,createEvergreen,emptyEvergreen} from './evergreen-core.mjs';
import {evergreenChain} from './evergreen-chain.mjs';
import {observesStake,walletIdentity} from './evergreen-policy.mjs';

const canonical = canonicalPreprod;
const storeId = value => /^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(value??'') ? value.replace(/^store_/,'') : null;
const unavailable = () => Response.json({code:'directory-unavailable'},{status:503,headers:{'cache-control':'no-store'}});
function unavailableStore(){throw Error('directory-store');}
const keeperToken = /^[a-f0-9]{64}$/;
const disabledStore = {read:unavailableStore,write:unavailableStore};

export async function evergreen(req) {
  const env=process.env;
  const preview=env.VERCEL_ENV==='preview';
  const live=env.VERCEL_ENV==='production';
  const normalPreview=preview&&env.VERCEL_GIT_COMMIT_REF==='staging-normal';
  const v3Preview=preview&&env.VERCEL_GIT_COMMIT_REF==='staging-pay-wallet-v3';
  const feePreview=preview&&env.VERCEL_GIT_COMMIT_REF==='staging-member-fee';
  const {origin,protocol}=new URL(req.url);
  const scope=evergreenAutopayScope(env,origin);if(!scope.allowed)return unavailable();
  const v3Public=scope.walletV3?.mode==='public';
  if (protocol!=='https:' || (live ? origin!==canonical : !preview || origin===canonical)) return unavailable();

  if(scope.readOnly&&!freezeReadOnlyRequest(req))return Response.json({code:'maintenance'},{status:503,headers:{'cache-control':'no-store'}});
  const key=v3Preview?env.DYAD_PAY_WALLET_V3_PREVIEW_SECRET:feePreview?env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET:normalPreview?env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET:preview?env.DYAD_EVERGREEN_PREVIEW_SECRET:env.DYAD_EVERGREEN_SECRET;
  if (!/^[a-f0-9]{64}$/.test(key??'') || key===env.DYAD_CATALOG_SIGNING_SECRET ||
      (preview && key===env.DYAD_EVERGREEN_SECRET) || (normalPreview&&key===env.DYAD_EVERGREEN_PREVIEW_SECRET) || (feePreview&&(key===env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET||key===env.DYAD_EVERGREEN_PREVIEW_SECRET)) || (v3Preview&&[env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET,env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET,env.DYAD_EVERGREEN_PREVIEW_SECRET].includes(key)) || env.BLOB_READ_WRITE_TOKEN) return unavailable();

  // Production reuses the independently authorized catalog store under a separate path.
  // Preview requires that canonical ID for comparison and never inherits it for writes.
  const productionId=storeId(env.DYAD_CATALOG_STORE_ID);
  const id=preview ? storeId(env.DYAD_EVERGREEN_PREVIEW_STORE_ID) : productionId;
  const other=[env.BLOB_STORE_ID,env.DYAD_GATE_PUBLIC_STORE_ID,env.DYAD_GATE_PREVIEW_STORE_ID].map(storeId);
  if (preview) other.push(productionId);
  try {
    const oidc = productionId && id && !other.includes(id) && await getVercelOidcToken();
    // The first signed write can create the path with allowOverwrite:false.
    // Once present, privateStore updates it only with the observed ETag.
    const store = oidc ? privateStore(id,oidc,{path:scope.path,
      initial:scope.migrated?unavailableStore:emptyEvergreen,
      validate:state=>requireMonthlyCatalog(checkEvergreenState(state),scope)}) : disabledStore;
    // All routes, including independent keeper and cancellation, use a validated
    // migrated catalog; no missing-file fallback or unvalidated first write.
    if(scope.migrated)await store.read();
    const partnerConfig=partnerPath.test(new URL(req.url).pathname)?parsePartnerConfig(v3Preview?env.DYAD_PARTNER_PAY_WALLET_V3_PREVIEW_CONFIG:feePreview?env.DYAD_PARTNER_MEMBER_FEE_PREVIEW_CONFIG:normalPreview?env.DYAD_PARTNER_NORMAL_PREVIEW_CONFIG:preview?env.DYAD_PARTNER_PREVIEW_CONFIG:env.DYAD_PARTNER_CONFIG):[];
    const secret=Buffer.from(key,'hex');
    const chain=evergreenChain(fetch,Date.now,secret);
    // The short clock can only be selected in the isolated Preview environment.
    const autopayFactory=scope.enabled ?
      mac=>createAutopayChain({period:scope.periodMs,...(scope.memberFee?{version:memberFeeScheme}:{}),tip:chain.tip,mac}) : undefined;
    const legacyAutopayFactory=scope.enabled&&scope.memberFee ? mac=>createAutopayChain({period:scope.periodMs,tip:chain.tip,mac}) : undefined;
    let walletPin;
    if(scope.walletV3){
      if(v3Public){
        // The immutable reviewed public pin still supports accounting and owner
        // exits while runtime flags/health are paused. A malformed/uncompiled
        // public pin never enables new work or breaks existing V2 routes.
        try{
          const reviewed=scope.walletV3.pin,derived=payWalletPolicyFor(reviewed.keeperPayment);
          if(derived.policy===reviewed.policy&&derived.scriptAddress===reviewed.scriptAddress)walletPin=reviewed;
        }catch{}
      }else{
        const pin=reviewedPreviewPayWalletPin;
        if(env.DYAD_PAY_WALLET_V3_KEEPER_PAYMENT!==pin.keeperPayment||env.DYAD_PAY_WALLET_V3_POLICY!==pin.policy||env.DYAD_PAY_WALLET_V3_SCRIPT_ADDRESS!==pin.scriptAddress)throw Error('wallet-policy-pin');
        walletPin=pin;
      }
    }
    const walletFactory=walletPin?mac=>createPayWalletChain({tip:chain.tip,mac,keeperPayment:walletPin.keeperPayment,expectedPolicy:walletPin.policy,expectedAddress:walletPin.scriptAddress}):undefined;
    const walletToken=v3Public?env.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN:env.DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN;
    const walletKeeperOrigin=v3Public?env.DYAD_PAY_WALLET_V3_PUBLIC_ORIGIN:env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN;
    const walletKeeperAccess=walletPin&&oidc&&(!v3Public||scope.walletV3.matched&&validPublicPayWalletCapabilities(env))&&origin===walletKeeperOrigin&&keeperToken.test(walletToken??'')&&
      ![key,env.DYAD_EVERGREEN_SECRET,env.DYAD_EVERGREEN_PREVIEW_SECRET,env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET,
        env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET,env.DYAD_CATALOG_SIGNING_SECRET,env.DYAD_AUTOPAY_KEEPER_TOKEN,
        env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN,env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN,env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN,
        env.DYAD_AUTOPAY_HEALTH_TOKEN,env.DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN,env.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN,env.DYAD_PAY_WALLET_V3_PREVIEW_SECRET,
        v3Public?env.DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN:env.DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN].includes(walletToken)?
      (request,requestOrigin)=>{const supplied=request.headers.get('x-dyad-keeper-token');return requestOrigin===origin&&keeperToken.test(supplied??'')&&
        timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(walletToken,'hex'));}:undefined;
    const token=live?env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN:feePreview?env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN:normalPreview?env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN:env.DYAD_AUTOPAY_KEEPER_TOKEN;
    const keeperAccess=(!scope.walletV3||v3Public) && scope.enabled && oidc && origin===env.DYAD_AUTOPAY_KEEPER_ORIGIN &&
      keeperToken.test(token??'') && token!==key && token!==env.DYAD_EVERGREEN_SECRET && token!==env.DYAD_EVERGREEN_PREVIEW_SECRET && token!==env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET && token!==env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET && token!==env.DYAD_CATALOG_SIGNING_SECRET &&
      (!live||token!==env.DYAD_AUTOPAY_KEEPER_TOKEN&&token!==env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN) &&
      (!normalPreview||token!==env.DYAD_AUTOPAY_KEEPER_TOKEN) && (!feePreview||token!==env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN&&token!==env.DYAD_AUTOPAY_KEEPER_TOKEN&&token!==env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN) ?
      (request,requestOrigin)=>{
        const supplied=request.headers.get('x-dyad-keeper-token');
        return requestOrigin===origin && keeperToken.test(supplied??'') &&
          timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(token,'hex'));
      } : undefined;
    // Worker alone writes readiness/journal; app must receive only a true
    // provider read-only token. Never give it the writer token or AES key.
    const keeperPayment=env.DYAD_AUTOPAY_KEEPER_PAYMENT;
    const healthConfig={namespace:scope.namespace,journalNamespace:env.DYAD_AUTOPAY_HEALTH_JOURNAL_NAMESPACE};
    const bridgeRequested=env.DYAD_AUTOPAY_HEALTH_ENDPOINT!==undefined||env.DYAD_AUTOPAY_HEALTH_TOKEN!==undefined;
    const healthToken=env.DYAD_AUTOPAY_HEALTH_TOKEN;
    const distinctHealthToken=healthToken!==token&&healthToken!==key&&healthToken!==env.DYAD_EVERGREEN_PREVIEW_SECRET&&
      healthToken!==env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET&&healthToken!==env.DYAD_CATALOG_SIGNING_SECRET&&
      healthToken!==env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN&&healthToken!==env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET&&healthToken!==env.DYAD_AUTOPAY_KEEPER_TOKEN&&healthToken!==env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN&&
      healthToken!==env.DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN;
    // Explicit bridge config is fail closed; a malformed or unavailable bridge
    // must not silently switch to an older Redis path.
    const health=scope.migrated&&oidc?(bridgeRequested?
      (distinctHealthToken?createAutopayHealthBridge({...healthConfig,endpoint:env.DYAD_AUTOPAY_HEALTH_ENDPOINT,token:healthToken}):null):
      createAutopayHealth({...healthConfig,url:env.DYAD_AUTOPAY_HEALTH_REDIS_URL,readToken:env.DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN})):null;
    const enrollmentAllowed=scope.migrated?async terms=>{
      if(!health||!keeperAccess)return false;
      try{return canOpenWithHeartbeat(await health.read(),scope,terms,Date.now(),keeperPayment);}catch{return false;}
    }:()=>scope.enrollment;
    let walletConfig=walletPin?scope.walletV3:undefined;
    if(v3Public&&walletConfig){
      const v3HealthToken=env.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN,journalNamespace=env.DYAD_PAY_WALLET_V3_PUBLIC_JOURNAL_NAMESPACE;
      const distinct=![key,walletToken,token,env.DYAD_EVERGREEN_PREVIEW_SECRET,env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET,
        env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET,env.DYAD_CATALOG_SIGNING_SECRET,env.DYAD_AUTOPAY_KEEPER_TOKEN,
        env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN,env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN,
        env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN,env.DYAD_AUTOPAY_HEALTH_TOKEN,env.DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN,
        env.DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN,env.DYAD_PAY_WALLET_V3_PREVIEW_SECRET].includes(v3HealthToken);
      const publicHealth=distinct&&walletKeeperAccess&&journalNamespace!==env.DYAD_AUTOPAY_HEALTH_JOURNAL_NAMESPACE&&
        (walletConfig.writesRequested||walletConfig.chargesRequested)?
        createPublicPayWalletHealth({pin:walletPin,endpoint:env.DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_ENDPOINT,token:v3HealthToken,
          namespace:scope.namespace,journalNamespace,deploymentSha:env.VERCEL_GIT_COMMIT_SHA}):null;
      const publicHealthRead=async()=>{
        if(!publicHealth)return null;
        try{
          const {state}=await store.read();
          return hasReviewedPublicPayWalletCutover(state,scope)?await publicHealth.read():null;
        }catch{return null;}
      };
      // Never put a worker health fetch on existing V2/Stake reads or exits.
      const route=payWalletPath.exec(new URL(req.url).pathname),action=route?.[1];
      const healthState=['terms','open-quote','topup-quote','mandate-quote','charge-quote','charge-check','assemble'].includes(action)?await publicHealthRead():null;
      walletConfig={...walletConfig,publicHealthRead,
        writesEnabled:walletConfig.writesRequested&&healthState?.status==='ready',
        chargesEnabled:walletConfig.chargesRequested&&['ready','processing-known'].includes(healthState?.status)};
    }
    // Only the isolated signer gets the separately scoped listing read
    // capability. Neither Vercel OIDC admission nor public directory access
    // is an application-level native signer credential.
    const nativeTermsAccess=nativeTermsStageAccess({env,origin,walletConfig,scope,knownTokens:[key,walletToken,token,healthToken]});
    const handoffIssuer=oidc&&nativeHandoffScope(env,origin,scope)?nativeHandoffParentIssuer(env):null;
    const nativeHandoffConfig=handoffIssuer?{issuer:handoffIssuer,snapshot:createNativeHandoffSnapshot(fetch,Date.now)}:undefined;
    const manualMode=oidc&&walletConfig?.mode==='preview'?nativeManualEndpointMode(env,origin,scope):null;
    // The pinned signer deployment is the issuer of the freshly verified
    // Passkey/session and actual local journal statement; the parent also
    // independently verifies owner CIP8 for consent and chain/body evidence.
    // No browser bearer or read-only portfolio proof enables this path.
    const manualOwnerBound=p=>manualOwner(p.owner)&&manualDigest(p.owner)===manualMode?.pin.ownerDigest&&manualHash(p.sessionBinding);
    const nativeManualConfig=manualMode?{mode:manualMode,createOwnerApi:createNativeManualOwnerApi,snapshot:createNativeHandoffSnapshot(fetch,Date.now),proveTerminal:createNativeOwnerTerminal({fetcher:fetch,now:Date.now}),
      authorize:(phase,p)=>!!nativeManualEndpointMode(env,origin,scope)&&manualOwnerBound(p)&&(['status','pending-status','cancel-unreserved'].includes(phase)||env.DYAD_NATIVE_MANUAL_OWNER_ENABLED==='1'),
      currentSigner:(_phase,p)=>manualOwnerBound(p),
      verifyLocalJournalAttestation:p=>manualOwnerBound(p)&&p.journalDigest===manualJournalDigest(p)}:undefined;
    return createEvergreen({store,partnerConfig,nativeManualConfig,nativeHandoffConfig,nativeTermsAccess,nativeStakeQuoteAllowed:nativeStakeQuoteScope(env,origin,walletConfig),secret,verifyProof:verifyWalletProof,chain,autopayFactory,legacyAutopayFactory,keeperAccess,keeperNamespace:scope.namespace,enrollmentAllowed,walletFactory,walletConfig,walletKeeperAccess,walletDeploymentSha:walletConfig?env.VERCEL_GIT_COMMIT_SHA:undefined,preparationRuntime:walletConfig?.mode==='preview'?createWalletPreparationRuntime(fetch):undefined})(req);
  } catch { return unavailable(); }
}

// Server-side aggregate only; merchant wallet credentials never leave this endpoint.
export async function evergreenSubscriptionVolume(){
  const env=process.env;
  const id=storeId(env.DYAD_CATALOG_STORE_ID);
  const forbidden=[env.BLOB_STORE_ID,env.DYAD_GATE_PUBLIC_STORE_ID,env.DYAD_GATE_PREVIEW_STORE_ID].map(storeId);
  if(env.VERCEL_ENV!=='production'||!id||forbidden.includes(id)||env.BLOB_READ_WRITE_TOKEN)throw Error('volume store');
  const oidc=await getVercelOidcToken();
  if(!oidc)throw Error('volume store');
  const scope=evergreenAutopayScope(env,canonical);
  if(!scope.allowed)throw Error('volume scope');
  const store=privateStore(id,oidc,{path:scope.path,initial:scope.migrated?unavailableStore:emptyEvergreen,
    validate:state=>requireMonthlyCatalog(checkEvergreenState(state),scope)});
  const {state}=await store.read();
  const owners=state.shops.filter(observesStake).map(shop=>walletIdentity(shop.address));
  return evergreenChain().volume(owners);
}
