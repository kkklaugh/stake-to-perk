export const network = 'preprod';
export const version = 'dyad-evergreen-v1';
export const tiers = Object.freeze([
  Object.freeze({id:'sPlus', lovelace:'10000000', mainnetAda:1000}),
  Object.freeze({id:'sPro', lovelace:'50000000', mainnetAda:5000}),
  Object.freeze({id:'sUltra', lovelace:'200000000', mainnetAda:20000})
]);
export const hash28 = /^[a-f0-9]{56}$/;
export const hash32 = /^[a-f0-9]{64}$/;
export const merchantId = /^[a-f0-9]{32}$/;
export const decimal = /^(0|[1-9][0-9]{0,19})$/;
export const index = n => Number.isSafeInteger(n) && n >= 0;
export const getTier = id => tiers.find(tier => tier.id === id);

export const validTierLovelace = value => typeof value==='string' && decimal.test(value) &&
  BigInt(value)>=2_000_000n && BigInt(value)<=1_000_000_000_000n;
export const stakeLovelace = offer => offer.lovelace ?? getTier(offer.id).lovelace;
export const stakeOffer = (offers,id) => offers.find(x=>x.id===id && x.enabled!==false);
// Missing is a legacy catalog row and must be checked conservatively for old positions.
export const observesStake = shop => shop.hadStake!==false || shop.offers.some(o=>o.enabled!==false);

// Original fixed markers stay readable. The versioned native marker binds the exact new amount.
export function stakeMarkerAmount(mark) {
  if (!Array.isArray(mark) || mark[0]!==version || mark[1]!==network || !getTier(mark[4])) return null;
  if (mark.length===5 || mark.length===10) return getTier(mark[4]).lovelace;
  return mark.length===11 && mark[5]==='instant-v2' && validTierLovelace(mark[9]) && hash32.test(mark[10]??'') ? mark[9] : null;
}

export function normalizeOffers(value,{pay=false}={}) {
  if (!Array.isArray(value) || value.length > tiers.length) return null;
  const byId = new Map();
  for (const item of value) {
    if (!item || typeof item!=='object') return null;
    const {id,perks,lovelace,enabled}=item;
    if (!getTier(id) || byId.has(id) || (enabled!==undefined && typeof enabled!=='boolean') ||
        (lovelace!==undefined && !validTierLovelace(lovelace)) || (pay && enabled!==false && lovelace===undefined) ||
        typeof perks !== 'string' || perks.length > 400 || /[\p{Cc}\p{Cf}]/u.test(perks)) return null;
    const text = perks.normalize('NFC').trim();
    if ((!text && enabled!==false) || [...text].length > 200) return null;
    byId.set(id,{id,perks:text,...(lovelace===undefined?{}:{lovelace}),...(enabled===undefined?{}:{enabled})});
  }
  const result=tiers.filter(tier=>byId.has(tier.id)).map(tier=>byId.get(tier.id));
  if (!pay) {
    const active=result.filter(o=>o.enabled!==false);
    if(active.some((o,i)=>i>0 && BigInt(stakeLovelace(o))<=BigInt(stakeLovelace(active[i-1])))) return null;
  }
  return result;
}

export function walletIdentity(address) {
  if (typeof address !== 'string' || !/^00[a-f0-9]{112}$/.test(address)) return null;
  return {payment:address.slice(2,58),stake:address.slice(58)};
}
export const isSelf = (member, shop) => member.payment === shop.payment || member.stake === shop.stake;
const included = n => n != null && index(n);

function positionAmount(p) {
  const tier=getTier(p.tier);
  if (!tier || (p.custom===true ? !validTierLovelace(p.lovelace) : p.lovelace!==tier.lovelace)) return null;
  return BigInt(p.lovelace);
}

function enabledThresholds(offers) {
  return offers.filter(o=>o.enabled!==false && getTier(o.id))
    .map(o=>({id:o.id,principal:BigInt(stakeLovelace(o))}));
}

/**
 * An exact unspent outpoint created in epoch N necessarily also existed at every intervening
 * boundary. Its current inclusion and exact creation epoch must both come from the ledger.
 * activeStake must be the matching creator credential's distribution in the verified active
 * epoch, observed no earlier than N+2. Amounts from different outpoints are never combined.
 */
