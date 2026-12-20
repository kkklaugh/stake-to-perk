import {createPrivateKey,sign} from 'node:crypto';
const base='https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site';
export async function remember(db,body){
 if(body.network!=='preprod'||body.action!=='join'||!/^[a-f0-9]{64}$/.test(body.txHash)||!/^[1-9][0-9]{0,14}$/.test(body.principalLovelace)||process.env.VERCEL_ENV!=='production')return;
 const message=[body.txHash,body.principalLovelace,Date.now()].join('.');
 const key=createPrivateKey({type:'pkcs8',format:'der',key:Buffer.from(process.env.DYAD_STATS_SIGNING_KEY,'base64')});
 const sig=sign(null,Buffer.from(message),key).toString('base64');
 const r=await fetch(base+'/api/volume-candidate',{method:'POST',headers:{'X-Dyad-Signature':sig},body:message,redirect:'error',signal:AbortSignal.timeout(5000)});
 if(r.status!==204)throw Error('Volume recording unavailable');
}
export function confirm(){}
export async function volume(){
 if(process.env.VERCEL_ENV!=="production")return Response.json({status:"unavailable"},{status:503,headers:{"cache-control":"no-store"}});
 try{
  const r=await fetch(base+'/api/stake-exchange',{signal:AbortSignal.timeout(15000),redirect:'error',cache:'no-store'});
  const json=await r.json();
  if(!r.ok||json.network!=='preprod'||json.status!=='verified'||!/^\d+$/.test(json.lovelace))throw Error();
  return Response.json(json,{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({status:'unavailable'},{status:503})}
}
