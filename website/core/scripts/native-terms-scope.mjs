// Independently isolated Cardano Preprod V3 staging source only.
// This flag never enables native terms on the project's production alias.
import {timingSafeEqual} from 'node:crypto';
export const nativeTermsStageOrigin='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
export const nativeTermsStageProject='prj_EYivUZaVUygMTVNrrihY5OFMLzhj';
const tokenShape=/^[a-f0-9]{64}$/;
const forbiddenKeys=Object.freeze(['DYAD_EVERGREEN_SECRET','DYAD_EVERGREEN_PREVIEW_SECRET','DYAD_EVERGREEN_NORMAL_PREVIEW_SECRET','DYAD_EVERGREEN_MEMBER_FEE_PREVIEW_SECRET','DYAD_CATALOG_SIGNING_SECRET','DYAD_PAY_WALLET_V3_PREVIEW_SECRET','DYAD_AUTOPAY_KEEPER_TOKEN','DYAD_AUTOPAY_NORMAL_PREVIEW_KEEPER_TOKEN','DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_KEEPER_TOKEN','DYAD_AUTOPAY_PUBLIC_KEEPER_TOKEN','DYAD_AUTOPAY_HEALTH_TOKEN','DYAD_AUTOPAY_HEALTH_REDIS_READ_TOKEN','DYAD_PAY_WALLET_V3_PUBLIC_HEALTH_TOKEN','DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN','DYAD_PAY_WALLET_V3_PUBLIC_KEEPER_TOKEN']);
export function exactNativeParentStage(env,origin){
 return env.VERCEL_PROJECT_ID===nativeTermsStageProject&&env.VERCEL_ENV==='preview'&&
 env.VERCEL_GIT_COMMIT_REF==='staging-pay-wallet-v3'&&origin===nativeTermsStageOrigin&&
 env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN===origin;
}
export function nativeTermsStageAccess({env,origin,walletConfig,scope,knownTokens=[]}){
 const token=env.DYAD_NATIVE_TERMS_SHARED_SECRET;
 if(env.DYAD_NATIVE_TERMS_ENABLED!=='1'||!exactNativeParentStage(env,origin)||
   scope?.walletV3?.mode!=='preview'||walletConfig?.mode!=='preview'||walletConfig.uiEnabled!==true||
   !tokenShape.test(token??'')||[...knownTokens,...forbiddenKeys.map(k=>env[k])].includes(token))return undefined;
 return (req,requestOrigin)=>{
  const u=new URL(req.url),supplied=req.headers.get('x-dyad-native-terms-token');
  return requestOrigin===origin&&u.origin===origin&&u.pathname==='/api/v2/evergreen/native-terms'&&!u.search&&req.method==='GET'&&tokenShape.test(supplied??'')&&timingSafeEqual(Buffer.from(supplied,'hex'),Buffer.from(token,'hex'));
 };
}
