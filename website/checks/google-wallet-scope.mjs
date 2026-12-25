// Exact beta Google route scope, no provider credentials or network requests.
import assert from 'node:assert/strict';
import {Cardano} from '../google-src/node_modules/@cardano-sdk/core/dist/esm/index.js';
import {googleWalletApi,googleWalletV3Origin,googlePublicHost,googlePreviewHost} from '../google-src/src/google-api.mjs';
import {payWalletPreviewOrigin} from '../core/scripts/autopay-scope.mjs';
assert.equal(googleWalletV3Origin,payWalletPreviewOrigin);
const stage=googleWalletV3Origin,alias=new URL(stage).host,unique='stake-to-perk-preprod-unique-uni-ser-vity.vercel.app';
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',VERCEL_URL:unique,DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:stage,DYAD_GOOGLE_PROJECT_ID:'fixture123'};
const address='00'+'11'.repeat(28)+'22'.repeat(28),bech32=Cardano.Address.fromBytes(address).toBech32();
let providerCalls=0;
const fetcher=async(url,init)=>{
  providerCalls++;
  assert.equal(url,'https://preprod.koios.rest/api/v1/address_info');
  assert.equal(init.method,'POST');assert.equal(init.redirect,'error');
  assert.deepEqual(JSON.parse(init.body),{_addresses:[bech32]});
  return Response.json([{address:bech32,balance:'0'}]);
};
async function req(origin,action='config',override={},config=env){
  return googleWalletApi(new Request(origin+'/api/google-wallet/'+action,override),config,fetcher);
}
const config=await req(stage);assert.equal(config.status,200);assert.deepEqual(await config.json(),{network:'preprod',projectId:'fixture123'});
for(const patch of [
 {VERCEL_ENV:'production'}, {VERCEL_ENV:'development'}, {VERCEL_GIT_COMMIT_REF:'other-preview'},
 {VERCEL_GIT_COMMIT_REF:'main',VERCEL_URL:alias}, {DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:undefined},
 {DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:stage+'/'}, {DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:'https://wrong.vercel.app'},
])assert.equal((await req(stage,'config',{}, {...env,...patch})).status,404);
assert.equal((await req('http://'+alias)).status,404);
assert.equal((await req(stage+'.attacker.invalid')).status,404);
assert.equal((await req('https://'+unique)).status,200);
assert.equal((await req('https://'+googlePreviewHost,'config',{}, {...env,VERCEL_GIT_COMMIT_REF:'existing-preview'})).status,200);
assert.equal((await req('https://'+googlePublicHost,'config',{}, {...env,VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main'})).status,200);
assert.equal((await req('https://'+unique,'config',{}, {...env,VERCEL_ENV:'production'})).status,404);
const post=(origin,body={address})=>({method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)});
assert.equal((await req(stage,'funding',post('https://attacker.invalid'))).status,403);
assert.equal((await req(stage,'funding',post(stage),{...env,VERCEL_GIT_COMMIT_REF:'wrong',VERCEL_URL:alias})).status,404);
assert.equal(providerCalls,0);
const funding=await req(stage,'funding',post(stage));assert.equal(funding.status,200);assert.deepEqual(await funding.json(),[{address:bech32,balance:'0'}]);assert.equal(providerCalls,1);
assert.equal((await req(stage,'proof',post(stage,{address,nonce:'wrong'}))).status,400);
assert.equal((await req(stage,'proof',post('https://attacker.invalid',{address,nonce:'wrong'}))).status,403);
assert.equal(providerCalls,1);
console.log('Google wallet exact V3 Preview alias + same-origin funding/proof, legacy production/preview intact, other branch/host denied (fixture only).');
