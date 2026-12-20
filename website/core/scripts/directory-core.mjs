import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';

const policyPattern = /^[a-f0-9]{56}$/;
const txPattern = /^[a-f0-9]{64}$/;
const addressPattern = /^00[a-f0-9]{112}$/;
const noncePattern = /^[A-Za-z0-9_-]{22}$/;
const lifetime = 90_000;
const headers = {'Cache-Control':'no-store'};
const json = (data,status=200) => Response.json(data,{status,headers});

function validEntry(entry) {
  return policyPattern.test(entry?.policy) && txPattern.test(entry?.publicationTxHash) &&
    Number.isSafeInteger(entry?.publicationBlock) && entry.publicationBlock > 0 &&
    /^[1-9][0-9]{0,12}$/.test(entry?.minimum) && policyPattern.test(entry?.owner);
}
function publicEntry({policy,publicationTxHash,publicationBlock,minimum}) {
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

export function createDirectory({store, secret, verifyProof, inspectPlan, clock=Date.now}) {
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
      'Stake to Perk shared directory', claim.action === 'publish' ? 'Publish plan summary' : 'Unlist plan',
      claim.network, claim.origin, claim.policy, claim.address, claim.nonce, new Date(claim.expires).toISOString()
    ].join('\n'));
  }

  return async function directory(req) {
    const url = new URL(req.url);
    const name = url.pathname.split('/').at(-1);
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
      const {action,address,policy} = input;
      if (!['publish','unlist'].includes(action) || !addressPattern.test(address) || !policyPattern.test(policy)) {
        return json({code:'bad-request'},400);
      }
      const claim = {action,address,policy,origin:url.origin,network:'preprod',
        nonce:randomBytes(16).toString('base64url'),expires:clock()+lifetime};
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
        listing = {...publicEntry(plan),owner};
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
        const entries = state.entries.filter(row=>row.policy!==claim.policy);
        if (listing) entries.unshift(listing);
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
