// Private experimental Smart Pay Wallet API. Registration/operation tickets
// use the existing catalog CAS; the catalog is an index, never chain evidence.
import {preparationFailureTicket} from './wallet-preparation-api.mjs';
import {createHash} from 'node:crypto';
import {exactPublicHealthIntent,publicHealthFence,samePublicHealthFence} from './pay-wallet-v3-public.mjs';
import {decimal,hash28,hash32,index,isSelf,merchantId,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';
export const payWalletPath=/^\/api\/v3\/pay-wallet\/(terms|status|positions|open-quote|topup-quote|withdraw-quote|mandate-quote|cancel-quote|prune-quote|close-quote|charge-quote|charge-check|assemble|keeper-vaults)$/;
const maxRows=120,maxPerOwner=12,ticketTTL=120000,margin=120,scheme='dyad-pay-wallet-v3';
const format=(re,v)=>typeof v==='string'&&re.test(v),id=v=>format(hash32,v),shopId=v=>format(merchantId,v);
const nonce=v=>format(decimal,v)&&BigInt(v)<9007199254740991n;
const ops=['topup','withdraw','mandate','cancel','prune','close','charge'];
export function validPayWalletRows(rows){
  return rows===undefined||(Array.isArray(rows)&&rows.length<=maxRows&&new Set(rows.map(r=>r.walletId)).size===rows.length&&
    rows.every(r=>id(r?.walletId)&&id(r.key)&&id(r.openTxHash)&&index(r.until)&&
      (r.pending==null||(id(r.pending.txHash)&&id(r.pending.fromTx)&&index(r.pending.until)&&ops.includes(r.pending.action)&&
        (['mandate','cancel','prune','charge'].includes(r.pending.action)?shopId(r.pending.shop):r.pending.shop===undefined)))));
}
export const smartWalletOwnerKey=(mac,member)=>mac(scheme+'-owner-index',member.payment).toString('hex');
const rowFor=(state,id)=> (state.payWallets??[]).find(r=>r.walletId===id);
export function createPayWalletAccounting({walletChain,mac,now=Date.now}){
  const ownerKey=member=>smartWalletOwnerKey(mac,member);
  const related=(state,member)=> (state.payWallets??[]).filter(r=>!member||r.key===ownerKey(member));
  async function inspect(row,head){
    if(!walletChain)throw Error('wallet-index-unavailable');
    const proof=await walletChain.observe(row.walletId,head),first=proof.entries[0];
    if(proof.latest){
      if(!first||first.txHash!==row.openTxHash||!walletChain.authentic(first.state)||ownerKey({payment:first.state.owner})!==row.key)throw Error('wallet-authentication');
    }else if(proof.head.slot>row.until+margin)await walletChain.verifyAbsent(row.openTxHash);
    const reclaimable=!proof.latest&&proof.head.slot>row.until+margin;
    const latest=proof.latest,stable=proof.entries.findLast(e=>e.confirmed);
    const payments=proof.entries.filter(e=>e.confirmed&&e.payment).map(e=>e.payment);
    const blocking=!reclaimable&&(!latest||!latest.confirmed||!latest.closed);
    let pending=false;
    if(row.pending){
      const entry=proof.entries.find(e=>e.txHash===row.pending.txHash);
      if(entry?.confirmed)pending=false;
      else if(entry||proof.head.slot<=row.pending.until+margin)pending=true;
      else {
        // An expired ticket cannot be reclaimed from an incomplete asset index.
        await walletChain.verifyAbsent(row.pending.txHash);
        if(latest?.txHash===row.pending.fromTx&&latest.utxo)await walletChain.verifyUnspent(latest);
      }
    }
    return {proof,stable,latest,payments,blocking,reclaimable,pending};
  }
  async function blocksLegacy(state,shop,member,exceptWallet){
    for(const row of related(state,member)){
      if(row.walletId===exceptWallet)continue;
      const x=await inspect(row);
      if(x.payments.some(p=>p.shop===shop&&p.paidUntil>now()))return true;
      if(x.pending&&row.pending?.shop===shop)return true;
      if(x.latest&&!x.latest.closed&&x.latest.state.mandates.some(m=>m.shop===shop&&m.enabled&&walletChain.authenticMandate(x.latest.state,m)))return true;
      if(x.stable&&!x.stable.closed&&x.stable.state.mandates.some(m=>m.shop===shop&&m.enabled&&walletChain.authenticMandate(x.stable.state,m)))return true;
    }
    return false;
  }
  async function access(state,shop,member){
    const records=await Promise.all(related(state,member).map(r=>inspect(r)));
    return records.flatMap(x=>x.payments.filter(p=>p.shop===shop&&p.paidUntil>now()).map(p=>({tier:p.tier,expiresAt:p.paidUntil})));
  }
  async function revenue(state,shop){
    const records=await Promise.all(related(state).map(r=>inspect(r))),paid=records.flatMap(x=>x.payments.filter(p=>p.shop===shop));
    return {total:String(paid.reduce((sum,p)=>sum+BigInt(p.amount),0n)),count:paid.length,activePayments:[...new Set(paid.filter(p=>p.paidUntil>now()).map(p=>p.member))],coverage:'all-recorded'};
  }
  return {ownerKey,related,inspect,blocksLegacy,access,revenue};
}

export function createPayWalletApi({walletChain,accounting,legacyBlocks,read,write,retryDelay,clock,seal,open,reply,reject,allowsPayPortfolio,allowsReadPortfolio=allowsPayPortfolio,config,keeperNamespace,preparationFence=()=>false}){
  const {terms}=walletChain;
  const enabled=()=>config.uiEnabled===true&&config.writesEnabled===true;
  const chargeEnabled=()=>config.uiEnabled===true&&config.chargesEnabled===true;
  const publicMode=config.mode==='public';
  async function readyPublicHealth(){
    if(!publicMode||typeof config.publicHealthRead!=='function')return null;
    const h=await config.publicHealthRead();return h?.status==='ready'?h:null;
  }
  async function newOwnerWorkAllowed(){return enabled()&&(!publicMode||!!await readyPublicHealth());}
  async function exactInFlightHealth(claim,phase){
    if(!publicMode)return true;
    if(typeof config.publicHealthRead!=='function')return false;
    return exactPublicHealthIntent(await config.publicHealthRead(),claim,phase);
  }
  const quotePurpose=scheme+'-quote';
  const receipt=(row)=>({version:1,network:'preprod',scheme,policy:terms.policy,scriptAddress:terms.scriptAddress,keeperPayment:terms.keeperPayment,walletId:row.walletId,openTxHash:row.openTxHash});
  function listed(state,input){
    const shop=state.shops.find(s=>s.id===input.shop&&s.public),offer=shop?.payOffers?.find(o=>o.id===input.tier&&o.enabled!==false);
    return offer&&offer.lovelace===input.lovelace?{shop,offer}:null;
  }
  function offerLocked(offer,claim){return offer&&offer.shop.address===claim.recipient&&offer.offer.lovelace===claim.lovelace;}
  async function rowsFor(state,member){return Promise.all(accounting.related(state,member).map(async row=>({row,...await accounting.inspect(row)})));}
  // Read-only gate immediately before keeper signing and again after
  // durable archive/reservation, immediately before submission. It cannot
  // revoke a signed transaction already released to the network.
  async function validateCharge(claim,record,head,phase){
    if(!chargeEnabled())return {error:'wallet-enrollment-paused'};
    if(claim.action!=='charge'||claim.policy!==terms.policy||!id(claim.walletId)||!format(hash28,claim.owner)||
       !id(claim.fromTx)||!index(claim.fromIndex)||!id(claim.revision)||!shopId(claim.shop)||!nonce(claim.nonce)||
       !id(claim.preview?.txHash)||!index(claim.preview.expiresAtSlot)||!index(claim.validFromSlot)||
       claim.preview.expiresAtSlot-claim.validFromSlot!==120||head.slot<claim.validFromSlot||head.slot+50>=claim.preview.expiresAtSlot||walletChain.wallSlot()+50>=claim.preview.expiresAtSlot||
       clock()>=claim.expires)return {error:'preview-expired'};
    if(!await exactInFlightHealth(claim,phase))return {error:'wallet-enrollment-paused'};
    const member={payment:claim.owner},row=rowFor(record.state,claim.walletId);
    if(!row||row.key!==claim.key||accounting.ownerKey(member)!==claim.key)return {error:'wallet-not-found'};
    const inspected=await accounting.inspect(row,head),latest=inspected.latest;
    const sameReservation=inspected.pending&&row.pending?.txHash===claim.preview.txHash&&row.pending.fromTx===claim.fromTx&&
      row.pending.until===claim.preview.expiresAtSlot&&row.pending.action==='charge'&&row.pending.shop===claim.shop;
    if(inspected.pending&&!sameReservation||phase==='before-submit'&&!sameReservation||
       !latest?.confirmed||!latest.utxo||latest.txHash!==claim.fromTx||latest.utxo.input.outputIndex!==claim.fromIndex||
       latest.state.owner!==claim.owner)return {error:'wallet-state-changed'};
    const m=latest.state.mandates.find(m=>m.shop===claim.shop&&m.nonce===claim.nonce);
    if(!m?.enabled||m.revision!==claim.revision||m.amount!==claim.lovelace||['sPlus','sPro','sUltra'][m.tier]!==claim.tier||
       !sameIdentity(walletIdentity(claim.recipient),m.recipient)||!walletChain.authenticMandate(latest.state,m)||head.now<m.nextDue)
      return {error:'wallet-not-due'};
    if(!offerLocked(listed(record.state,claim),claim))return {error:'price-changed'};
    if(await legacyBlocks(record.state,claim.shop,member)||await accounting.blocksLegacy(record.state,claim.shop,member,claim.walletId))
      return {error:'pay-mode-conflict'};
    await walletChain.verifyUnspent(latest);
    if(walletChain.wallSlot()+50>=claim.preview.expiresAtSlot||clock()>=claim.expires||!chargeEnabled()||!await exactInFlightHealth(claim,phase))return {error:'preview-expired'};
    return {sameReservation,latest};
  }
  async function reserve(claim,head){
    for(let attempt=0;attempt<5;attempt++){
      if(attempt)await retryDelay(attempt-1);
      const fresh=attempt?await walletChain.clock():head;if(fresh.slot>=claim.preview.expiresAtSlot||clock()>=claim.expires)return 'preview-expired';
      let record;try{record=await read(true);}catch(e){if(e?.code==='catalog-conflict')continue;throw e;}
      const rows=record.state.payWallets??[],current=rowFor(record.state,claim.walletId),member={payment:claim.owner};
      if(claim.action!=='charge'&&preparationFence(record.state,member))return 'wallet-preparation-pending';
      if(!format(hash28,claim.owner)||accounting.ownerKey(member)!==claim.key)return 'wallet-authentication';
      if(claim.action==='open'){
        if(!await newOwnerWorkAllowed())return 'wallet-enrollment-paused';
        const related=rows.filter(r=>r.key===claim.key),openRows=await Promise.all(related.map(r=>accounting.inspect(r,fresh)));
        if(current?.openTxHash===claim.preview.txHash&&current.key===claim.key)return null;
        if(current&&current.key!==claim.key)return 'wallet-state-changed';
        if(openRows.some(x=>x.blocking))return 'wallet-existing';
        // Reclaim only independently proven never-included opening. Never
        // delete a closed wallet with paid history; old receipts remain valid.
        const retained=rows.filter(r=>r.walletId!==claim.walletId);
        if(retained.length>=maxRows||related.length>=maxPerOwner)return 'wallet-capacity';
        const item={walletId:claim.walletId,key:claim.key,openTxHash:claim.preview.txHash,until:claim.preview.expiresAtSlot};
        if(!await newOwnerWorkAllowed())return 'wallet-enrollment-paused';
        if(await write(record.version,{...record.state,payWallets:[...retained,item]}))return null;
        continue;
      }
      if(!current||current.key!==claim.key)return 'wallet-not-found';
      if((['topup','mandate'].includes(claim.action)&&!await newOwnerWorkAllowed())||(claim.action==='charge'&&!chargeEnabled()))return 'wallet-enrollment-paused';
      // Charge retries recheck listing/mandate even for identical
      // reservations: a changed offer or revoked mandate never releases CBOR.
      if(claim.action==='charge'){
        const checked=await validateCharge(claim,record,fresh,'assemble');
        if(checked.error)return checked.error;
        if(checked.sameReservation){
          // Even an idempotent signed-body retry must not release CBOR after
          // a concurrent offer/catalog mutation during provider checks.
          if((await read(true)).version!==record.version)continue;
          return null;
        }
      }else{
        if(current.pending?.txHash===claim.preview.txHash)return null;
        const inspected=await accounting.inspect(current,fresh);
        if(inspected.pending||!inspected.latest?.confirmed||!inspected.latest.utxo||inspected.latest.txHash!==claim.fromTx)return 'wallet-state-changed';
        if(claim.action==='mandate'){
          if(!offerLocked(listed(record.state,claim),claim))return 'price-changed';
          if(await legacyBlocks(record.state,claim.shop,member)||await accounting.blocksLegacy(record.state,claim.shop,member,claim.walletId))return 'pay-mode-conflict';
        }
      }
      if(['topup','mandate'].includes(claim.action)&&!await newOwnerWorkAllowed())return 'wallet-enrollment-paused';
      const pending={txHash:claim.preview.txHash,fromTx:claim.fromTx,until:claim.preview.expiresAtSlot,action:claim.action,...(claim.shop?{shop:claim.shop}:{})};
      if(await write(record.version,{...record.state,payWallets:rows.map(r=>r===current?{...r,pending}:r)}))return null;
    }
    return 'busy';
  }
  async function view(record,row,proof,hasPending=false){
    const displayed=await walletChain.display(row.walletId,proof);
    return {...displayed,...(hasPending?{state:'pending-confirmation',confirmed:false}:{}),observedAtSlot:proof.head.slot,pendingTxHash:hasPending?row.pending?.txHash??row.openTxHash:null,pendingOperation:hasPending?row.pending?.action??'open':null,pendingExpiresAtSlot:hasPending?row.pending?.until??row.until:null,recoveryReceipt:receipt(row),mandates:displayed.mandates.map(m=>({...m,merchantName:record.shops.find(s=>s.id===m.shop)?.name??null}))};
  }
  function empty(){return {walletId:null,confirmed:false,state:'not-created',balanceLovelace:'0',minimumStateLovelace:'0',spendableLovelace:'0',mandates:[]};}
  async function handle(action,input,origin,keeperAuthenticated=false){
    try{
      if(action==='terms')return reply({...terms,uiEnabled:config.uiEnabled===true,writesEnabled:enabled(),walletPreparationEnabled:enabled()&&config.walletPreparationEnabled===true,walletPreparationRecovery:config.walletPreparationRecovery===true});
      if(action==='keeper-vaults'){
        if(!keeperAuthenticated||!publicMode&&!chargeEnabled())return reject('wallet-not-found',404);
        // Public authenticated directory discovery is read-only, even while
        // health is negative. This permits independent worker bootstrap without
        // issuing quotes or releasing signatures. Preview behavior unchanged.
        if(input.after!=null&&!id(input.after))return reject('bad-request');
        const {state}=await read(),rows=(state.payWallets??[]).filter(x=>!input.after||x.walletId>input.after).sort((a,b)=>a.walletId.localeCompare(b.walletId));
        const page=rows.slice(0,8);
        return reply({scheme,policy:terms.policy,periodMs:terms.periodMs,namespace:keeperNamespace,next:rows.length>page.length?page.at(-1).walletId:null,wallets:page.map(({walletId,openTxHash,until})=>({walletId,openTxHash,expiresAtSlot:until}))});
      }
      if(action==='charge-check'){
        if(!keeperAuthenticated||!chargeEnabled())return reject('wallet-not-found',404);
        if(!id(input.txHash)||!['before-sign','before-submit'].includes(input.phase))return reject('bad-request');
        const claim=open(quotePurpose,input.ticket,origin);
        if(!claim||claim.action!=='charge'||claim.preview?.txHash!==input.txHash)return reject('preview-expired',409);
        const head=await walletChain.clock(),record=await read(true);
        const checked=await validateCharge(claim,record,head,input.phase);
        if(checked.error)return reject(checked.error,409);
        // Reject any concurrent catalog update during provider checks.
        const fresh=await walletChain.clock();
        if(!await exactInFlightHealth(claim,input.phase))return reject('wallet-state-changed',409);
        const again=await read(true);
        if(again.version!==record.version||!chargeEnabled()||fresh.slot<head.slot||fresh.slot+50>=claim.preview.expiresAtSlot||
           walletChain.wallSlot()+50>=claim.preview.expiresAtSlot||clock()>=claim.expires)return reject('wallet-state-changed',409);
        return reply({scheme,network:'preprod',policy:terms.policy,walletId:claim.walletId,txHash:claim.preview.txHash,
          shop:claim.shop,nonce:claim.nonce,tier:claim.tier,lovelace:claim.lovelace,recipientAddress:claim.recipientAddress,
          revision:claim.revision,sourceVaultRef:{txHash:claim.fromTx,outputIndex:claim.fromIndex},
          expiresAtSlot:claim.preview.expiresAtSlot,validFromSlot:claim.validFromSlot,observedAtSlot:fresh.slot,
          reservation:checked.sameReservation?'reserved':'unreserved'});
      }
      if(action==='assemble'){
        const claim=open(quotePurpose,input.ticket,origin);
        if(!claim||claim.policy!==terms.policy||!id(claim.walletId)||!['open',...ops].includes(claim.action))return reject('preview-expired',409);
        if(claim.action==='charge'&&!keeperAuthenticated)return reject('wallet-not-found',404);
        const head=await walletChain.clock();if(head.slot>=claim.preview.expiresAtSlot)return reject('preview-expired',409);
        // Verify witnessed exact body before reserving and releasing signed CBOR.
        const {signedCbor}=await walletChain.assemble(claim.preview,input.witness);
        const error=await reserve(claim,head);if(error)return reject(error,409);
        return reply({scheme,action:claim.action,walletId:claim.walletId,txHash:claim.preview.txHash,signedCbor,
          ...(claim.action==='open'?{recoveryReceipt:receipt({walletId:claim.walletId,openTxHash:claim.preview.txHash})}:{})});
      }
      const {state,version}=await read();
      const member=walletIdentity(input.wallet?.changeAddress);
      if(input.wallet?.networkId!==0||!member)return reject('wallet-address');
      if(action!=='charge-quote'&&!(['status','positions'].includes(action)?allowsReadPortfolio:allowsPayPortfolio)(input,origin,state))return reject('proof',403);
      if(action==='status'||action==='positions'){
        const records=await rowsFor(state,member),retained=records.filter(x=>!x.reclaimable);
        const live=retained.filter(x=>!x.latest||!x.latest.closed||!x.latest.confirmed);
        if(live.length>1)throw Error('wallet-index-ambiguous');
        const selected=live[0]??retained.at(-1);
        if(action==='positions')return reply({scheme,network:'preprod',policy:terms.policy,wallets:await Promise.all(retained.map(x=>view(state,x.row,x.proof,x.pending||!x.latest)))});
        const requested=input.walletId===undefined?selected:records.find(x=>x.row.walletId===input.walletId);
        if(input.walletId!==undefined&&(!id(input.walletId)||!requested))return reject('wallet-not-found',404);
        let receiptStatus;
        if(input.txHash!==undefined||input.expiresAtSlot!==undefined){
          if(!requested||!id(input.txHash)||!index(input.expiresAtSlot))return reject('bad-request');
          const {row,proof}=requested,entry=proof.entries.find(x=>x.txHash===input.txHash);
          const known=row.openTxHash===input.txHash&&row.until===input.expiresAtSlot||row.pending?.txHash===input.txHash&&row.pending.until===input.expiresAtSlot;
          if(!entry&&!known)return reject('wallet-not-found',404);
          let receiptState=entry?.confirmed?'confirmed':'pending';
          if(!entry&&proof.head.slot>input.expiresAtSlot+margin){
            await walletChain.verifyAbsent(input.txHash);
            if(row.pending?.txHash===input.txHash&&proof.latest?.txHash===row.pending.fromTx&&proof.latest.utxo)await walletChain.verifyUnspent(proof.latest);
            receiptState='expired-unconfirmed';
          }
          receiptStatus={txHash:input.txHash,state:receiptState,confirmed:receiptState==='confirmed',observedAtSlot:proof.head.slot,block:entry?.block??null};
        }
        return reply({scheme,network:'preprod',policy:terms.policy,...(requested?await view(state,requested.row,requested.proof,requested.pending||!requested.latest):empty()),...(receiptStatus?{receipt:receiptStatus}:{})});

      }
      const op=action.slice(0,-6),head=await walletChain.clock();
      if(op!=='charge'&&preparationFence(state,member))return reject('wallet-preparation-pending',409);
      if(action==='open-quote'){
        if(!await newOwnerWorkAllowed())return reject('wallet-enrollment-paused',503);
        if(!format(decimal,input.lovelace)||BigInt(input.lovelace)<=0n||BigInt(input.lovelace)>1000000000000n)return reject('bad-request');
        const records=await rowsFor(state,member);if(records.some(x=>x.blocking))return reject('wallet-existing',409);
        const packet=await walletChain.quote('open',{wallet:input.wallet,amount:input.lovelace,head});
        return quoteReply(packet,{owner:member.payment,key:accounting.ownerKey(member)},op,origin);
      }
      if(!ops.includes(op)||!id(input.walletId))return reject('bad-request');
      const row=rowFor(state,input.walletId);if(!row)return reject('wallet-not-found',404);
      if(op==='charge'){
        if(!keeperAuthenticated||!chargeEnabled())return reject('wallet-not-found',404);
      }else if(row.key!==accounting.ownerKey(member))return reject('wallet-holder',403);
      if(['topup','mandate'].includes(op)&&!await newOwnerWorkAllowed())return reject('wallet-enrollment-paused',503);
      const inspected=await accounting.inspect(row,head),latest=inspected.latest;
      if(inspected.pending||!latest?.confirmed||!latest.utxo)return reject('wallet-state-changed',409);
      const args={wallet:input.wallet,latest,head};
      let authorization={owner:latest.state.owner,key:row.key,fromTx:latest.txHash};
      if(op==='mandate'){
        if(!shopId(input.shop)||!validTierLovelace(input.lovelace))return reject('bad-request');
        const offer=listed(state,input);if(!offer)return reject('price-changed',409);
        const merchant=walletIdentity(offer.shop.address);if(isSelf(member,merchant))return reject('same-role',409);
        if(await legacyBlocks(state,input.shop,member)||await accounting.blocksLegacy(state,input.shop,member,row.walletId))return reject('pay-mode-conflict',409);
        const revision=createHash('sha256').update(JSON.stringify([scheme,offer.shop.id,offer.shop.address,offer.offer.id,offer.offer.lovelace,String(version)])).digest('hex');
        Object.assign(args,offer,{revision});
        Object.assign(authorization,{shop:input.shop,tier:input.tier,lovelace:input.lovelace,recipient:offer.shop.address});
      }else if(['cancel','prune','charge'].includes(op)){
        if(!shopId(input.shop)||!nonce(input.nonce))return reject('bad-request');
        Object.assign(args,{shop:input.shop,nonce:input.nonce});authorization.shop=input.shop;
        if(op==='charge'){
          const m=latest.state.mandates.find(m=>m.shop===input.shop&&m.nonce===input.nonce);
          if(!m?.enabled||!walletChain.authenticMandate(latest.state,m))return reject('wallet-not-due',409);
          // Existing accepted prices are immutable. Do not silently renew after
          // merchant unlists or changes terms; require a new owner mandate.
          const o=state.shops.find(s=>s.id===m.shop&&s.public),offer=o?.payOffers?.find(x=>x.id===['sPlus','sPro','sUltra'][m.tier]&&x.enabled!==false);
          if(!o||!offer||offer.lovelace!==m.amount||!sameIdentity(walletIdentity(o.address),m.recipient))return reject('price-changed',409);
          if(await legacyBlocks(state,m.shop,{payment:latest.state.owner})||await accounting.blocksLegacy(state,m.shop,{payment:latest.state.owner},row.walletId))return reject('pay-mode-conflict',409);
          Object.assign(authorization,{tier:['sPlus','sPro','sUltra'][m.tier],lovelace:m.amount,recipient:o.address,nonce:m.nonce,revision:m.revision,fromIndex:latest.utxo.input.outputIndex});
          if(publicMode){const ready=await readyPublicHealth();if(!ready)return reject('wallet-enrollment-paused',503);authorization.publicHealth=publicHealthFence(ready);}
        }
      }else if(op==='topup'||op==='withdraw'){
        if(!format(decimal,input.lovelace)||BigInt(input.lovelace)<=0n||BigInt(input.lovelace)>1000000000000n)return reject('bad-request');
        args.amount=input.lovelace;
      }
      const packet=await walletChain.quote(op,args);
      if(op==='charge'&&publicMode){
        const ready=await readyPublicHealth();
        if(!ready||!samePublicHealthFence(authorization.publicHealth,publicHealthFence(ready)))return reject('wallet-enrollment-paused',503);
      }
      return quoteReply(packet,authorization,op,origin);
    }catch(e){
      const allowed=new Set(['wallet-keeper','wallet-collateral','wallet-insufficient','wallet-fee-cap','wallet-not-due','wallet-state-changed','wallet-holder','wallet-authentication','wallet-balance','wallet-operation','wallet-mandate','wallet-quote-stale','wallet-preview','wallet-size','wallet-address','wallet-network','no-funds','unverified-wallet','witness-incomplete','witness-format','witness-mismatch']);
      if(e?.code==='wallet-collateral'&&config.walletPreparationEnabled===true&&action.endsWith('-quote')&&action!=='charge-quote'){
        const current=await read();if(!allowsPayPortfolio(input,origin,current.state))return reject('proof',403);
        const prep=preparationFailureTicket({action,input,origin,seal,clock});if(prep)return reply({code:'wallet-collateral',...prep},409);
      }
      if(allowed.has(e?.code))return reject(e.code,e.code==='wallet-holder'?403:409);
      return reject(e?.code==='directory-unavailable'?'directory-unavailable':'wallet-unavailable',503);
    }
  }
  function quoteReply(packet,authorization,action,origin){
    const ticket=seal(quotePurpose,{...authorization,...(action==='charge'?{recipientAddress:packet.summary.recipientAddress,validFromSlot:packet.summary.validFromSlot}:{}),action,origin,policy:terms.policy,walletId:packet.summary.walletId,expires:clock()+ticketTTL,preview:packet.preview});
    if(ticket.length>206000)throw Error('wallet-ticket-size');return reply({...packet.summary,ticket});
  }
  return handle;
}
function sameIdentity(a,b){return !!a&&!!b&&a.payment===b.payment&&a.stake===b.stake;}
