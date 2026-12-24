import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {evaluateAccess, evaluateEligibility, getTier, hash32, merchantId, network, walletIdentity, isSelf} from './evergreen-policy.mjs';

export const partnerPath = /^\/api\/partner\/v1\/(challenge|verify|check)$/;
const partnerId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const subjectId = /^[A-Za-z0-9_-]{1,128}$/;
const validSubject = value => typeof value==='string' && subjectId.test(value);
const poolId = /^pool1[0-9a-z]{51}$/;
const ttl = 90_000;
const sessionTTL = 15*60_000;
const accessTTL = 30_000;
const headers = {'cache-control':'no-store, private','x-content-type-options':'nosniff','referrer-policy':'no-referrer'};
const reply = (body,status=200) => Response.json({network,apiVersion:'1',...body},{status,headers});
const reject = (code,status=400) => reply({code,eligible:false},status);
const digest = value => createHash('sha256').update(value).digest();
const equal = (a,b) => a.length===b.length && timingSafeEqual(a,b);

// Only a server-side, environment-scoped registry can authorize a partner.
// Store SHA-256 of a 256-bit random bearer credential, never its plaintext.
export function parsePartnerConfig(raw) {
  if (!raw || raw.length > 24_000) return [];
  const entries=JSON.parse(raw);
  if (!Array.isArray(entries) || entries.length>48) throw Error('partner-config');
  const seen=new Set(), keys=new Set();
  return entries.map(p=>{
    if (!p || !partnerId.test(p.id??'') || !merchantId.test(p.shop??'') ||
        !hash32.test(p.keyHash??'') || (p.pool!=null&&!poolId.test(p.pool)) ||
        seen.has(p.id) || keys.has(p.keyHash)) throw Error('partner-config');
    seen.add(p.id); keys.add(p.keyHash);
    return {id:p.id,shop:p.shop,keyHash:p.keyHash,pool:p.pool??null};
  });
}

function authenticate(req,config){
  const auth=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization')??'');
  if(!auth)return null;
  const actual=digest(auth[1]);
  return config.find(p=>equal(actual,Buffer.from(p.keyHash,'hex')))??null;
}
async function body(req){
  if(req.headers.get('content-type')?.split(';')[0]!=='application/json'||!req.body)throw Error('body');
  const reader=req.body.getReader(), chunks=[]; let len=0;
  for(;;){
    const {value,done}=await reader.read(); if(done)break;
    if((len+=value.length)>16_384){await reader.cancel();throw Error('size');}
    chunks.push(value);
  }
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('body');
  return value;
}
const message = c => Buffer.from(['Dyad Partner Membership v1','Network: preprod','Audience: '+c.origin,
  'Partner: '+c.partner,'Merchant: '+c.shop,'Member: '+c.subject,'Wallet: '+c.address,
  'Nonce: '+c.nonce,'Expires: '+new Date(c.expires).toISOString(),
  'This is a free identity verification, not a transaction.'].join('\n'));
const fingerprint = p => digest(JSON.stringify([p.id,p.shop,p.pool,p.keyHash])).toString('hex');
const unchanged = (a,b) => JSON.stringify(a)===JSON.stringify(b);

