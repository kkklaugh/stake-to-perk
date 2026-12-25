import {Cardano} from '@cardano-sdk/core';
import {verifyWalletProof} from './wallet-proof.mjs';

export const googlePreviewHost='stake-to-perk-preprod-google-preview.vercel.app';
export const googlePublicHost='stake-to-perk-preprod.vercel.app';
export const googleWalletV3Origin='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
const googleWalletV3Host=new URL(googleWalletV3Origin).host;
const prefix='/api/google-wallet/';
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const json=(data,status=200)=>Response.json(data,{status,headers});

async function readBoundedJson(req,maxBytes=12000) {
  const reader=req.body?.getReader();
  if(!reader)throw Error('missing-body');
  const chunks=[];
  let length=0;
  while(true) {
    const {done,value}=await reader.read();
    if(done)break;
    length+=value.byteLength;
    if(length>maxBytes) {
      await reader.cancel();
      throw Error('large-body');
    }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const fundingUrl='https://preprod.koios.rest/api/v1/address_info';

async function readFunding(request,fetchPreprod) {
  let address;
  try {
    const body=await readBoundedJson(request,512);
    if(typeof body.address!=='string'||!/^00[0-9a-f]{112}$/.test(body.address))return json({code:'invalid-test-address'},400);
    address=Cardano.Address.fromBytes(body.address).toBech32();
  }catch{return json({code:'invalid-test-address'},400);}
  try {
    const result=await fetchPreprod(fundingUrl,{
      method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({_addresses:[address]}),
      cache:'no-store',redirect:'error',signal:AbortSignal.timeout(10000),
    });
    if(!result.ok)return json({code:'preprod-unavailable'},503);
    const rows=await result.json();
    if(!Array.isArray(rows)||rows.length>1||rows.length===1&&rows[0]?.address!==address)return json({code:'preprod-unavailable'},503);
    return json(rows);
  }catch{return json({code:'preprod-unavailable'},503);}
}

export async function googleWalletApi(request,env=process.env,fetchPreprod=fetch) {
  const url=new URL(request.url);
  if(!url.pathname.startsWith(prefix))return undefined;
  // The fixed V3 beta alias is separately whitelisted in the hosted wallet
  // project. It is never covered by the generic deployment-host exception,
  // even if an unrelated preview's runtime VERCEL_URL has that hostname.
  const allowedHost=url.host===googleWalletV3Host
    ? env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='staging-pay-wallet-v3'&&
      env.DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN===googleWalletV3Origin&&url.origin===googleWalletV3Origin
    : env.VERCEL_ENV==='production'
      ? url.host===googlePublicHost
      : env.VERCEL_ENV==='preview'&&[env.VERCEL_URL,googlePreviewHost].includes(url.host);
  if(url.protocol!=='https:'||!allowedHost)return json({code:'not-found'},404);
  const projectId=env.DYAD_GOOGLE_PROJECT_ID;
  if(url.pathname===prefix+'config'){
    if(request.method!=='GET')return json({code:'method'},405);
    if(typeof projectId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(projectId))return json({code:'google-not-configured'},503);
    return json({network:'preprod',projectId});
  }
  if(![prefix+'proof',prefix+'funding'].includes(url.pathname))return json({code:'not-found'},404);
  if(request.method!=='POST')return json({code:'method'},405);
  if(request.headers.get('origin')!==url.origin||request.headers.get('content-type')?.split(';')[0]!=='application/json')return json({code:'origin'},403);
  if(typeof projectId!=='string'||!/^[a-zA-Z0-9_-]{8,100}$/.test(projectId))return json({code:'google-not-configured'},503);
  if(url.pathname===prefix+'funding')return readFunding(request,fetchPreprod);
  try {
    const {address,nonce,signature}=await readBoundedJson(request);
    if(typeof nonce!=='string'||!/^[0-9a-f]{64}$/.test(nonce))return json({code:'invalid-proof'},400);
    const message=Buffer.from('Dyad Preprod wallet signature check (no transaction)\n'+url.origin+'\n'+nonce);
    // This diagnostic issues no credential and never authorizes membership.
    return json({valid:verifyWalletProof(signature,address,message)});
  }catch{return json({code:'invalid-proof'},400);}
}
