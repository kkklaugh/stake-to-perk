// Narrow proof-only route. Canonical wallet source and native API unchanged.
import {getVercelOidcToken} from '@vercel/oidc';
import {randomBytes} from 'node:crypto';
import {createBootstrapSigner} from '../../core/scripts/native-bootstrap-probe.mjs';
import {reviewedBootstrapSignerPin} from '../../core/scripts/native-bootstrap-probe-pins.mjs';
let cached=null;
export default {async fetch(req){
 const url=new URL(req.url),path=url.searchParams.get('__probe_path');
 if(url.searchParams.getAll('__probe_path').length!==1||path!=='/api/probe/run')return new Response(null,{status:404});
 url.searchParams.delete('__probe_path');if(url.search)return new Response(null,{status:404});url.pathname=path;
 const input=new Request(url,{method:req.method,headers:req.headers,signal:req.signal,...(req.body?{body:req.body,duplex:'half'}:{})});
 if(!cached)cached=createBootstrapSigner({env:process.env,pin:reviewedBootstrapSignerPin,getTrustedSourceToken:()=>getVercelOidcToken(),getAudienceToken:audience=>getVercelOidcToken({audience,jti:randomBytes(24).toString('base64url'),skipCache:true})});
 return cached?cached(input):Response.json({code:'probe-off'},{status:404,headers:{'cache-control':'no-store'}});
}};
