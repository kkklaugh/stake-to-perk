import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

const policyPattern = /^[a-f0-9]{56}$/;
const txPattern = /^[a-f0-9]{64}$/;
const addressPattern = /^00[a-f0-9]{112}$/;
const noncePattern = /^[A-Za-z0-9_-]{22}$/;
const lifetime = 90_000;
const headers = {'Cache-Control':'no-store'};
const json = (data,status=200) => Response.json(data,{status,headers});

function normalizeMerchantName(value) {
  if (typeof value !== 'string' || value.length>128 || !/^[\p{L}\p{M}\p{N} .,&'’()·・-]+$/u.test(value)) return null;
  const name = value.normalize('NFC').trim().replace(/ +/g,' ');
  return [...name].length <= 40 && /[\p{L}\p{N}]/u.test(name) ? name : null;
}
function normalizePlanName(value) {
  if(typeof value!=='string'||value.length>150||/[\p{Cc}\p{Cf}<>]/u.test(value)) return null;
  const name=value.normalize('NFC').trim().replace(/ +/g,' ');
  return name&&[...name].length<=60 ? name : null;
}
function validEntry(entry) {
  return policyPattern.test(entry?.policy) && txPattern.test(entry?.publicationTxHash) &&
    Number.isSafeInteger(entry?.publicationBlock) && entry.publicationBlock > 0 &&
    /^[1-9][0-9]{0,12}$/.test(entry?.minimum) && policyPattern.test(entry?.owner) &&
    (entry.merchantName===undefined || (entry.merchantName!==null && normalizeMerchantName(entry.merchantName)===entry.merchantName)) &&
    (entry.planName===undefined || (entry.planName!==null && normalizePlanName(entry.planName)===entry.planName));
}
function planSummary({policy,publicationTxHash,publicationBlock,minimum}) {
  return {policy,publicationTxHash,publicationBlock,minimum};
}

async function body(req) {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') throw Error('content-type');
  const stream = req.body?.getReader();
  if (!stream) throw Error('empty');
  const chunks = [];
  let size = 0;
  for (;;) {
    const {done,value} = await stream.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16000) { await stream.cancel(); throw Error('too large'); }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}

export function createDirectory({store, secret, verifyProof, inspectPlan, recoverListedPlan, clock=Date.now}) {
  function publicEntry(entry) {
    const merchantId=createHmac('sha256',secret).update('dyad-directory-merchant:v1:'+entry.owner).digest('hex').slice(0,32);
    return {...planSummary(entry),merchantId,merchantName:entry.merchantName ?? null,...(entry.planName?{planName:entry.planName}:{})};
  }
  const mac = token => createHmac('sha256',secret).update(token).digest();
  function seal(claim) {
    const token = Buffer.from(JSON.stringify(claim)).toString('base64url');
    return token+'.'+mac(token).toString('base64url');
  }
  function readClaim(value,origin) {
    if (typeof value !== 'string' || value.length > 1500) return null;
    const parts = value.split('.');
    if (parts.length !== 2 || !parts.every(part=>/^[A-Za-z0-9_-]+$/.test(part))) return null;
    const [token,signature] = parts;
    const tag = Buffer.from(signature,'base64url');
    if (tag.length !== 32 || !timingSafeEqual(tag,mac(token))) return null;
    const claim = JSON.parse(Buffer.from(token,'base64url'));
    return claim.network === 'preprod' && claim.origin === origin && clock() < claim.expires ? claim : null;
  }
  function message(claim) {
    return Buffer.from([
      'Stake to Perk shared directory', claim.action === 'publish' ? 'Publish plan for public subscription' : 'Unlist plan',
      claim.network, claim.origin, claim.policy, claim.address,
      ...(claim.merchantName===undefined ? [] : ['Merchant name: '+claim.merchantName]),
      ...(claim.planName===undefined ? [] : ['Plan name: '+claim.planName]), claim.nonce, new Date(claim.expires).toISOString()
    ].join('\n'));
  }

  return async function directory(req) {
    const url = new URL(req.url);
    const name = url.pathname.split('/').at(-1);
    if (req.method === 'GET' && name === 'offer') {
      const policy=url.searchParams.get('policy')??'';
      if(!policyPattern.test(policy)) return json({code:'bad-request'},400);
      try{
        const {entries}=(await store.read()).state;
        const entry=entries.find(e=>e.policy===policy);
        if(!entry) return json({code:'not-listed'},404);
        const invite=entry.offer??await recoverListedPlan(entry);
        const verified=await inspectPlan(invite);
        if(!verified.ok) return json({code:'offer-unverified'},503);
        const plan=await verified.json();
        if(plan.policy!==policy||plan.merchantId!==entry.owner||plan.publicationTxHash!==entry.publicationTxHash||plan.minimum!==entry.minimum)
          return json({code:'offer-unverified'},503);
        // Recheck listing after the chain query so unlisting wins.
        if(!(await store.read()).state.entries.some(e=>e.policy===policy&&e.publicationTxHash===entry.publicationTxHash)) return json({code:'not-listed'},404);
        return json({network:'preprod',policy,status:plan.status,joinable:plan.joinable===true,
          ...(plan.joinable===true?{subscriptionPath:'/demo#plan='+Buffer.from(JSON.stringify({...invite,...(entry.planName?{planName:entry.planName}:{})})).toString('base64url')}: {})});
      } catch { return json({code:'offer-unverified'},503); }
    }
    if (req.method === 'GET' && name === 'directory') {
      try {
        const {entries} = (await store.read()).state;
        return json({network:'preprod',listings:entries.map(publicEntry)});
      } catch { return json({code:'directory-unavailable'},503); }
    }
    if (req.method !== 'POST' || req.headers.get('origin') !== url.origin) return json({code:'origin'},403);
    let input;
    try {
      input = await body(req);
      if (!input || typeof input !== 'object') throw Error();
    } catch { return json({code:'bad-request'},400); }

    if (name === 'challenge') {
      const {action,address,policy,merchantName:rawName,planName:rawPlanName} = input;
      const merchantName = rawName===undefined ? undefined : normalizeMerchantName(rawName);
      const planName=rawPlanName===undefined?undefined:normalizePlanName(rawPlanName);
      if (!['publish','unlist'].includes(action) || !addressPattern.test(address) || !policyPattern.test(policy) ||
          (rawName!==undefined && (action!=='publish' || merchantName===null)) ||
          (rawPlanName!==undefined && (action!=='publish'||planName===null))) {
        return json({code:'bad-request'},400);
      }
      const claim = {action,address,policy,origin:url.origin,network:'preprod',
        ...(merchantName===undefined ? {} : {merchantName}),...(planName===undefined?{}:{planName}), nonce:randomBytes(16).toString('base64url'),expires:clock()+lifetime};
      return json({challenge:seal(claim),message:message(claim).toString('hex')});
    }
    if (name !== 'update') return json({code:'not-found'},404);
    const claim = readClaim(input.challenge,url.origin);
    if (!claim || !verifyProof(input.signature,claim.address,message(claim))) return json({code:'proof'},403);
    const owner = claim.address.slice(2,58);

    try {
      let listing;
      if (claim.action === 'publish') {
        const checked = await inspectPlan(input.invite);
        if (!checked.ok) return json({code:'publication-unverified'},checked.status===503?503:409);
        const plan = await checked.json();
        if (plan.network !== 'preprod' || plan.merchantId !== owner || plan.policy !== claim.policy) {
          return json({code:'owner-mismatch'},403);
        }
        listing = {...planSummary(plan),owner};
        // Only whitelist the ledger manifest fields for new publicly listed plans.
        const p=input.invite?.plan;
        if(p?.terms&&p?.seedUtxo&&p?.settings){
          const {creator,stake,minimum,firstHeight,periodBlocks,periods}=p.terms;
          const {txHash,outputIndex}=p.seedUtxo;
          const {policyId,tokenName,address}=p.settings;
          const offer={network:'preprod',planPolicyId:plan.policy,plan:{
            terms:{creator,stake,minimum,firstHeight,periodBlocks,periods},
            seedUtxo:{txHash,outputIndex},settings:{policyId,tokenName,address},
            publicationTxHash:plan.publicationTxHash,stakeAddress:p.stakeAddress,publicationPool:p.publicationPool
          }};
          if(!policyPattern.test(creator)||!policyPattern.test(stake)||!/^[1-9][0-9]{0,12}$/.test(minimum)||
            ![firstHeight,periodBlocks,periods,outputIndex].every(Number.isSafeInteger)||!txPattern.test(txHash)||
            !policyPattern.test(policyId)||tokenName!=='73657474696e6773'||!/^addr_test1[a-z0-9]{20,100}$/.test(address)||
            !/^stake_test1[a-z0-9]{20,100}$/.test(p.stakeAddress??'')||!/^pool1[a-z0-9]{20,100}$/.test(p.publicationPool??'')||
            JSON.stringify(offer).length>2500) throw Error('invalid offer');
          listing.offer=offer;
        }
        if (!validEntry(listing)) throw Error('invalid-plan-summary');
      }

      for (let count=0;count<3;count++) {
        const {state,version} = await store.read();
        const now = clock();
        if (now >= claim.expires) return json({code:'expired'},409);
        const consumed = state.consumed.filter(([,expires])=>expires>now);
        if (consumed.some(([nonce])=>nonce===claim.nonce)) return json({code:'used'},409);
        if (consumed.length>=50) return json({code:'directory-busy'},429);
        const current = state.entries.find(row=>row.policy===claim.policy);
        if ((current && current.owner!==owner) || (!listing && !current)) return json({code:'not-listed'},404);
        let entries = state.entries.filter(row=>row.policy!==claim.policy);
        if (listing) {
          const planName=claim.planName??current?.planName;
          if(planName!==undefined)listing={...listing,planName};
          const merchantName = claim.merchantName ?? state.entries.find(row=>row.owner===owner && row.merchantName)?.merchantName;
          if (merchantName!==undefined) {
            listing = {...listing,merchantName};
            if (claim.merchantName!==undefined) entries=entries.map(row=>row.owner===owner ? {...row,merchantName} : row);
          }
          entries.unshift(listing);
        }
        if (entries.length>48) return json({code:'directory-full'},409);
        if (await store.write(version,{version:1,entries,consumed:[...consumed,[claim.nonce,claim.expires]]})) {
          return json({network:'preprod',policy:claim.policy,published:Boolean(listing)});
        }
      }
      return json({code:'directory-busy'},409);
    } catch { return json({code:'directory-unavailable'},503); }
  };
}

export function checkDirectoryState(value) {
  if (value?.version !== 1 || !Array.isArray(value.entries) || value.entries.length > 48 ||
      !value.entries.every(validEntry) || new Set(value.entries.map(e=>e.policy)).size !== value.entries.length ||
      !Array.isArray(value.consumed) || value.consumed.length > 50 ||
      !value.consumed.every(row=>Array.isArray(row) && row.length===2 && noncePattern.test(row[0]) && Number.isSafeInteger(row[1]))) {
    throw Error('invalid-directory-state');
  }
  return value;
}
