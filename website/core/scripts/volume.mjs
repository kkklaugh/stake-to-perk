import {createPrivateKey,sign} from 'node:crypto';
import {evergreenSubscriptionVolume} from './evergreen.mjs';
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
let last=null,inFlight=null;
async function verifiedLegacyVolume(){
  const response=await fetch(base+'/api/stake-exchange',{signal:AbortSignal.timeout(15000),redirect:'error',cache:'no-store'});
  const json=await response.json();
  if(!response.ok||json.network!=='preprod'||json.status!=='verified'||!/^\d+$/.test(json.lovelace)||!Number.isSafeInteger(json.observedTipBlock)||!Number.isFinite(Date.parse(json.observedAt)))throw Error('legacy volume');
  return json;
}
async function combined(){
  const [legacy,evergreen]=await Promise.all([verifiedLegacyVolume(),evergreenSubscriptionVolume()]);
  if(!/^\d+$/.test(evergreen.lovelace)||!Number.isSafeInteger(evergreen.observedTipBlock)||!Number.isFinite(Date.parse(evergreen.observedAt)))throw Error('V2 volume');
  return {network:'preprod',status:'verified',lovelace:(BigInt(legacy.lovelace)+BigInt(evergreen.lovelace)).toString(),
    legacyLovelace:legacy.lovelace,evergreenLovelace:evergreen.lovelace,evergreenJoinCount:evergreen.count,
    observedAt:new Date(Math.min(Date.parse(legacy.observedAt),Date.parse(evergreen.observedAt))).toISOString(),
    observedTipBlock:Math.min(legacy.observedTipBlock,evergreen.observedTipBlock)};
}
export async function volume(){
  const headers={'Cache-Control':'no-store'};
  if(process.env.VERCEL_ENV!=='production')return Response.json({status:'unavailable'},{status:503,headers});
  if(last&&Date.now()-last.checked<15000)return Response.json(last.value,{headers});
  try{
    if(!inFlight)inFlight=combined().then(value=>{last={value,checked:Date.now()};return value;}).finally(()=>{inFlight=null;});
    return Response.json(await inFlight,{headers});
  }catch{
    // Never report the legacy-only amount as the combined verified total.
    return Response.json(last?{...last.value,stale:true}:{status:'unavailable'},{status:last?200:503,headers});
  }
}
