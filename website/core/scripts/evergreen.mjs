import {timingSafeEqual} from 'node:crypto';
import {createPayWalletChain} from './pay-wallet-chain.mjs';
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
    const walletFactory=scope.walletV3?mac=>{
      if(env.DYAD_PAY_WALLET_V3_KEEPER_PAYMENT!=='3c3a9145f59b5b57d597ce1f680006335bded2d09f69b3d76c4ac380'||
         env.DYAD_PAY_WALLET_V3_POLICY!=='442f43d96203395fbaa384afbfbea147434901db7ff9b75811d367b4'||
         env.DYAD_PAY_WALLET_V3_SCRIPT_ADDRESS!=='addr_test1wpzz7s7evgpnjha65wz2l0a759r5xjgpmdllnd6cz8fk0dq62t8l3')throw Error('wallet-policy-pin');
      return createPayWalletChain({tip:chain.tip,mac,keeperPayment:env.DYAD_PAY_WALLET_V3_KEEPER_PAYMENT,expectedPolicy:env.DYAD_PAY_WALLET_V3_POLICY,expectedAddress:env.DYAD_PAY_WALLET_V3_SCRIPT_ADDRESS});
    }:undefined;
    const walletToken=env.DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN;
    const walletKeeperAccess=scope.walletV3&&oidc&&origin===env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN&&keeperToken.test(walletToken??'')&&
      ![key,env.DYAD_EVERGREEN_SECRET,env.DYAD_EVERGREEN_PREVIEW_SECRET,env.DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET,
        env.DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET,env.DYAD_CATALOG_SIGNING_SECRET,env.DYAD_AUTOPAY_KEEPER_TOKEN,
        env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN,env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN,env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN].includes(walletToken)?
      (request,requestOrigin)=>{const supplied=request.headers.get('x-dyad-keeper-token');return requestOrigin===origin&&keeperToken.test(supplied??'')&&
        timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(walletToken,'hex'));}:undefined;
    const token=live?env.DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN:feePreview?env.DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN:normalPreview?env.DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN:env.DYAD_AUTOPAY_KEEPER_TOKEN;
    const keeperAccess=!scope.walletV3 && scope.enabled && oidc && origin===env.DYAD_AUTOPAY_KEEPER_ORIGIN &&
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
    return createEvergreen({store,partnerConfig,secret,verifyProof:verifyWalletProof,chain,autopayFactory,legacyAutopayFactory,keeperAccess,keeperNamespace:scope.namespace,enrollmentAllowed,walletFactory,walletConfig:scope.walletV3,walletKeeperAccess,walletDeploymentSha:scope.walletV3?env.VERCEL_GIT_COMMIT_SHA:undefined})(req);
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
