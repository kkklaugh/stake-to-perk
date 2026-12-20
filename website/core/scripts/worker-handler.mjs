const proofHashes={
 publish:"0633e6056ffc1699263d3a767a81e546ac3899bc9e1e1ed1e9d8104d956d961a",
 join:"a46c67a15f44e70ec1b0cc6a4de6125c48333d87459bbe45c7032f29600eb08f"
};
const proofCache=new Map();
async function proof(req,action){
 if(req.method!=="GET")return new Response(null,{status:405,headers:{allow:"GET"}});
 const hash=proofHashes[action],hit=proofCache.get(action);
 if(hit&&Date.now()<hit.until)return Response.json(hit.data,{headers:{"cache-control":"public, max-age=30"}});
 try{
  const r=await fetch("https://preprod.koios.rest/api/v1/tx_info",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({_tx_hashes:[hash]}),signal:AbortSignal.timeout(8500)});
  if(!r.ok)throw Error();
  const rows=await r.json(),row=rows?.[0];
  if(!Array.isArray(rows)||rows.length!==1||row?.tx_hash!==hash||!Number.isSafeInteger(row.block_height)||row.block_height<1||row.valid_contract===false)throw Error();
  const data={action,hash,block:row.block_height,status:"included",network:"preprod"};
  proofCache.set(action,{data,until:Date.now()+60000});
  return Response.json(data,{headers:{"cache-control":"public, max-age=30"}});
 }catch{return Response.json({network:"preprod",status:"unavailable"},{status:503,headers:{"cache-control":"no-store"}});}
}
const bytes = new Map();
const responseHeaders=(type,maxAge)=>({'content-type':type,'cache-control':maxAge,'content-security-policy':CSP,'x-content-type-options':'nosniff','referrer-policy':'no-referrer'});
export default {async fetch(req){
 const path=new URL(req.url).pathname;
 const match=/^\/api\/preprod-proof\/(publish|join)$/.exec(path);
 if(match)return proof(req,match[1]);
 if(req.method!=='GET'&&req.method!=='HEAD')return new Response(null,{status:405,headers:{allow:'GET, HEAD'}});
 if(path==='/dashboard'||path==='/dashboard/'||path==='/dashboard.html')return new Response(null,{status:302,headers:{location:'/#dashboard','cache-control':'no-cache'}});
 const key=path==='/'?'/index.html':path==='/preprod-layout'||path==='/preprod-layout/'?'/parity/index.html':path==='/preprod'||path==='/preprod/'?'/preprod.html':path;
 if(!Object.hasOwn(ASSETS,key))return new Response('Not found',{status:404});
 const {mime,base64}=ASSETS[key];
 if(!bytes.has(key))bytes.set(key,Uint8Array.from(atob(base64),c=>c.charCodeAt(0)));
 const data=bytes.get(key);
 const headers=responseHeaders(mime,'public, max-age=300');
 if(key==="/practice")headers["content-security-policy"]=CSP.replace("connect-src 'self'","connect-src 'none'");
 let body=data,status=200;
 if(mime==='video/mp4'){
  headers['accept-ranges']='bytes';
  const raw=req.headers.get('range');
  if(raw){
   const m=/^bytes=(\d*)-(\d*)$/.exec(raw);
   let first=m?.[1]?Number(m[1]):m?.[2]?Math.max(0,data.length-Number(m[2])):NaN;
   let last=(m?.[1]&&m?.[2])?Math.min(data.length-1,Number(m[2])):data.length-1;
   if(!m||!Number.isSafeInteger(first)||!Number.isSafeInteger(last)||first<0||last<first||first>=data.length){
    headers['content-range']='bytes */'+data.length;
    return new Response(null,{status:416,headers});
   }
   body=data.subarray(first,last+1);status=206;
   headers['content-range']='bytes '+first+'-'+last+'/'+data.length;
  }
 }
 headers['content-length']=String(body.byteLength);
 return new Response(req.method==='HEAD'?null:body,{status,headers});
}};
