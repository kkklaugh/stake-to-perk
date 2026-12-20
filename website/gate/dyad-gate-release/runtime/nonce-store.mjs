import {createHash} from 'node:crypto';

const ttlMax = 100_000;
const operationsLimit = 150;
const perMinuteLimit = 4;
const statePathPattern = /^dyad-gate-(?:preview|public)\/nonces-[A-Za-z0-9_-]{24,80}\.json$/;
const noncePattern = /^[A-Za-z0-9_-]{43}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const maxEntries = 16;
const maxSize = 2500;

export function emptyNonceState() {
  return {version:1,month:0,monthUses:0,minute:0,minuteUses:0,consumed:[]};
}

function currentMonth(ms) {
  const now = new Date(ms);
  return now.getUTCFullYear()*12 + now.getUTCMonth();
}

function readState(value, now) {
  if (value?.version !== 1 || !Number.isSafeInteger(value.month) || value.month < 0 || value.month > currentMonth(now) ||
      !Number.isSafeInteger(value.minute) || value.minute < 0 || value.minute > Math.floor(now/60_000) ||
      !Number.isSafeInteger(value.monthUses) || value.monthUses < 0 || value.monthUses > operationsLimit ||
      !Number.isSafeInteger(value.minuteUses) || value.minuteUses < 0 || value.minuteUses > perMinuteLimit ||
      !Array.isArray(value.consumed) || value.consumed.length > maxEntries) throw new Error('invalid-nonce-state');
  const entries = value.consumed;
  if (!entries.every(row => Array.isArray(row) && row.length===2 && typeof row[0]==='string' && hashPattern.test(row[0]) &&
      Number.isSafeInteger(row[1]) && row[1] > 0 && row[1] <= now+ttlMax) ||
      new Set(entries.map(([hash])=>hash)).size !== entries.length) throw new Error('invalid-nonce-state');
  return value;
}

async function parseStream(stream) {
  const reader=stream.getReader();
  const raw = Buffer.alloc(maxSize);
  let n=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      if (n+value.byteLength>maxSize) throw new Error('oversize-nonce-state');
      raw.set(value,n);
      n+=value.byteLength;
    }
    return JSON.parse(raw.subarray(0,n).toString('utf8'));
  } finally {
    await reader.cancel().catch(()=>{});
    reader.releaseLock();
  }
}

export function blobNonceStore(sdk, {statePath, storeId, oidcToken, clock=Date.now}) {
  if (!statePathPattern.test(statePath ?? '') || typeof storeId !== 'string' || !storeId) throw new Error('nonce-store-unconfigured');
  const connection = {access:'private',storeId,...(oidcToken ? {oidcToken} : {})};
  return {
    async claim(nonce, expires) {
      if (typeof nonce !== 'string' || !noncePattern.test(nonce) || !Number.isSafeInteger(expires) || expires>clock()+ttlMax) {
        throw new Error('invalid-nonce-claim');
      }
      const digest = createHash('sha256').update(nonce).digest('hex');
      for (let attempt=0;attempt<3;attempt++) {
        if (clock()>=expires) return false;
        const current=await sdk.get(statePath,{...connection,useCache:false,abortSignal:AbortSignal.timeout(3000)});
        if (!current || current.statusCode!==200 || !current.stream || typeof current.blob?.etag!=='string' || !current.blob.etag.trim()) {
          throw new Error('nonce-state-unavailable');
        }
        const now=clock();
        const state=readState(await parseStream(current.stream),now);
        const consumed=state.consumed.filter(([,expiry])=>expiry>now);
        if (consumed.some(([hash])=>hash===digest) || now>=expires) return false;
        const minute=Math.floor(now/60_000), month=currentMonth(now);
        const minuteUses=state.minute===minute?state.minuteUses:0, monthUses=state.month===month?state.monthUses:0;
        if (minuteUses>=perMinuteLimit || monthUses>=operationsLimit || consumed.length>=maxEntries) throw new Error('nonce-store-limit');
        try {
          await sdk.put(statePath,JSON.stringify({
            version:1,month,monthUses:monthUses+1,minute,minuteUses:minuteUses+1,consumed:[...consumed,[digest,expires]],
          }),{...connection,allowOverwrite:true,addRandomSuffix:false,contentType:'application/json',ifMatch:current.blob.etag,
            abortSignal:AbortSignal.timeout(3000)});
          return clock()<expires;
        } catch (error) {
          if (!(error instanceof sdk.BlobPreconditionFailedError)) throw error;
        }
      }
      throw new Error('nonce-store-contention');
    },
  };
}
