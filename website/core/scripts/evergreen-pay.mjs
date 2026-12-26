import {randomBytes} from 'node:crypto';
import {decimal,getTier,hash32,index,isSelf,merchantId,network,stakeOffer,tiers,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const payTermMs = 30 * 86400000;
const maximumPayments = 240;
const expiredRetentionMs = 30 * 86400000;
export const payAction = /^pay-(?:quote|assemble|confirm|status|positions|access-check)$/;

function validPayment(row) {
  return row && hash32.test(row.txHash) && hash32.test(row.key) && merchantId.test(row.shop) &&
    getTier(row.tier) && validTierLovelace(row.lovelace) && walletIdentity(row.ownerAddress) &&
    index(row.expiresAtSlot) && (row.confirmedAt===undefined ? row.expiresAt===undefined :
      index(row.confirmedAt) && index(row.expiresAt) && row.expiresAt>=row.confirmedAt+payTermMs);
}

export function validPayments(rows) {
  if (rows===undefined) return true;
  if (!Array.isArray(rows) || rows.length>maximumPayments || !rows.every(validPayment)) return false;
  const pending=rows.filter(row=>row.confirmedAt===undefined);
  return new Set(rows.map(row=>row.txHash)).size===rows.length &&
    new Set(pending.map(row=>row.key)).size===pending.length;
}

export function validPayRevenue(value) {
  if (value===undefined) return true;
  return value && ['all-recorded','retained-plus-new'].includes(value.coverage) &&
    Array.isArray(value.entries) && value.entries.length<=48 &&
    value.entries.every(row=>row && merchantId.test(row.shop) && typeof row.lovelace==='string' &&
      decimal.test(row.lovelace) && index(row.count)) &&
    new Set(value.entries.map(row=>row.shop)).size===value.entries.length;
}
function addReceipt(totals,row) {
  const updated = totals.entries.find(entry=>entry.shop===row.shop);
  return {...totals,entries:[...totals.entries.filter(entry=>entry.shop!==row.shop),{
    shop:row.shop,lovelace:String(BigInt(updated?.lovelace??'0')+BigInt(row.lovelace)),count:(updated?.count??0)+1
  }]};
}
function revenueTotals(state) {
  if (state.payRevenue) return state.payRevenue;
  // Older catalogs may already have pruned expired receipts. Backfill what is
  // retained and report the narrower coverage before and after the first write.
  return (state.payments??[]).filter(row=>row.confirmedAt!==undefined).reduce(addReceipt,{
    coverage:state.payments===undefined?'all-recorded':'retained-plus-new',entries:[]
  });
}
export function payMerchantRevenue(state,shop,now) {
  const totals=revenueTotals(state);
  const entry=totals.entries.find(row=>row.shop===shop);
  return {
    payConfirmedTotal:entry?.lovelace??'0',
    payConfirmedCount:entry?.count??0,
    payActiveMembers:new Set((state.payments??[]).filter(row=>row.shop===shop && row.expiresAt>now).map(row=>row.key)).size,
    payRevenueCoverage:totals.coverage
  };
}

export const payMembershipKey=(mac,shop,member)=>mac('pay-membership',shop+':'+member.payment).toString('hex');

export function manualPayBlocks(state,shop,member,mac,now) {
  const key=payMembershipKey(mac,shop,member);
  return (state.payments??[]).some(row=>row.shop===shop && row.key===key &&
    (row.confirmedAt===undefined || row.expiresAt>now));
}
export function createPay({chain,read,write,retryDelay,clock,mac,seal,open,reply,reject,allowsPayPortfolio,allowsReadPortfolio=allowsPayPortfolio,autopayAccounting,recurringOnly=false}) {
  const keyFor = (shop,member) => payMembershipKey(mac,shop,member);
  function currentPayments(state,shop,member) {
    const key=keyFor(shop,member);
    const current=(state.payments??[]).filter(row=>row.shop===shop && row.key===key);
    const now=clock();
    const active=current.filter(row=>row.expiresAt>now);
    const tier=tiers.findLast(item=>active.some(row=>row.tier===item.id))?.id;
    const latest=active.reduce((best,row)=>row.tier===tier && (!best || row.expiresAt>best.expiresAt)?row:best,null);
    const expired=current.reduce((best,row)=>row.expiresAt<=now && row.expiresAt>now-expiredRetentionMs &&
      (!best||row.expiresAt>best.expiresAt)?row:best,null);
    return {latest,expired,pending:current.find(row=>row.confirmedAt===undefined)};
  }
  function paymentStatus(state,shop,member) {
    const {latest,pending}=currentPayments(state,shop,member);
    return {state:latest?'eligible':'inactive',tier:latest?.tier??null,expiresAt:latest?.expiresAt??null,pendingTxHash:pending?.txHash??null};
  }
  async function combinedStatus(state,shop,member) {
    const manual=paymentStatus(state,shop,member);
    const recurring=await autopayAccounting.access(state,shop,member);
    const eligible=[...recurring,...(manual.tier?[manual]:[])];
    const tier=tiers.findLast(t=>eligible.some(item=>item.tier===t.id))?.id??null;
    const expiresAt=tier?Math.max(...eligible.filter(item=>item.tier===tier).map(item=>item.expiresAt)):null;
    return {...manual,state:tier?'eligible':'inactive',tier,expiresAt};
  }
  function positions(state,member) {
    const memberships=[];
    for (const shop of state.shops) {
      const {latest,pending,expired}=currentPayments(state,shop.id,member);
      const selected=latest??pending??expired;
      if (!selected) continue;
      memberships.push({
        shop:shop.id,merchantName:shop.name,state:latest?'eligible':pending?'pending':'expired',
        tier:selected.tier,lovelace:selected.lovelace,expiresAt:selected.expiresAt??null,lastExpiredAt:expired?.expiresAt??null,
        pendingTxHash:pending?.txHash??null,pendingTier:pending?.tier??null,pendingLovelace:pending?.lovelace??null,
        public:shop.public
      });
    }
    return memberships;
  }
  function currentTerms(state,shopId,tier,member,lovelace) {
    const shop=state.shops.find(s=>s.id===shopId && s.public);
    const offer=shop&&stakeOffer(shop.payOffers??[],tier);
    if (!offer) return {error:'not-listed'};
    const owner=walletIdentity(shop.address);
    if (isSelf(member,owner)) return {error:'same-role'};
    if (offer.lovelace!==lovelace) return {error:'price-changed'};
    return {shop,owner};
  }

  async function mutate(update) {
    for (let attempt=0;attempt<4;attempt++) {
      if(attempt) await retryDelay(attempt-1);
      let record;
      try { record=await read(true); } catch(e) { if(e?.code==='catalog-conflict') continue; throw e; }
      const result=await update(record.state);
      if (result.response) return result.response;
      if (await write(record.version,{...record.state,payments:result.payments,
        payRevenue:result.payRevenue??revenueTotals(record.state)})) return result.success;
    }
    return reject('busy',409);
  }

  async function quote(input,origin,member) {
    const {shop,tier,lovelace}=input;
    if (!validTierLovelace(lovelace)) return reject('bad-request');
    const {state}=await read();
    const selected=currentTerms(state,shop,tier,member,lovelace);
    if (selected.error) return reject(selected.error,409);
    if (await autopayAccounting.blocksManual(state,shop,member)) return reject('pay-mode-conflict',409);
    if (paymentStatus(state,shop,member).pendingTxHash) return reject('pay-pending',409);
    const {previewRecord,...summary}=await chain.pay(input.wallet,selected.owner,lovelace,['dyad-pay-v1',shop,tier,randomBytes(16).toString('hex')]);
    const ticket=seal('pay-transaction',{origin,expires:clock()+120000,shop,tier,lovelace,member,
      ownerAddress:selected.shop.address,preview:{network,txHash:summary.txHash,expiresAtSlot:summary.expiresAtSlot,previewRecord}});
    return reply({...summary,tier,paymentDays:30,ticket});
  }

  async function assemble(input,origin) {
    const prepared=open('pay-transaction',input.ticket,origin);
    if (!prepared || !index(prepared.preview?.expiresAtSlot)) return reject('preview-expired',409);
    const {shop,tier,lovelace,ownerAddress,preview,member}=prepared;
    if ((await chain.tip()).slot>=preview.expiresAtSlot) return reject('preview-expired',409);
    const signed=await chain.assemble(preview,input.witness);
    if (signed.txHash!==preview.txHash) return reject('witness-mismatch',409);
    const key=keyFor(shop,member);
    return mutate(async state=>{
      if (clock()>=prepared.expires || (await chain.tip()).slot>=preview.expiresAtSlot) return {response:reject('preview-expired',409)};
      const selected=currentTerms(state,shop,tier,member,lovelace);
      if (selected.error || selected.shop?.address!==ownerAddress)
        return {response:reject(selected.error??'not-listed',409)};
      if (await autopayAccounting.blocksManual(state,shop,member)) return {response:reject('pay-mode-conflict',409)};
      const txHash=preview.txHash;
      const now=clock();
      const payments=(state.payments??[]).filter(row=>row.confirmedAt===undefined || row.expiresAt>now-expiredRetentionMs);
      const pending=payments.find(row=>row.key===key && row.confirmedAt===undefined);
      if (pending) return {response:pending.txHash===txHash?reply(signed):reject('pay-pending',409)};
      if (payments.some(row=>row.txHash===txHash)) return {response:reject('pay-used',409)};
      if (payments.length>=maximumPayments) {
        const oldest=payments.reduce((found,row,i)=>row.expiresAt<=now &&
          (found<0||row.expiresAt<payments[found].expiresAt)?i:found,-1);
        if (oldest<0) return {response:reject('directory-full',409)};
        payments.splice(oldest,1);
      }
      return {payments:[...payments,{key,shop,tier,lovelace,ownerAddress,txHash,expiresAtSlot:preview.expiresAtSlot}],success:reply(signed)};
    });
  }

  async function confirm({txHash,shop},member) {
    if (!hash32.test(txHash??'')) return reject('bad-request');
    const key=keyFor(shop,member);
    const {state}=await read();
    const expected=(state.payments??[]).find(row=>row.txHash===txHash && row.key===key);
    if (!expected) return reject('pay-not-found',404);
    const status = (current,result,row) => reply({status:result,txHash,...paymentStatus(current,shop,member),
      ...(row?.confirmedAt===undefined?{}:{confirmedAt:row.confirmedAt,paymentExpiresAt:row.expiresAt})});
    if (expected.confirmedAt!==undefined) return status(state,'confirmed',expected);

    const proof=await chain.payReceipt(expected,member);
    if (proof.status==='awaiting-index') return status(state,proof.status);
    if (!['confirmed','expired'].includes(proof.status)) return reject('pay-unverified',503);
    if (proof.status==='confirmed' && (!index(proof.confirmedAt) || proof.confirmedAt>clock()+15000))
      return reject('pay-unverified',503);

    return mutate(current=>{
      const rows=current.payments??[];
      const latest=rows.find(row=>row.txHash===txHash && row.key===key);
      if (!latest) return {response:proof.status==='expired'?status(current,'expired'):reject('pay-not-found',404)};
      if (latest.confirmedAt!==undefined) return {response:status(current,'confirmed',latest)};
      let payments=rows.filter(row=>row!==latest);
      if (proof.status==='expired') return {payments,success:status({...current,payments},'expired')};
      const renewalFrom=Math.max(proof.confirmedAt,...payments.filter(row=>row.key===key&&row.tier===latest.tier&&row.confirmedAt!==undefined)
        .map(row=>row.expiresAt));
      const paid={...latest,confirmedAt:proof.confirmedAt,expiresAt:renewalFrom+payTermMs};
      payments=[...payments,paid];
      return {payments,payRevenue:addReceipt(revenueTotals(current),paid),success:status({...current,payments},'confirmed',paid)};
    });
  }

  async function handle(action,input,origin) {
    // After recurring Pay is enabled, no new manual fully signed invoices
    // are issued, including an old quote from before migration. Already
    // released signed pending receipts retain confirmation and access paths.
    if (recurringOnly && (action==='pay-quote'||action==='pay-assemble')) return reject('pay-autopay-required',409);
    if (action==='pay-assemble') return assemble(input,origin);
    if (action==='pay-access-check') {
      const claim=open('pay-access',input.accessPass,origin);
      if (!claim || !merchantId.test(claim.shop) || !walletIdentity(claim.address)) return reject('proof',403);
      const {state}=await read();
      const current=await combinedStatus(state,claim.shop,walletIdentity(claim.address));
      return reply({state:current.state,tier:current.tier,expiresAt:current.expiresAt});
    }
    const member=walletIdentity(input.wallet?.changeAddress);
    if (!member || input.wallet.networkId!==0) return reject('bad-request');
    if (action==='pay-positions') {
      const {state}=await read();
      if (!allowsReadPortfolio(input,origin,state)) return reject('proof',403);
      return reply({memberships:positions(state,member)});
    }
    if (!merchantId.test(input.shop)) return reject('bad-request');
    if (action==='pay-quote') return quote(input,origin,member);
    if (action==='pay-confirm') return confirm(input,member);
    const {state}=await read();
    return reply(await combinedStatus(state,input.shop,member));
  }

  return {handle,paymentStatus:combinedStatus};
}
