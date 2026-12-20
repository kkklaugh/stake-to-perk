import creator from './creator-runtime.mjs';

const opaque='1'.repeat(64); // internal capability only; never gates a user identity
let count=0,since=0;
export async function creatorOnDemo(request){
 const url=new URL(request.url), ORIGIN=url.origin;
 if(url.origin!==ORIGIN||request.method!=="POST"||request.headers.get("origin")!==ORIGIN)
  return Response.json({error:"Wrong Preprod site or method."},{status:403});
 if(Date.now()-since>60_000){since=Date.now();count=0;}
 if(++count>40)return Response.json({error:"Preprod is busy. Please retry in a minute."},{status:429});
 url.pathname="/creator";
 const headers=new Headers(request.headers);headers.set("Authorization","Basic "+btoa("creator:"+opaque));
 return creator.fetch(new Request(url,{method:"POST",headers,body:request.body,duplex:"half"}),{CREATOR_ORIGIN:ORIGIN,CREATOR_PASSWORD:opaque});
}
