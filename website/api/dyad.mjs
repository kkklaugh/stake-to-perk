import {nativeManualParent,nativeManualPath} from '../core/scripts/native-manual-owner-wire.mjs';
import {nativeManualDeploymentScope,nativeManualOrdinaryBlocked} from '../core/scripts/native-manual-owner-isolation.mjs';
import production from '../runtime/production.mjs';
import {realGate} from "../server/member-gate.mjs";
import google from '../server/google-api.cjs';
import app from '../dist/index.js';
import {PARENT as probeOrigin,PATH as probePath} from '../core/scripts/native-bootstrap-probe.mjs';
export default {async fetch(req){
 if(process.env.VERCEL_ENV==='production')return production.fetch(req);
 const url=new URL(req.url);
 if(process.env.VERCEL_ENV!=='preview')return new Response(null,{status:503});
 const allowed=[process.env.VERCEL_URL,process.env.VERCEL_BRANCH_URL].filter(Boolean);
 const path=url.searchParams.get('__dyad_path');
 if(url.pathname==='/api/dyad'){
  if(!path||!/^\/[a-zA-Z0-9./_-]*$/.test(path)||path.includes('//')||path.includes('..'))return new Response(null,{status:404});
  url.pathname=path;
 }
 url.searchParams.delete('__dyad_path');
 const manualMode=nativeManualDeploymentScope(process.env);
 // Detached direct route is explicitly paused until actual reviewed
 // signer/issuer/catalog adapter is mounted. No browser fallback.
 const manual=url.pathname===nativeManualPath;
 if(manual&&!manualMode)return Response.json({code:'native-manual-paused'},{status:503,headers:{'cache-control':'no-store'}});
 if(nativeManualOrdinaryBlocked(url,req.method,manualMode))return Response.json({code:'native-manual-isolation-paused'},{status:503,headers:{'cache-control':'no-store'}});
 const partner=/^\/api\/partner\/v1\/(?:challenge|verify|check)$/.test(url.pathname);
 // The exact reviewed service-to-service probe intentionally has NO browser
 // Origin. It still requires the fixed Preview host and the downstream
 // independent deployment JWT, HMAC, freshness and zero-money checks.
 const probe=url.pathname===probePath;
 if(manual&&(url.origin!==nativeManualParent||req.method!=='POST'||url.search||[...req.headers.keys()].some(k=>['origin','cookie','referer','authorization'].includes(k)||k.startsWith('sec-fetch-'))))return Response.json({code:'native-manual-denied'},{status:403});
 if(probe&&(url.origin!==probeOrigin||req.method!=='POST'||url.search||[...req.headers.keys()].some(k=>k==='origin'||k==='cookie'||k==='referer'||k.startsWith('sec-fetch-'))))return Response.json({error:'Untrusted origin'},{status:403});
 if(url.pathname.startsWith('/api/')&&(!allowed.includes(url.host)||url.protocol!=='https:'||req.method==='POST'&&((partner||probe||manual)?req.headers.has('origin'):req.headers.get('origin')!==url.origin)))return Response.json({error:'Untrusted origin'},{status:403});
 if(url.pathname.startsWith('/api/member-gate/')){
   const h={'cache-control':'no-store, private','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
   const origin=url.origin;
   if(!process.env.DYAD_GATE_SECRET || !process.env.DYAD_GATE_BLOB_STATE_PATH?.startsWith("dyad-gate-preview/") || !process.env.DYAD_GATE_PREVIEW_STORE_ID || process.env.DYAD_GATE_PREVIEW_STORE_ID!==process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN)return Response.json({ready:false,code:'unavailable'},{status:503,headers:h});
   const config=process.env.DYAD_GATE_PREVIEW_INVITE;
   const prefill=config&&config.length<3800?'https://stake-to-perk-preprod.vercel.app/demo#plan='+Buffer.from(config).toString('base64url'):null;
   if(url.pathname==='/api/member-gate/prefill'&&req.method==='GET')
      return prefill?Response.json({invite:prefill},{headers:h}):new Response(null,{status:503,headers:h});
   if(url.pathname==='/api/member-gate/readiness'&&req.method==='GET'){
     const check=prefill&&await realGate(new Request(new URL('/api/member-gate/inspect',url),{
       method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({invite:prefill}),
     }));
     const state=check?.ok&&await check.json();
     return Response.json(state?{ready:true,network:'preprod',canJoin:state.canJoin}:{ready:false},{status:state?200:503,headers:h});
   }
   return realGate(new Request(url,{method:req.method,headers:req.headers,...(req.body?{body:req.body,duplex:'half'}:{})}));
 }
 if(url.pathname.startsWith('/api/google-wallet/')){
   const googleRequest=new Request(url,{method:req.method,headers:req.headers,...(req.body?{body:req.body,duplex:'half'}:{})});
   return google.googleWalletApi(googleRequest,{VERCEL_ENV:"preview",VERCEL_URL:url.host,DYAD_GOOGLE_PROJECT_ID:process.env.DYAD_GOOGLE_PREVIEW_PROJECT_ID});
 }
 const headers=new Headers(req.headers);
 for(const k of ['cookie','x-vercel-protection-bypass'])headers.delete(k);
 if(!partner)headers.delete('authorization');
 const request=new Request(url,{method:req.method,headers,...(req.body?{body:req.body,duplex:'half'}:{})});
 const r=await app.fetch(request,{DYAD_BETA_PREVIEW_SECRET:process.env.DYAD_ISOLATED_BETA_SECRET});
 return r;
}};
