import {decimal,hash28,hash32,index,isSelf,merchantId,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const autopayPath = /^\/api\/v2\/autopay\/(terms|open-quote|charge-quote|cancel-quote|assemble|status|positions|keeper-vaults)$/;
const maxVaults=160;
const maxWalletVaults=10;
const ticketTTL=120_000;
const legacy='dyad-autopay-v1', memberFee='dyad-autopay-member-fee-v2';
const rowScheme=row=>row.scheme??legacy;
const variant=(n)=>n===300_000||n===2_592_000_000;
const format=(regex,value)=>typeof value==='string' && regex.test(value);

export function validAutopayRows(rows) {
  return rows===undefined || (Array.isArray(rows) && rows.length<=maxVaults &&
    rows.every(r=>r&&format(hash32,r.id)&&format(hash32,r.key)&&format(hash32,r.txHash)&&
      format(merchantId,r.shop)&&variant(r.periodMs)&&index(r.until)&&[legacy,memberFee].includes(rowScheme(r))) &&
    new Set(rows.map(r=>r.id)).size===rows.length);
}

export const autopayOwnerKey=(mac,member)=>mac('autopay-owner',member.payment).toString('hex');

export function validAutopayRevenue(value) {
  return value===undefined || (value && ['all-recorded','retained-plus-new'].includes(value.coverage) &&
    Array.isArray(value.entries) && value.entries.length<=48 && value.entries.every(row=>
      row && format(merchantId,row.shop) && format(decimal,row.lovelace) && index(row.count)) &&
    new Set(value.entries.map(row=>row.shop)).size===value.entries.length);
}
function archiveRevenue(state) {
  return state.autopayRevenue??{coverage:state.autopayVaults===undefined?'all-recorded':'retained-plus-new',entries:[]};
}
function addRevenue(totals,shop,lovelace,count) {
  const prior=totals.entries.find(e=>e.shop===shop);
  return {...totals,entries:[...totals.entries.filter(e=>e.shop!==shop),{
    shop,lovelace:String(BigInt(prior?.lovelace??'0')+BigInt(lovelace)),count:(prior?.count??0)+count
  }]};
}

// Every cross-mode decision reads all relevant rows, including historical
// period variants. Never assume a different/disabled verifier means no vault.
export function createAutopayAccounting({autopay,legacyAutopay,mac}) {
  const ownerKey=member=>autopayOwnerKey(mac,member);
  const related=(state,shop,member)=> (state.autopayVaults??[]).filter(row=>
    row.shop===shop && (!member || row.key===ownerKey(member)));

  function chainFor(row) {
    const chain=[autopay,legacyAutopay].find(c=>c?.terms.scheme===rowScheme(row)&&c.terms.periodMs===row.periodMs);
    if(!chain)throw Error('autopay-variant-unavailable');
    return chain;
  }
  async function inspect(row,head) {
    const selected=chainFor(row);
    const proof=await selected.observe(row.id,head);
    const first=proof.entries[0];
    if (proof.latest) {
      if (!first || first.txHash!==row.txHash || !selected.authentic(first.state) ||
          first.state.shop!==row.shop || ownerKey({payment:first.state.member})!==row.key)
        throw Error('autopay-authentication');
    } else {
      // A missing asset index is not sufficient evidence of a failed open.
      // Cross-check the opening tx independently before releasing a reservation.
      if (first) throw Error('autopay-authentication');
      if (proof.head.slot>row.until+120) await selected.verifyAbsent(row.txHash);
    }
    const view=selected.display(row.id,proof);
    const paid=proof.entries.filter(entry=>entry.confirmed && entry.payment);
    const count=paid.length;
    const lovelace=String(paid.reduce((sum,entry)=>sum+BigInt(entry.state.amount),0n));
    // Reusing a deterministic seed is safe only after the validity margin AND
    // an independently successful empty transaction lookup above.
    const reclaimable=proof.latest===null && !first && proof.head.slot>row.until+120;
    const blocking=proof.head.slot<=row.until+120 || (proof.latest!==null &&
      (view.state!=='cancelled' || view.eligible));
    return {proof,view,count,lovelace,blocking,reclaimable,memberPayment:first?.state.member};
  }

  async function blocksManual(state,shop,member) {
    for (const row of related(state,shop,member)) if ((await inspect(row)).blocking) return true;
    return false;
  }
  async function access(state,shop,member) {
    const views=await Promise.all(related(state,shop,member).map(row=>inspect(row)));
    return views.map(x=>x.view).filter(v=>v.eligible===true)
      .map(v=>({tier:v.tier,expiresAt:v.paidUntil}));
  }
  async function revenue(state,shop) {
    const settled=archiveRevenue(state);
    const prior=settled.entries.find(e=>e.shop===shop);
    const current=await Promise.all(related(state,shop).map(row=>inspect(row)));
    return {total:String(current.reduce((sum,item)=>sum+BigInt(item.lovelace),BigInt(prior?.lovelace??'0'))),
      count:current.reduce((sum,item)=>sum+item.count,prior?.count??0),
      activePayments:current.filter(item=>item.view.eligible).map(item=>item.memberPayment),
      coverage:settled.coverage};
  }
  return {inspect,chainFor,blocksManual,access,revenue};
}

export function createAutopayApi({autopay,accounting,manualBlocks,externalBlocks=async()=>false,read,write,retryDelay,clock,open,seal,mac,allowsPayPortfolio,allowsReadPortfolio=allowsPayPortfolio,reply,reject,enrollmentAllowed=()=>true,keeperNamespace}) {
  const ownerKey = member => autopayOwnerKey(mac,member);
  const {terms}=autopay;
  const rows = state => (state.autopayVaults??[]).filter(row=>row.periodMs===terms.periodMs&&rowScheme(row)===terms.scheme);
  const quotePurpose='autopay-quote-v1';
  const recoveryReceipt=(vaultId,openTxHash,t=terms)=>({version:1,network:'preprod',scheme:t.scheme,
    periodMs:t.periodMs,policy:t.policy,scriptAddress:t.scriptAddress,vaultId,openTxHash});
  const getMerchantOffer=(state,input)=>{
    const merchant=state.shops.find(s=>s.id===input.shop && s.public);
    const offer=merchant?.payOffers?.find(o=>o.id===input.tier && o.enabled!==false);
    return offer?{merchant,offer}:null;
  };

  function offerLocked({merchant,offer},authorization) {
    const identity=walletIdentity(merchant.address);
    return offer.lovelace===authorization.lovelace && identity.payment===authorization.merchant.payment &&
      identity.stake===authorization.merchant.stake;
  }

  async function reserveOpen(claim,head) {
    for(let attempt=0;attempt<5;attempt++) {
      if(!await enrollmentAllowed(terms))return 'autopay-enrollment-paused';
      if (attempt) await retryDelay(attempt-1);
      const fresh=attempt?await autopay.clock():head;
      if (fresh.slot>=claim.preview.expiresAtSlot || clock()>=claim.expires) return 'preview-expired';
      let record;
      try {record=await read(true);}
      catch(error) {if(error?.code==='catalog-conflict') continue;throw error;}
      const listed=getMerchantOffer(record.state,claim);
      if (!listed || !offerLocked(listed,claim)) return 'price-changed';
      if (!format(hash28,claim.memberPayment) || ownerKey({payment:claim.memberPayment})!==claim.key)
        return 'preview-expired';
      if (manualBlocks(record.state,claim.shop,{payment:claim.memberPayment})||await externalBlocks(record.state,claim.shop,{payment:claim.memberPayment})) return 'pay-mode-conflict';
      const all=record.state.autopayVaults??[];
      const existing=all.find(row=>row.id===claim.vaultId);
      if (existing) {
        if (existing.key!==claim.key||existing.shop!==claim.shop||existing.periodMs!==terms.periodMs||rowScheme(existing)!==terms.scheme) return 'autopay-open-pending';
        if (existing.txHash===claim.preview.txHash) return null; // identical still-valid retry
        if (!(await accounting.inspect(existing,fresh)).reclaimable) return 'autopay-open-pending';
        // Different transaction with same deterministic seed: include expired,
        // strictly absent reservation in the existing CAS archival loop below.
      }
      const account=all.filter(row=>row.key===claim.key);
      const previous=account.filter(row=>row.shop===claim.shop);
      const removable=new Set();
      let autopayRevenue=archiveRevenue(record.state);
      for (const row of previous) {
        const inspected=await accounting.inspect(row,fresh);
        if (inspected.blocking || (row.id===claim.vaultId&&!inspected.reclaimable)) return 'autopay-open-pending';
        // Atomically archive the final confirmed debits before deleting the
        // settled reservation. The same row cannot be counted again on retry.
        if (inspected.count) autopayRevenue=addRevenue(autopayRevenue,row.shop,inspected.lovelace,inspected.count);
        removable.add(row.id);
      }
      const retained=all.filter(row=>!removable.has(row.id));
      if (retained.length>=maxVaults || account.length-removable.size>=maxWalletVaults) return 'autopay-capacity';
      const pending={id:claim.vaultId,shop:claim.shop,key:claim.key,txHash:claim.preview.txHash,
        periodMs:terms.periodMs,...(terms.scheme===memberFee?{scheme:terms.scheme}:{}),until:claim.preview.expiresAtSlot};
      if (await write(record.version,{...record.state,autopayVaults:[...retained,pending],autopayRevenue})) return null;
    }
    return 'busy';
  }

  function known(proof,row) {
    const first=proof.entries[0];
    return !first || (first.txHash===row.txHash && autopay.authentic(first.state) &&
      first.state.shop===row.shop && ownerKey({payment:first.state.member})===row.key);
  }

  async function summarize(row) {
    const {proof,view}=await accounting.inspect(row);
    return {...view,shop:row.shop,openTxHash:row.txHash,recoveryReceipt:recoveryReceipt(row.id,row.txHash,accounting.chainFor(row).terms),pendingTxHash:proof.latest?null:row.txHash,
      state:!proof.latest && proof.head.slot>row.until+120?'opening-expired':view.state};
  }

  async function handle(action,input,origin) {
    try {
      if (action==='terms') return reply({...terms,enrollmentOpen:await enrollmentAllowed(terms)});
      if (action==='keeper-vaults') {
        if (!terms.testMode && terms.periodMs!==2_592_000_000) return reject('autopay-not-found',404);
        if (input.after!=null && !format(hash32,input.after)) return reject('bad-request');
        const {state}=await read();
        const eligible=rows(state).filter(row=>input.after==null||row.id>input.after)
          .sort((left,right)=>left.id.localeCompare(right.id));
        const page=eligible.slice(0,8);
        return reply({policy:terms.policy,periodMs:terms.periodMs,...(keeperNamespace?{namespace:keeperNamespace}:{}),
          next:eligible.length>page.length?page.at(-1).id:null,
          vaults:page.map(({id,txHash,until})=>({vaultId:id,openTxHash:txHash,expiresAtSlot:until}))});
      }
      if (action==='assemble') {
        const claim=open(quotePurpose,input.ticket,origin);
        if (!claim || !format(hash32,claim.vaultId)) return reject('preview-expired',409);
        let selected=autopay;
        if(claim.action==='cancel'){
          const {state}=await read();const row=(state.autopayVaults??[]).find(r=>r.id===claim.vaultId);
          if(row)selected=accounting.chainFor(row);
          else if(claim.policy!==terms.policy)return reject('preview-expired',409);
        }
        if(claim.policy!==selected.terms.policy)return reject('preview-expired',409);
        const head=await selected.clock();
        if (head.slot>=claim.preview.expiresAtSlot) return reject('preview-expired',409);
        if (claim.action!=='open') {
          const {latest}=await selected.observe(claim.vaultId,head);
          if (!latest?.utxo || !latest.confirmed || latest.txHash!==claim.fromTx) return reject('autopay-state-changed',409);
        }
        const {signedCbor}=await selected.assemble(claim.preview,input.witness);
        if (claim.action==='open') {
          if(!await enrollmentAllowed(terms))return reject('autopay-enrollment-paused',503);
          const error=await reserveOpen(claim,head);
          if (error) return reject(error,409);
        }
        return reply({action:claim.action,vaultId:claim.vaultId,txHash:claim.preview.txHash,signedCbor,
          ...(claim.action==='open'?{recoveryReceipt:recoveryReceipt(claim.vaultId,claim.preview.txHash)}:{})});
      }
      if (action==='positions') {
        const {state}=await read();
        if (!allowsReadPortfolio(input,origin,state)) return reject('proof',403);
        const key=ownerKey(walletIdentity(input.wallet.changeAddress));
        const positions=await Promise.all((state.autopayVaults??[]).filter(row=>row.key===key).map(async row=>{
          const view=await summarize(row);
          return {...view,merchantName:state.shops.find(shop=>shop.id===row.shop)?.name??null};
        }));
        return reply({positions});
      }
      if (action==='status') {
        if (!format(hash32,input.vaultId)) return reject('bad-request');
        const {state}=await read();
        const row=(state.autopayVaults??[]).find(row=>row.id===input.vaultId);
        return row?reply(await summarize(row)):reject('autopay-not-found',404);
      }

      const member=walletIdentity(input.wallet?.changeAddress);
      if (input.wallet?.networkId!==0 || !member) return reject('wallet-address');
      let result,authorization,selected=autopay;
      const head=await autopay.clock();
      const operation=action.slice(0,-6);
      if (operation==='open') {
        if(!await enrollmentAllowed(terms))return reject('autopay-enrollment-paused',503);
        if (!format(merchantId,input.shop) || !validTierLovelace(input.lovelace) ||
            !index(input.cycles) || input.cycles<terms.minCycles || input.cycles>terms.maxCycles) return reject('bad-request');
        const {state}=await read();
        const listed=getMerchantOffer(state,input);
        if (!listed) return reject('not-listed',409);
        if (listed.offer.lovelace!==input.lovelace) return reject('price-changed',409);
        const merchant=walletIdentity(listed.merchant.address);
        if (isSelf(member,merchant)) return reject('same-role',409);
        const key=ownerKey(member);
        if (manualBlocks(state,input.shop,member)||await externalBlocks(state,input.shop,member)) return reject('pay-mode-conflict',409);
        for (const row of (state.autopayVaults??[]).filter(row=>row.key===key && row.shop===input.shop)) {
          if ((await accounting.inspect(row,head)).blocking) return reject('autopay-open-pending',409);
        }
        result=await autopay.quote(operation,{wallet:input.wallet,offer:listed.offer,shop:listed.merchant,cycles:input.cycles,head});
        authorization={key,memberPayment:member.payment,merchant,shop:input.shop,tier:input.tier,lovelace:input.lovelace};
      } else {
        if (!format(hash32,input.vaultId)) return reject('bad-request');
        if(operation==='cancel'){
          const {state}=await read();const row=(state.autopayVaults??[]).find(r=>r.id===input.vaultId);
          if(row)selected=accounting.chainFor(row);
        }
        const proof=await selected.observe(input.vaultId,head);
        const {latest}=proof;
        if (!latest?.utxo || !latest.confirmed) return reject('autopay-not-spendable',409);
        if (operation==='charge') {
          const {state}=await read();
          const row=rows(state).find(row=>row.id===input.vaultId);
          if (!row || !known(proof,row)) return reject('autopay-not-found',404);
        }
        if (operation==='cancel' && latest.state.member!==member.payment) return reject('autopay-holder',403);
        result=await selected.quote(operation,{wallet:input.wallet,vaultId:input.vaultId,latest,head});
        authorization={fromTx:latest.txHash};
      }
      const ticket=seal(quotePurpose,{...authorization,action:operation,origin,policy:selected.terms.policy,expires:clock()+ticketTTL,
        vaultId:result.summary.vaultId,preview:result.preview});
      if (ticket.length>206000) throw Error('autopay-ticket-size');
      return reply({...result.summary,ticket});
    } catch (error) {
      const allowed=new Set(['autopay-holder','autopay-collateral','autopay-funding-shortfall','autopay-fee-budget','autopay-not-due','autopay-state-changed','autopay-quote-stale','wallet-address','wallet-network',
        'wallet-size','unverified-wallet','no-funds','witness-format','witness-mismatch','witness-incomplete']);
      if (allowed.has(error?.code)) return reject(error.code,error.code==='autopay-holder'?403:409);
      return reject(error?.code==='directory-unavailable'?'directory-unavailable':'autopay-unavailable',503);
    }
  }

  return handle;
}
