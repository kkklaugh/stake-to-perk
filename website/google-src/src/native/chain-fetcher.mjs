// Browser-side adapter for the independently scoped, read-only Preprod
// signer proxy. Never forward arbitrary URLs, caller headers or credentials.
// Actual transaction submission is intentionally not implemented here.
const base='https://preprod.koios.rest/api/v1/';
const addressPattern=/^00[0-9a-f]{112}$/;
const credentialPattern=/^[A-Za-z0-9_-]{1,1366}$/;
const versionPattern=/^[A-Za-z0-9_-]{43}$/;
export function createNativeChainFetcher({authorization,fetcher=fetch}){
 if(typeof authorization!=='function'||typeof fetcher!=='function')throw Error('native-chain-unconfigured');
 return async(input,options={})=>{
  if(input==='/api/native-wallet/stp-terms'){
   if(options.method&&options.method!=='GET'||options.body!==undefined)throw Error('native-chain-read-unavailable');
   return fetcher(input,{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error',signal:options.signal??AbortSignal.timeout(10000)});
  }
  if(typeof input!=='string'||!input.startsWith(base)||input.length>512)throw Error('native-chain-read-unavailable');
  const path=input.slice(base.length);
  // The server independently validates exact paths, methods, query and body.
  if(!/^(?:genesis|tip|address_info|tx_info|utxo_info|address_txs|epoch_params|epoch_info|account_info|pool_info|pool_history)(?:\?[A-Za-z0-9_.%=&,-]+)?$/.test(path))throw Error('native-chain-read-unavailable');
  const method=options.method??'GET';let body=null;
  if(method==='POST'&&typeof options.body==='string'&&options.body.length<=16000){
   try{body=JSON.parse(options.body);if(!body||typeof body!=='object'||Array.isArray(body))throw Error('invalid');}catch{throw Error('native-chain-read-unavailable');}
  }else if(method!=='GET'||options.body!==undefined)throw Error('native-chain-read-unavailable');
  const a=authorization();
  if(!a||!addressPattern.test(a.address)||!credentialPattern.test(a.credentialId)||!versionPattern.test(a.verificationVersion))throw Error('native-chain-read-unavailable');
  try{
   // Same-origin HttpOnly session cookie; no caller headers or Koios token.
   const r=await fetcher('/api/native-wallet/chain-read',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal:options.signal??AbortSignal.timeout(15000),headers:{'content-type':'application/json'},body:JSON.stringify({path,body,address:a.address,credentialId:a.credentialId,verificationVersion:a.verificationVersion})});
   if(!r.ok)throw Error('native-chain-read-unavailable');
   return r;
  }catch{throw Error('native-chain-read-unavailable');}
 };
}