export function createPartnerApi({config=[],secret,read,consume,verifyProof,chain,clock=Date.now}){
  const mac=(purpose,payload)=>createHmac('sha256',secret).update('dyad-partner-v1:'+purpose+':').update(payload).digest();
  const seal=(purpose,claim)=>{
    const payload=Buffer.from(JSON.stringify(claim)).toString('base64url');
    return payload+'.'+mac(purpose,payload).toString('base64url');
  };
  const open=(purpose,token,p,origin)=>{
    try{
      if(typeof token!=='string'||token.length>4096||! /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token))return null;
      const [payload,sig]=token.split('.');
      if(!equal(Buffer.from(sig,'base64url'),mac(purpose,payload)))return null;
      const c=JSON.parse(Buffer.from(payload,'base64url'));
      return c.origin===origin&&c.partner===p.id&&c.shop===p.shop&&c.config===fingerprint(p)&&
        Number.isSafeInteger(c.expires)&&clock()<c.expires&&validSubject(c.subject)&&walletIdentity(c.address)?c:null;
    }catch{return null;}
  };
  const findShop=async p=>(await read()).state.shops.find(s=>s.id===p.shop&&s.public&&s.offers.length);
  async function status(p,shop,c){
    const owner=walletIdentity(shop.address),member=walletIdentity(c.address);
    const details={partnerId:p.id,merchantId:p.shop,subject:c.subject};
    if(isSelf(member,owner))return {...details,status:'inactive',eligible:false,tier:null,eligibleLovelace:'0',validUntil:null,reason:'same-role'};
    // Never infer membership merely from a public address or a historical receipt.
    const evidence=await chain.observe(owner,member);
    const currentPool=await chain.delegatedPool(owner.stake);
    const common={...details,observedAt:new Date(clock()).toISOString(),currentEpoch:evidence.currentEpoch??null,poolId:currentPool};
    const denied=(state,reason)=>({...common,status:state,eligible:false,tier:null,eligibleLovelace:'0',validUntil:null,reason});
    if(!currentPool)return denied('inactive','not-delegated');
    if(p.pool&&currentPool!==p.pool)return denied('wrong_pool','pool-changed');
    if(evidence.currentPool&&evidence.currentPool!==currentPool)throw Error('pool changed during check');
    // A configured SPO may grant instant access under existing activation rules;
    // snapshot-qualified access must also refer to that pool's active distribution.
    const matching=p.pool&&evidence.activePool!==p.pool ? {...evidence,activeEpoch:null,activeStake:null} : evidence;
    const freeLegacy=!shop.activationFee&&matching.currentlyDelegated===true;
    const value=evaluateAccess({offers:shop.offers,...matching,freeLegacy});
    if(value.state!=='eligible')return denied(value.state==='pending'?'pending':'inactive',
      value.state==='pending'?'awaiting-confirmation-or-snapshot':'no-eligible-position');
    const qualifying=matching.positions.filter(pos=>evaluateAccess({offers:shop.offers,...matching,positions:[pos],freeLegacy}).tier===value.tier);
    // V2 recognizes a single exact position; do not double count multiple or spent outputs.
    const pos=qualifying.sort((a,b)=>BigInt(a.lovelace)>BigInt(b.lovelace)?-1:BigInt(a.lovelace)<BigInt(b.lovelace)?1:0)[0];
    if(!pos||!getTier(value.tier))throw Error('position');
    return {...common,status:'active',eligible:true,tier:value.tier,eligibleLovelace:pos.lovelace,
      validUntil:new Date(Math.min(clock()+accessTTL,c.expires)).toISOString(),
      evidence:{txHash:pos.txHash,outputIndex:pos.outputIndex,confirmedBlock:pos.block??null,
        snapshotEpoch:evaluateEligibility({offers:shop.offers,...matching,positions:[pos]}).state==='eligible'?matching.activeEpoch:null,activationPaid:pos.activationLovelace??null},reason:null};
  }
  return async req=>{
    if(!config.length)return reject('partner-unavailable',503);
    const url=new URL(req.url),action=partnerPath.exec(url.pathname)?.[1];
    if(!action||req.method!=='POST')return reject('method',405);
    if(url.protocol!=='https:'||req.headers.has('origin'))return reject('server-only',403);
    const p=authenticate(req,config);
    if(!p)return reject('unauthorized',401);
    let input;
    try{input=await body(req);}catch{return reject('bad-request');}
    try{
      if(action==='challenge'){
        if(!validSubject(input.subject)||!walletIdentity(input.address))return reject('bad-request');
        if(!await findShop(p))return reject('merchant-unavailable',404);
        const c={partner:p.id,shop:p.shop,config:fingerprint(p),origin:url.origin,subject:input.subject,address:input.address,
          nonce:randomBytes(16).toString('base64url'),expires:clock()+ttl};
        return reply({challenge:seal('challenge',c),message:message(c).toString('hex'),expiresAt:new Date(c.expires).toISOString()});
      }
      const c=open(action==='verify'?'challenge':'session',action==='verify'?input.challenge:input.session,p,url.origin);
      if(!c||input.subject!==c.subject)return reject('invalid-proof',403);
      if(action==='verify'&&!verifyProof(input.signature,c.address,message(c)))return reject('invalid-proof',403);
      const shop=await findShop(p);
      if(!shop)return reject('merchant-unavailable',404);
      if(action==='verify'){
        // Atomically consume the nonce via the existing catalog CAS. The
        // resulting session is bound to the partner, subject, merchant & origin.
        const sessionClaim={...c,expires:clock()+sessionTTL};
        const value=await status(p,shop,sessionClaim);
        return consume(c,shops=>{
          if(!unchanged(shops.find(s=>s.id===shop.id),shop))return {error:'changed'};
          return {reply:reply({...value,session:seal('session',sessionClaim),sessionExpiresAt:new Date(sessionClaim.expires).toISOString()})};
        });
      }
      const value=await status(p,shop,c);
      if(!unchanged(await findShop(p),shop))return reject('changed',409);
      if(clock()>=c.expires)return reject('invalid-proof',403);
      return reply(value);
    }catch{return reject('chain-or-directory-unavailable',503);}
  };
}
