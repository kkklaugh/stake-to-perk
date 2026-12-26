// Browser-only CORS adapter. On exact stage never fall back to direct upstream
// after relay failure; other existing wallet routes are unchanged.
const STAGE='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
const BASE='https://preprod.koios.rest/api/v1/';
export function createParentChainReadFetcher({fetcher=fetch,origin=()=>globalThis.location?.origin}={}){
 return async (url,init={})=>{
  if(origin()!==STAGE)return fetcher(url,init);
  if(typeof url!=='string'||!url.startsWith(BASE)||!['GET','POST'].includes(init.method)||init.redirect!=='error'||init.credentials!=='omit')throw Error('parent-chain-read-request');
  const path=url.slice(BASE.length);if(!path||path.length>150)throw Error('parent-chain-read-request');
  let body=null;
  if(init.method==='POST'){if(typeof init.body!=='string'||init.body.length>16384)throw Error('parent-chain-read-request');body=JSON.parse(init.body);}
  else if(init.body!==undefined)throw Error('parent-chain-read-request');
  return fetcher('/api/v2/chain-read',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:init.signal,headers:{'content-type':'application/json'},body:JSON.stringify({path,body})});
 };
}
