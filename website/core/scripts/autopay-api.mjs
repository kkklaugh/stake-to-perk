import {hash32,index,isSelf,merchantId,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const autopayPath = /^\/api\/v2\/autopay\/(terms|open-quote|charge-quote|cancel-quote|assemble|status|positions|keeper-vaults)$/;
const maxVaults=160;
const maxWalletVaults=10;
const ticketTTL=120_000;
const variant=(n)=>n===300_000||n===2_592_000_000;
const format=(regex,value)=>typeof value==='string' && regex.test(value);

export function validAutopayRows(rows) {
  return rows===undefined || (Array.isArray(rows) && rows.length<=maxVaults &&
    rows.every(r=>r&&format(hash32,r.id)&&format(hash32,r.key)&&format(hash32,r.txHash)&&
      format(merchantId,r.shop)&&variant(r.periodMs)&&index(r.until)) &&
    new Set(rows.map(r=>r.id)).size===rows.length);
}

export function createAutopayApi({autopay,read,write,retryDelay,clock,open,seal,mac,allowsPayPortfolio,reply,reject}) {
  const ownerKey = member => mac('autopay-owner',member.payment).toString('hex');
  const {terms}=autopay;
  const rows = state => (state.autopayVaults??[]).filter(row=>row.periodMs===terms.periodMs);
  const quotePurpose='autopay-quote-v1';
  const recoveryReceipt=(vaultId,openTxHash)=>({version:1,network:'preprod',scheme:terms.scheme,
    periodMs:terms.periodMs,policy:terms.policy,scriptAddress:terms.scriptAddress,vaultId,openTxHash});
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

  async function blocking(vault,head) {
    if (head.slot<=vault.until+120) return true;
    const proof=await autopay.observe(vault.id,head);
    if (!proof.latest) return false;
    const current=autopay.display(vault.id,proof);
    return current.state!=='cancelled' || current.eligible;
  }

  async function reserveOpen(claim,head) {
    for(let attempt=0;attempt<5;attempt++) {
      if (attempt) await retryDelay(attempt-1);
      const fresh=attempt?await autopay.clock():head;
      if (fresh.slot>=claim.preview.expiresAtSlot || clock()>=claim.expires) return 'preview-expired';
      let record;
      try {record=await read(true);}
      catch(error) {if(error?.code==='catalog-conflict') continue;throw error;}
      const listed=getMerchantOffer(record.state,claim);
      if (!listed || !offerLocked(listed,claim)) return 'price-changed';
      const all=record.state.autopayVaults??[];
      const existing=all.find(row=>row.id===claim.vaultId);
      if (existing) return existing.txHash===claim.preview.txHash && existing.key===claim.key?null:'autopay-open-pending';
      const account=rows(record.state).filter(row=>row.key===claim.key);
      const previous=account.filter(row=>row.shop===claim.shop);
      const removable=new Set();
      for (const row of previous) {
        if (await blocking(row,fresh)) return 'autopay-open-pending';
        removable.add(row.id);
      }
      const retained=all.filter(row=>!removable.has(row.id));
      if (retained.length>=maxVaults || account.length-removable.size>=maxWalletVaults) return 'autopay-capacity';
      const pending={id:claim.vaultId,shop:claim.shop,key:claim.key,txHash:claim.preview.txHash,
        periodMs:terms.periodMs,until:claim.preview.expiresAtSlot};
      if (await write(record.version,{...record.state,autopayVaults:[...retained,pending]})) return null;
    }
    return 'busy';
  }

  function known(proof,row) {
    const first=proof.entries[0];
    return !first || (first.txHash===row.txHash && autopay.authentic(first.state) &&
      first.state.shop===row.shop && ownerKey({payment:first.state.member})===row.key);
  }

  async function summarize(row) {
    const proof=await autopay.observe(row.id);
    if (!known(proof,row)) throw Error('autopay-authentication');
    const view=autopay.display(row.id,proof);
    return {...view,shop:row.shop,openTxHash:row.txHash,recoveryReceipt:recoveryReceipt(row.id,row.txHash),pendingTxHash:proof.latest?null:row.txHash,
      state:!proof.latest && proof.head.slot>row.until+120?'opening-expired':view.state};
  }

  async function handle(action,input,origin) {
    try {
      if (action==='terms') return reply(terms);
      if (action==='keeper-vaults') {
        if (!terms.testMode) return reject('autopay-not-found',404);
        if (input.after!=null && !format(hash32,input.after)) return reject('bad-request');
        const {state}=await read();
        const eligible=rows(state).filter(row=>input.after==null||row.id>input.after)
          .sort((left,right)=>left.id.localeCompare(right.id));
        const page=eligible.slice(0,8);
        return reply({policy:terms.policy,periodMs:terms.periodMs,
          next:eligible.length>page.length?page.at(-1).id:null,
          vaults:page.map(({id,txHash,until})=>({vaultId:id,openTxHash:txHash,expiresAtSlot:until}))});
      }
      if (action==='assemble') {
        const claim=open(quotePurpose,input.ticket,origin);
        if (!claim || claim.policy!==terms.policy || !format(hash32,claim.vaultId)) return reject('preview-expired',409);
        const head=await autopay.clock();
        if (head.slot>=claim.preview.expiresAtSlot) return reject('preview-expired',409);
        if (claim.action!=='open') {
          const {latest}=await autopay.observe(claim.vaultId,head);
          if (!latest?.utxo || !latest.confirmed || latest.txHash!==claim.fromTx) return reject('autopay-state-changed',409);
        }
        const {signedCbor}=await autopay.assemble(claim.preview,input.witness);
        if (claim.action==='open') {
          const error=await reserveOpen(claim,head);
          if (error) return reject(error,409);
        }
        return reply({action:claim.action,vaultId:claim.vaultId,txHash:claim.preview.txHash,signedCbor,
          ...(claim.action==='open'?{recoveryReceipt:recoveryReceipt(claim.vaultId,claim.preview.txHash)}:{})});
      }
      if (action==='positions') {
        const {state}=await read();
        if (!allowsPayPortfolio(input,origin,state)) return reject('proof',403);
        const key=ownerKey(walletIdentity(input.wallet.changeAddress));
        const positions=await Promise.all(rows(state).filter(row=>row.key===key).map(async row=>{
          const view=await summarize(row);
          return {...view,merchantName:state.shops.find(shop=>shop.id===row.shop)?.name??null};
        }));
        return reply({positions});
      }
      if (action==='status') {
        if (!format(hash32,input.vaultId)) return reject('bad-request');
        const {state}=await read();
        const row=rows(state).find(row=>row.id===input.vaultId);
        return row?reply(await summarize(row)):reject('autopay-not-found',404);
      }

      const member=walletIdentity(input.wallet?.changeAddress);
      if (input.wallet?.networkId!==0 || !member) return reject('wallet-address');
      let result,authorization;
      const head=await autopay.clock();
      const operation=action.slice(0,-6);
      if (operation==='open') {
        if (!format(merchantId,input.shop) || !validTierLovelace(input.lovelace) ||
            !index(input.cycles) || input.cycles<terms.minCycles || input.cycles>terms.maxCycles) return reject('bad-request');
        const {state}=await read();
        const listed=getMerchantOffer(state,input);
        if (!listed) return reject('not-listed',409);
        if (listed.offer.lovelace!==input.lovelace) return reject('price-changed',409);
        const merchant=walletIdentity(listed.merchant.address);
        if (isSelf(member,merchant)) return reject('same-role',409);
        const key=ownerKey(member);
        for (const row of rows(state).filter(row=>row.key===key && row.shop===input.shop)) {
          if (await blocking(row,head)) return reject('autopay-open-pending',409);
        }
        result=await autopay.quote(operation,{wallet:input.wallet,offer:listed.offer,shop:listed.merchant,cycles:input.cycles,head});
        authorization={key,merchant,shop:input.shop,tier:input.tier,lovelace:input.lovelace};
      } else {
        if (!format(hash32,input.vaultId)) return reject('bad-request');
        const proof=await autopay.observe(input.vaultId,head);
        const {latest}=proof;
        if (!latest?.utxo || !latest.confirmed) return reject('autopay-not-spendable',409);
        if (operation==='charge') {
          const {state}=await read();
          const row=rows(state).find(row=>row.id===input.vaultId);
          if (!row || !known(proof,row)) return reject('autopay-not-found',404);
        }
        if (operation==='cancel' && latest.state.member!==member.payment) return reject('autopay-holder',403);
        result=await autopay.quote(operation,{wallet:input.wallet,vaultId:input.vaultId,latest,head});
        authorization={fromTx:latest.txHash};
      }
      const ticket=seal(quotePurpose,{...authorization,action:operation,origin,policy:terms.policy,expires:clock()+ticketTTL,
        vaultId:result.summary.vaultId,preview:result.preview});
      if (ticket.length>206000) throw Error('autopay-ticket-size');
      return reply({...result.summary,ticket});
    } catch (error) {
      const allowed=new Set(['autopay-holder','autopay-collateral','autopay-not-due','wallet-address','wallet-network',
        'wallet-size','unverified-wallet','no-funds','witness-format','witness-mismatch','witness-incomplete']);
      if (allowed.has(error?.code)) return reject(error.code,error.code==='autopay-holder'?403:409);
      return reject(error?.code==='directory-unavailable'?'directory-unavailable':'autopay-unavailable',503);
    }
  }

  return handle;
}
