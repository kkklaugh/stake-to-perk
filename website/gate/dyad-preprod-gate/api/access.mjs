import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {paymentCredential,verifyWalletProof} from './wallet-proof.mjs';

const secureHeaders = {'Cache-Control':'no-store, private','X-Content-Type-Options':'nosniff'};
const json = (code, status = 200, data = {}, headers = {}) =>
  Response.json({code,...data}, {status, headers:{...secureHeaders,...headers}});
const bytes = n => randomBytes(n).toString('base64url');

function tokenSigner(secret) {
  const mac = body => createHmac('sha256', secret).update(body).digest();
  return {
    seal(value) {
      const body = Buffer.from(JSON.stringify(value)).toString('base64url');
      return body + '.' + mac(body).toString('base64url');
    },
    open(token, kind, audience) {
      if (typeof token !== 'string' || token.length > 4200 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
      const [body, encoded] = token.split('.');
      const supplied = Buffer.from(encoded,'base64url');
      if (supplied.length !== 32 || !timingSafeEqual(supplied,mac(body))) return null;
      try {
        const value = JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
        return value.v === 1 && value.kind === kind && value.network === 'preprod' && value.aud === audience ? value : null;
      } catch { return null; }
    },
  };
}

function browserId(req) {
  return /(?:^|;\s*)__Host-dyad-gate=([A-Za-z0-9_-]{43})(?:;|$)/.exec(req.headers.get('cookie') ?? '')?.[1];
}
function consent(v) {
  return Buffer.from([
    'Stake to Perk — verify Preprod membership',
    'Sign a message only. This does not submit a transaction.',
    'Site: '+v.aud, 'Network: preprod', 'Plan: '+v.policy, 'Publication: '+v.publication,
    'Payment address: '+v.address, 'Nonce: '+v.nonce, 'Expires: '+new Date(v.expires).toISOString(),
  ].join('\n'), 'utf8');
}

const memberNote = {
  title:'Studio Notes · The first mock-up',
  body:'The fictional Paper & Pine studio made its first palette from three discarded paper samples.',
  titleZh:'工作室手記・第一個原型',
  bodyZh:'虛構的紙松工作室用三張廢棄色紙，做出了第一套配色。',
};

export function createAccess({ledger, store, secret, clocks = Date.now}) {
  if (!Buffer.isBuffer(secret) || secret.length !== 32 || !store?.claim) throw new Error('Gate challenge storage not configured');
  const {seal,open} = tokenSigner(secret);
  async function reveal(invite, grant, receipt) {
    if (grant.payment !== receipt.proof.payment || grant.policy !== invite.planPolicyId ||
        grant.publication !== invite.plan.publicationTxHash) return json('ineligible',403);
    const fact = await ledger.eligibility(invite,grant.payment,receipt.proof);
    return json('unlocked',200,{content:memberNote, proof:fact, displayMs:20000});
  }

  return async request => {
    const url = new URL(request.url);
    if (request.method !== 'POST') return json('method',405);
    if (url.protocol !== 'https:' || request.headers.get('origin') !== url.origin ||
        request.headers.get('content-type')?.split(';')[0] !== 'application/json') return json('origin',403);
    const path = url.pathname.slice('/api/member-gate/'.length);
    try {
      const reader = request.body?.getReader();
      if (!reader) return json('invalid-request',400);
      let buffer = Buffer.alloc(0);
      while (true) {
        const {done,value} = await reader.read();
        if (done) break;
        if (buffer.length + value.byteLength > 150000) {
          await reader.cancel();
          return json('invalid-request',413);
        }
        buffer = Buffer.concat([buffer,Buffer.from(value)]);
      }
      const body = JSON.parse(buffer.toString('utf8'));
      let invite;
      try { invite = ledger.parseInvite(body.invite); } catch { return json('invalid-invite',400); }
      const audience = url.origin;
      const token = {v:1,network:'preprod',aud:audience};
      const policy = invite.planPolicyId;
      const publication = invite.plan.publicationTxHash;
      if (path === 'inspect') return json('plan',200,await ledger.inspect(invite));
      if (path === 'prepare') {
        if (typeof body.amount !== 'string' || !/^[1-9][0-9]{0,12}$/.test(body.amount)) return json('invalid-amount',400);
        if (body.wallet?.networkId !== 0) return json('wallet-address',400);
        try { paymentCredential(body.wallet.changeAddress); } catch { return json('wallet-address',400); }
        const {proof,...preview} = await ledger.prepare(invite,body.wallet,body.amount);
        return json('prepared',200,{...preview,receipt:seal({...token,kind:'join',proof})});
      }
      if (!['challenge','verify','refresh'].includes(path)) return json('missing',404);
      const receipt = open(body.receipt,'join',audience);
      if (!receipt || receipt.proof.policy !== policy || receipt.proof.publication !== publication) return json('missing-bound-join',403);
      const browser = browserId(request);
      if (path === 'challenge') {
        let payment;
        try { payment = paymentCredential(body.address); } catch { return json('wallet-address',400); }
        if (payment !== receipt.proof.payment) return json('ineligible',403);
        const browserKey = browser ?? bytes(32);
        const claim = {...token,kind:'challenge',policy,publication,join:receipt.proof.tx,address:body.address,payment,browser:browserKey,nonce:bytes(32),expires:clocks()+90000};
        return json('challenge',200,{challenge:seal(claim),message:consent(claim).toString('hex')},{
          'Set-Cookie':'__Host-dyad-gate='+browserKey+'; Path=/; Secure; HttpOnly; SameSite=Strict',
        });
      }
      const grant = open(path==='verify'?body.challenge:body.session,path==='verify'?'challenge':'session',audience);
      if (!grant || !browser || grant.browser !== browser || grant.policy !== policy || grant.publication !== publication ||
          grant.join !== receipt.proof.tx || !Number.isSafeInteger(grant.expires) || clocks()>=grant.expires) return json('expired-proof',401);
      if (path==='refresh') return await reveal(invite,grant,receipt);
      if (!verifyWalletProof(body.signature,grant.address,consent(grant))) return json('invalid-wallet-proof',403);
      if (!await store.claim(grant.nonce, grant.expires)) return json('used-proof',409);
      if (clocks() >= grant.expires) return json('expired-proof',401);
      const result = await reveal(invite,grant,receipt);
      if (!result.ok) return result;
      return json('unlocked',200,{...await result.json(),session:seal({...grant,kind:'session',expires:clocks()+120000})});
    } catch (e) {
      if (e?.code==='pending') return json('pending',409);
      if (e?.code==='principal-spent') return json('principal-spent',403);
      if (e?.code==='join-expired') return json('join-expired',410);
      if (e?.code==='ineligible') return json('ineligible',403);
      if (e instanceof SyntaxError) return json('invalid-request',400);
      return json('unavailable',503);
    }
  };
}

export function redisNonceStore(url, credential) {
  const target = new URL(url);
  if (target.protocol !== 'https:' || !target.hostname.endsWith('.upstash.io') || target.origin !== url || !credential) throw new Error('Invalid nonce storage configuration');
  return {async claim(nonce, expires) {
    const remaining = expires - Date.now();
    if (!Number.isSafeInteger(expires) || remaining>100000) throw new Error('Invalid nonce TTL');
    if (remaining <= 0) return false;
    const ttl = Math.ceil(remaining/1000)+2;
    const r = await fetch(target,{method:'POST',headers:{Authorization:'Bearer '+credential,'Content-Type':'application/json'},
      body:JSON.stringify(['SET','dyad:preprod:gate:nonce:'+nonce,'1','NX','EX',ttl]),signal:AbortSignal.timeout(5000),redirect:'error'});
    if (!r.ok) throw new Error('Nonce storage unavailable');
    const data = await r.json();
    if (data.result === 'OK') return true;
    if (data.result === null) return false;
    throw new Error('Unverifiable nonce storage response');
  }};
}
