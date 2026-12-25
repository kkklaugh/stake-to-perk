import {randomBytes} from 'node:crypto';
import {getTier,hash32,index,isSelf,merchantId,network,stakeOffer,tiers,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const payTermMs = 30 * 86400000;
const maximumPayments = 240;
export const payAction = /^pay-(?:quote|assemble|confirm|status|access-check)$/;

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

export function createPay({chain,read,write,retryDelay,clock,mac,seal,open,reply,reject}) {
  const keyFor = (shop,member) => mac('pay-membership',shop+':'+member.payment).toString('hex');
  function paymentStatus(state,shop,member) {
    const key=keyFor(shop,member);
    const current=(state.payments??[]).filter(row=>row.key===key);
    const active=current.filter(row=>row.expiresAt>clock());
    const tier=tiers.findLast(item=>active.some(row=>row.tier===item.id))?.id??null;
    const expiresAt=tier?Math.max(...active.filter(row=>row.tier===tier).map(row=>row.expiresAt)):null;
    const pendingTxHash=current.find(row=>row.confirmedAt===undefined)?.txHash??null;
    return {state:tier?'eligible':'inactive',tier,expiresAt,pendingTxHash};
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
      if (await write(record.version,{...record.state,payments:result.payments})) return result.success;
    }
    return reject('busy',409);
  }

  async function quote(input,origin,member) {
    const {shop,tier,lovelace}=input;
    if (!validTierLovelace(lovelace)) return reject('bad-request');
    const {state}=await read();
    const selected=currentTerms(state,shop,tier,member,lovelace);
    if (selected.error) return reject(selected.error,409);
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
      const txHash=preview.txHash;
      const payments=(state.payments??[]).filter(row=>row.confirmedAt===undefined || row.expiresAt>clock());
      const pending=payments.find(row=>row.key===key && row.confirmedAt===undefined);
      if (pending) return {response:pending.txHash===txHash?reply(signed):reject('pay-pending',409)};
      if (payments.some(row=>row.txHash===txHash)) return {response:reject('pay-used',409)};
      if (payments.length>=maximumPayments) return {response:reject('directory-full',409)};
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
      return {payments,success:status({...current,payments},'confirmed',paid)};
    });
  }

  async function handle(action,input,origin) {
    if (action==='pay-assemble') return assemble(input,origin);
    if (action==='pay-access-check') {
      const claim=open('pay-access',input.accessPass,origin);
      if (!claim || !merchantId.test(claim.shop) || !walletIdentity(claim.address)) return reject('proof',403);
      const {state}=await read();
      const current=paymentStatus(state,claim.shop,walletIdentity(claim.address));
      return reply({state:current.state,tier:current.tier,expiresAt:current.expiresAt});
    }
    const member=walletIdentity(input.wallet?.changeAddress);
    if (!member || input.wallet.networkId!==0 || !merchantId.test(input.shop)) return reject('bad-request');
    if (action==='pay-quote') return quote(input,origin,member);
    if (action==='pay-confirm') return confirm(input,member);
    const {state}=await read();
    return reply(paymentStatus(state,input.shop,member));
  }

  return {handle,paymentStatus};
}
