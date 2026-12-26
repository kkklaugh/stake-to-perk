// Only used if this subdirectory is explicitly deployed as independent signer.
// Existing Dyad V2 root uses a different function; it never imports this file.
import {nativeRuntime} from '../src/native/runtime.mjs';
export default {async fetch(req){
 const handler=nativeRuntime();
 if(!handler)return Response.json({code:'native-wallet-paused'},{status:503,headers:{'Cache-Control':'no-store'}});
 const u=new URL(req.url);
 const path=u.searchParams.get('__native_path');
 if(u.searchParams.getAll('__native_path').length!==1||!path||!/^\/api\/native-wallet\/[a-z/-]+$/.test(path)||path.includes('//'))return new Response(null,{status:404});
 u.pathname=path;u.searchParams.delete('__native_path');
 return handler(new Request(u,{method:req.method,headers:req.headers,...(req.body?{body:req.body,duplex:'half'}:{})}));
}};
