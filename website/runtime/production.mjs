import {realGate} from "../server/member-gate.mjs";
import google from '../server/google-api.cjs';
import app from '../dist/index.js';
import {getVercelOidcToken} from '@vercel/oidc';
import * as migrationBlob from '@vercel/blob';
import {migrationStatus,migrationStatusPath,migrationSourceStatusPath} from '../ops/catalog-migration-status.mjs';
export default {async fetch(req){
 const url=new URL(req.url);
 const allowed=['VERCEL_URL','VERCEL_BRANCH_URL','VERCEL_PROJECT_PRODUCTION_URL'].map(k=>process.env[k]).filter(Boolean);
 if(process.env.VERCEL_ENV==='preview')allowed.push(google.googlePreviewHost);
 if(process.env.VERCEL_ENV==='production')allowed.push('stake-to-perk-preprod.vercel.app');
 const path=url.searchParams.get('__dyad_path');
 if(url.pathname==='/api/dyad'){
  if(!path||!/^\/[a-zA-Z0-9./_-]*$/.test(path)||path.includes('//')||path.includes('..'))return new Response(null,{status:404});
  url.pathname=path;
 }
 url.searchParams.delete('__dyad_path');
 if([migrationStatusPath,migrationSourceStatusPath].includes(url.pathname))return migrationStatus(new Request(url,{method:req.method,headers:req.headers}),{getOidc:getVercelOidcToken,sdk:migrationBlob});
 const partner=/^\/api\/partner\/v1\/(?:challenge|verify|check)$/.test(url.pathname);
 if(url.pathname.startsWith('/api/')&&(!allowed.includes(url.host)||url.protocol!=='https:'||req.method==='POST'&&(partner?req.headers.has('origin'):req.headers.get('origin')!==url.origin)))return Response.json({error:'Untrusted origin'},{status:403});
 if(url.pathname.startsWith('/api/member-gate/')){
   const h={'cache-control':'no-store, private','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
   const origin=url.origin;
   const active=process.env.VERCEL_ENV==='production';
   const config=active?process.env.DYAD_GATE_PUBLIC_INVITE:process.env.DYAD_GATE_PREVIEW_INVITE;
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
   return google.googleWalletApi(googleRequest);
 }
 const headers=new Headers(req.headers);
 for(const k of ['cookie','x-vercel-protection-bypass'])headers.delete(k);
 if(!partner)headers.delete('authorization');
 const request=new Request(url,{method:req.method,headers,...(req.body?{body:req.body,duplex:'half'}:{})});
 const r=await app.fetch(request,{DYAD_BETA_PREVIEW_SECRET:process.env.DYAD_BETA_PREVIEW_SECRET});
 return r;
}};