export function evaluateEligibility({offers, positions, activeEpoch, activeStake}) {
  const enabled = enabledThresholds(offers);
  const eligible = [];
  const pending = [];
  for (const p of positions) {
    const target=p.live?positionAmount(p):null;
    if (target===null) continue;
    const available = enabled.filter(tier=>tier.principal<=target);
    if (!available.length) continue;
    const qualified = p.confirmed && included(p.epoch) && included(activeEpoch) &&
      activeEpoch >= p.epoch + 2 && typeof activeStake === 'string' &&
      decimal.test(activeStake) && BigInt(activeStake) >= target;
    (qualified ? eligible : pending).push(...available.map(tier=>tier.id));
  }
  const highest = list => tiers.findLast(tier=>list.includes(tier.id))?.id ?? null;
  const tier = highest(eligible);
  const pendingTier = highest(pending.filter(id=>!tier || tiers.findIndex(t=>t.id===id)>tiers.findIndex(t=>t.id===tier)));
  return {state: tier ? 'eligible' : pendingTier ? 'pending' : 'inactive',tier,pendingTier};
}


// APR from finalized pool delegator rewards, without assuming reinvestment.
// Include real zero-return epochs; incomplete or non-contiguous data cannot
// quietly turn into a positive estimate.
export function historicalPoolRate(rows, currentEpoch) {
  if (!Array.isArray(rows)||!index(currentEpoch)||rows.length<1||rows.length>6) return null;
  const newest=currentEpoch-2;
  let sum=0;
  for(let i=0;i<rows.length;i++){
    const row=rows[i];
    if(row?.epoch_no!==newest-i||!decimal.test(row.active_stake??'')||
       !decimal.test(row.deleg_rewards??'')||BigInt(row.active_stake)===0n)return null;
    sum+=Number(row.deleg_rewards)/Number(row.active_stake)*365/5;
  }
  const annualRate=sum/rows.length;
  return Number.isFinite(annualRate)&&annualRate>=0
    ? {annualRate,sampleCount:rows.length,fromEpoch:newest-rows.length+1,toEpoch:newest}:null;
}
export function estimateEpochReward(lovelace, rewardWindow, nowMs, annualRate) {
  if (!decimal.test(lovelace ?? '') || !rewardWindow || !Number.isFinite(nowMs) ||
      !Number.isFinite(annualRate)||annualRate<0) return null;
  const {startMs,endMs,observedMs}=rewardWindow;
  if (![startMs,endMs,observedMs].every(Number.isSafeInteger) ||
      startMs<0 || startMs>observedMs || observedMs>=endMs) return null;
  const elapsed=Math.max(0,Math.min(nowMs,endMs,observedMs+120000)-startMs);
  return Number(lovelace)/1e6*annualRate*elapsed/(365*86400000);
}

// Use actual historical APR, not a guaranteed rate. Fee covers the period
// from join until the first active epoch, not the later reward credit date.
// For a standard 57-byte base address, the Babbage map output with a uint32
// coin is at most 67 CBOR bytes + 160 bytes of ledger UTxO overhead.
export function activationQuote({lovelace,annualRate,nowSeconds,epochStart,epochEnd,coinsPerUtxoSize}) {
  if (!decimal.test(lovelace??'') || !Number.isFinite(annualRate) || annualRate<0 ||
      ![nowSeconds,epochStart,epochEnd,coinsPerUtxoSize].every(Number.isSafeInteger) ||
      coinsPerUtxoSize<=0 || epochStart>nowSeconds || nowSeconds>=epochEnd || epochEnd-epochStart!==432000) return null;
  const seconds=epochEnd-nowSeconds+epochEnd-epochStart;
  const estimate=Math.floor(Number(lovelace)*annualRate*seconds/(365*86400));
  if (!Number.isSafeInteger(estimate)||estimate<0||estimate>Number(lovelace)) return null;
  const minimum=coinsPerUtxoSize*227;
  return {activationLovelace:String(estimate>=minimum?estimate:0),activationEstimatedLovelace:String(estimate),
    activationMinimumLovelace:String(minimum),activationMode:estimate>=minimum?'charged':'waived',activationSeconds:seconds};
}
export function evaluateAccess({offers,positions,activeEpoch,activeStake,freeLegacy=false}) {
  const established=evaluateEligibility({offers,positions,activeEpoch,activeStake});
  const instant=positions.filter(p=>p.live && (p.transactionConfirmed??p.confirmed) && (p.instantVerified || freeLegacy&&p.legacy===true))
    .map(positionAmount).filter(n=>n!==null);
  const eligible=enabledThresholds(offers).filter(t=>instant.some(n=>n>=t.principal));
  const best=tiers.findLast(t=>t.id===established.tier||eligible.some(x=>x.id===t.id))?.id??null;
  const pendingTier=established.pendingTier&&(!best||tiers.findIndex(t=>t.id===established.pendingTier)>tiers.findIndex(t=>t.id===best))?established.pendingTier:null;
  return {state:best?'eligible':pendingTier?'pending':'inactive',tier:best,pendingTier};
}
