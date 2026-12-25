import {timingSafeEqual} from 'node:crypto';
import {createAutopayChain,periodTest} from './autopay-chain.mjs';
import {evergreenAutopayScope} from './autopay-scope.mjs';
import {parsePartnerConfig,partnerPath} from './partner-api.mjs';
import {getVercelOidcToken} from '@vercel/oidc';
import {verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';
import {privateStore} from './shared-directory.mjs';
import {checkEvergreenState,createEvergreen,emptyEvergreen} from './evergreen-core.mjs';
import {evergreenChain} from './evergreen-chain.mjs';
import {observesStake,walletIdentity} from './evergreen-policy.mjs';

const canonical = 'https://stake-to-perk-preprod.vercel.app';
const catalogPath = 'dyad-evergreen-preprod/catalog-v1.json';
const storeId = value => /^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(value??'') ? value.replace(/^store_/,'') : null;
const unavailable = () => Response.json({code:'directory-unavailable'},{status:503,headers:{'cache-control':'no-store'}});
function unavailableStore(){throw Error('directory-store');}
const keeperToken = /^[a-f0-9]{64}$/;
const disabledStore = {read:unavailableStore,write:unavailableStore};

export async function evergreen(req) {
  const env=process.env;
  const preview=env.VERCEL_ENV==='preview';
  const live=env.VERCEL_ENV==='production';
  const {origin,protocol}=new URL(req.url);
  const scope=evergreenAutopayScope(env);if(!scope.allowed)return unavailable();
  if (protocol!=='https:' || (live ? origin!==canonical : !preview || origin===canonical)) return unavailable();

  const key=preview?env.DYAD_EVERGREEN_PREVIEW_SECRET:env.DYAD_EVERGREEN_SECRET;
  if (!/^[a-f0-9]{64}$/.test(key??'') || key===env.DYAD_CATALOG_SIGNING_SECRET ||
      (preview && key===env.DYAD_EVERGREEN_SECRET) || env.BLOB_READ_WRITE_TOKEN) return unavailable();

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
    const store = oidc ? privateStore(id,oidc,{path:scope.path,initial:emptyEvergreen,validate:checkEvergreenState}) : disabledStore;
    const partnerConfig=partnerPath.test(new URL(req.url).pathname)?parsePartnerConfig(preview?env.DYAD_PARTNER_PREVIEW_CONFIG:env.DYAD_PARTNER_CONFIG):[];
    const secret=Buffer.from(key,'hex');
    const chain=evergreenChain(fetch,Date.now,secret);
    // The short clock can only be selected in the isolated Preview environment.
    const autopayFactory=scope.enabled ?
      mac=>createAutopayChain({period:periodTest,tip:chain.tip,mac}) : undefined;
    const token=env.DYAD_AUTOPAY_KEEPER_TOKEN;
    const keeperAccess=preview && oidc && env.VERCEL_GIT_COMMIT_REF==='staging' &&
      env.DYAD_AUTOPAY_TEST_PERIOD==='1' && origin===env.DYAD_AUTOPAY_KEEPER_ORIGIN &&
      keeperToken.test(token??'') && token!==key && token!==env.DYAD_EVERGREEN_SECRET && token!==env.DYAD_CATALOG_SIGNING_SECRET ?
      (request,requestOrigin)=>{
        const supplied=request.headers.get('x-dyad-keeper-token');
        return requestOrigin===origin && keeperToken.test(supplied??'') &&
          timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(token,'hex'));
      } : undefined;
    return createEvergreen({store,partnerConfig,secret,verifyProof:verifyWalletProof,chain,autopayFactory,keeperAccess})(req);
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
  const store=privateStore(id,oidc,{path:catalogPath,initial:emptyEvergreen,validate:checkEvergreenState});
  const {state}=await store.read();
  const owners=state.shops.filter(observesStake).map(shop=>walletIdentity(shop.address));
  return evergreenChain().volume(owners);
}
