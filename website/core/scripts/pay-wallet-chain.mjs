import {validNativeInputScope} from './native-owner-terminal.mjs';
// Experimental V3 shared payment wallet, never submits or holds owner keys.
import {blake2b} from '@noble/hashes/blake2b';
import {
  applyParamsToScript,collateral,cst,deserializeDatum,guard,mBool,mConStr,mConStr0,mConStr1,mNone,mPubKeyAddress,mSome,
  minCoin,mint,output,outputReference,resolveScriptHash,serializeData,spend,TxBuilder,validity
} from '@meshsdk/core';
import {assembleWalletWitness,chainCoin,createKoiosPreprodReads,decodeWallet,parseProtocol,verifiedJoinInputs} from '../worker-beta/unsigned-preprod.ts';
import {smartWalletCode} from './pay-wallet-blueprint.mjs';
import {assertAutopayWalletCosts} from './autopay-chain.mjs';
import {decimal,hash28,hash32,index,merchantId,tiers,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const walletScheme='dyad-pay-wallet-v3',periodMs=2592000000,maxMandates=6;
export const feeCap=1000000n,sharedFloor=2000000n,collateralFloor=5000000n;
export function payWalletPolicyFor(keeperPayment){if(!format(hash28,keeperPayment))throw Error('wallet-keeper-pin');const code=applyParamsToScript(smartWalletCode,[keeperPayment]),policy=resolveScriptHash(code,'V3'),scriptAddress=new TxBuilder({network:'preprod',evaluator:null}).scriptAddress({code,version:'V3'});return {code,policy,scriptAddress};}
const depth=6,base='https://preprod.koios.rest/api/v1/';
const maxHistory=2048,pageSize=64;
const conflict=code=>Object.assign(Error(code),{code});
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const format=(pattern,value)=>typeof value==='string'&&pattern.test(value);
const addressFor=({payment,stake})=>cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:stake},0);
const addressData=({payment,stake})=>mPubKeyAddress(payment,stake);
const max=(a,b)=>a>b?a:b;
const n=(v)=>{const q=Number(v?.int);if(!index(q))throw Error('wallet-datum');return q;};
const big=(v)=>{const x=String(v?.int);if(!decimal.test(x))throw Error('wallet-datum');return x;};
const b=(v,p)=>{if(!format(p,v?.bytes))throw Error('wallet-datum');return v.bytes;};
function fields(v,count,kind=0){if(Number(v?.constructor)!==kind||!Array.isArray(v.fields)||v.fields.length!==count)throw Error('wallet-datum');return v.fields;}
function decodeAddress(v){const [p,s]=fields(v,2);return {payment:b(fields(p,1)[0],hash28),stake:b(fields(fields(fields(s,1)[0],1)[0],1)[0],hash28)};}
const paidData=p=>mConStr0([p.tier,addressData(p.recipient),BigInt(p.amount),BigInt(p.nonce),p.until,p.revision,p.tag]);
function mandateData(m){return mConStr0([m.shop,m.tier,addressData(m.recipient),BigInt(m.amount),BigInt(m.nonce),mBool(m.enabled),m.nextDue,m.paid?mSome(paidData(m.paid)):mNone(),m.revision,m.tag]);}
export function walletDatum(s){return mConStr0([s.owner,addressData(s.refund),s.walletId,BigInt(s.nextNonce),s.mandates.map(mandateData),s.tag]);}
function decodePaid(raw){if(Number(raw?.constructor)===1){fields(raw,0,1);return null;}const [t,r,a,nonce,until,revision,tag]=fields(fields(raw,1)[0],7);return {tier:n(t),recipient:decodeAddress(r),amount:big(a),nonce:big(nonce),until:n(until),revision:b(revision,hash32),tag:b(tag,hash32)};}
function decodeMandate(raw){const [shop,t,r,a,nonce,en,due,paid,revision,tag]=fields(raw,10);const enabled=Number(en?.constructor);if(![0,1].includes(enabled))throw Error('wallet-datum');fields(en,0,enabled);return {shop:b(shop,merchantId),tier:n(t),recipient:decodeAddress(r),amount:big(a),nonce:big(nonce),enabled:enabled===1,nextDue:n(due),paid:decodePaid(paid),revision:b(revision,hash32),tag:b(tag,hash32)};}
function validOffer(owner,o){return Number.isInteger(o.tier)&&tiers[o.tier]&&validTierLovelace(o.amount)&&o.recipient.payment!==owner&&
  format(hash28,o.recipient.payment)&&format(hash28,o.recipient.stake)&&decimal.test(o.nonce)&&BigInt(o.nonce)<9007199254740991n&&format(hash32,o.revision)&&format(hash32,o.tag);}
export function decodePayWallet(cbor){
  const [owner,refund,id,nextNonce,mandates,tag]=fields(deserializeDatum(cbor),6);
  if(!Array.isArray(mandates?.list))throw Error('wallet-datum');
  const state={owner:b(owner,hash28),refund:decodeAddress(refund),walletId:b(id,hash32),nextNonce:big(nextNonce),mandates:mandates.list.map(decodeMandate),tag:b(tag,hash32)};
  const valid=state.refund.payment===state.owner&&BigInt(state.nextNonce)<=9007199254740991n&&state.mandates.length<=maxMandates&&
    new Set(state.mandates.map(m=>m.shop)).size===state.mandates.length&&new Set(state.mandates.map(m=>m.nonce)).size===state.mandates.length&&
    state.mandates.every(m=>validOffer(state.owner,m)&&BigInt(m.nonce)<BigInt(state.nextNonce)&&m.nextDue>0&&(!m.paid||(validOffer(state.owner,m.paid)&&BigInt(m.paid.nonce)<=BigInt(m.nonce)&&m.paid.until>0&&m.paid.until<=m.nextDue)));
  if(!valid)throw Error('wallet-datum');
  return state;
}
export function walletIdFor(seed){return Buffer.from(blake2b(Buffer.from(serializeData(outputReference(seed.txHash,seed.outputIndex),'JSON'),'hex'),{dkLen:32})).toString('hex');}
export function walletTag(mac,policy,s){return mac(walletScheme+'-owner',JSON.stringify(['preprod',policy,s.walletId,s.owner,s.refund.payment,s.refund.stake])).toString('hex');}
export function mandateTag(mac,policy,s,shop,m){return mac(walletScheme+'-mandate',JSON.stringify(['preprod',policy,s.walletId,s.owner,s.refund.payment,s.refund.stake,shop,m.tier,m.recipient.payment,m.recipient.stake,m.amount,m.nonce,periodMs,String(feeCap),m.revision])).toString('hex');}
export function chargeSuccessor(state,m,upper){const until=upper+periodMs;return {...state,mandates:state.mandates.map(x=>x.shop!==m.shop?x:{...x,nextDue:until,paid:{tier:x.tier,recipient:x.recipient,amount:x.amount,nonce:x.nonce,until,revision:x.revision,tag:x.tag}})};}
const plain=o=>!o.amount().multiasset()?.size&&!o.datum()&&!o.scriptRef();
const refId=i=>String(i.transactionId())+'#'+String(i.index());
const exactRef=u=>u.input.txHash+'#'+u.input.outputIndex;
function cleanBody(body){return !body.withdrawals()?.size&&!body.certs()?.size()&&!body.referenceInputs()?.size()&&!body.update()&&!body.votingProcedures()&&!body.proposalProcedures()?.size()&&!body.donation();}

export function createPayWalletChain({tip,mac,now=Date.now,fetcher=fetch,reads=createKoiosPreprodReads(fetcher),protocolSnapshot,recoveryOnly=false,keeperPayment,expectedPolicy,expectedAddress}){
  const derived=payWalletPolicyFor(keeperPayment),{code,policy,scriptAddress:address}=derived;
  if(policy!==expectedPolicy||address!==expectedAddress)throw Error('wallet-policy-pin');
  const script={code,version:'V3'},timing=new TxBuilder({network:'preprod',evaluator:null});
  const terms={scheme:walletScheme,network:'preprod',policy,scriptAddress:address,keeperPayment,periodMs,maxMandates,maxNetworkFeeLovelace:String(feeCap),sharedFloorLovelace:String(sharedFloor),confirmationBlocks:depth};
  const authentic=s=>recoveryOnly||walletTag(mac,policy,s)===s.tag;
  const authenticMandate=(s,m)=>!recoveryOnly&&mandateTag(mac,policy,s,m.shop,m)===m.tag;
  const authenticPaid=(s,m)=>!recoveryOnly&&!!m.paid&&mandateTag(mac,policy,s,m.shop,m.paid)===m.paid.tag;
  const makeOutput=(state,coin)=>output({address,value:{lovelace:coin,[policy+state.walletId]:1n},datum:{type:'inline',data:walletDatum(state)}});
  const minimum=(state,coin,params)=>max(sharedFloor,minCoin(makeOutput(state,coin),params));
  async function request(path,input){const res=await fetcher(base+path,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(8000),...(input?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)}:{})});if(!res.ok)throw Error('wallet-index');const rows=await res.json();if(!Array.isArray(rows))throw Error('wallet-index');return rows;}
  async function protocol(epoch){
    if(protocolSnapshot)return protocolSnapshot(epoch);
    const rows=await request('epoch_params?_epoch_no='+epoch),params=parseProtocol(rows,epoch);
    const costModels=['PlutusV1','PlutusV2','PlutusV3'].map(language=>rows[0].cost_models?.[language]);
    if(costModels.some(x=>!Array.isArray(x)||x.length<100||x.length>400||!x.every(Number.isSafeInteger)))throw Error('cost-models');return {params,costModels};
  }
  async function clock(){const head=await tip(),time=timing.timeAt(head.slot);if(!index(head.slot)||!index(head.height)||!index(head.epoch)||time!==head.blockTime*1000)throw Error('wallet-tip');return {...head,now:time};}
  const wallSlot=()=>timing.slotAt(now());
  async function payerInputs(wallet,onlyCollateral){
    const payer=await decodeWallet(wallet,true);
    const items=(await verifiedJoinInputs(reads,payer,address)).filter(u=>cst.deserializeAddress(u.output.address).toBytes().slice(2,58)===payer.paymentHash);
    items.sort((a,b)=>chainCoin(a)>chainCoin(b)?-1:chainCoin(a)<chainCoin(b)?1:0);
    const coin=items.findLast(x=>chainCoin(x)>=collateralFloor);
    if(!coin||(!onlyCollateral&&items.length<2))throw conflict('wallet-collateral');
    return {payer,coin,available:onlyCollateral?[]:items.filter(x=>x!==coin)};
  }
  function readOutput(row,id,hash){
    const a=row.asset_list?.find(x=>x.policy_id===policy&&x.asset_name===id);if(!a)return null;
    if(row.payment_addr?.bech32!==address||row.asset_list.length!==1||String(a.quantity)!=='1'||!index(row.tx_index)||row.reference_script||!row.inline_datum||!decimal.test(String(row.value)))throw Error('wallet-output');
    const data=row.inline_datum.bytes??serializeData(row.inline_datum.value,'JSON'),state=decodePayWallet(data),coin=BigInt(row.value);
    if(state.walletId!==id||coin<sharedFloor)throw Error('wallet-output');
    return {state,coin,utxo:{input:{txHash:hash,outputIndex:row.tx_index},output:{address,amount:[{unit:'lovelace',quantity:String(coin)},{unit:policy+id,quantity:'1'}],plutusData:data}}};
  }
  async function verifyAbsent(hash){if(!format(hash32,hash))throw Error('wallet-hash');const rows=await request('tx_info',{_tx_hashes:[hash],_inputs:true,_assets:true,_scripts:true});if(rows.length)throw Error('wallet-index');}
  async function verifyUnspent(latest){const ref=latest?.utxo?.input;if(!latest?.confirmed||!format(hash32,ref?.txHash)||!index(ref?.outputIndex))throw conflict('wallet-state-changed');const rows=await request('utxo_info',{_utxo_refs:[ref.txHash+'#'+ref.outputIndex],_extended:false});if(rows.length!==1||rows[0].tx_hash!==ref.txHash||rows[0].tx_index!==ref.outputIndex||rows[0].is_spent!==false)throw conflict('wallet-state-changed');return true;}
  function verifyPayment(row,prior,next){
    const old=prior.state,newState=next.state;
    const changed=newState.mandates.filter(m=>{
      const previous=old.mandates.find(x=>x.shop===m.shop);
      return !!m.paid&&(!previous?.paid||!eq(m.paid,previous.paid));
    });
    if(!changed.length)return null;
    if(changed.length!==1||row.inputs.length!==1||row.outputs.length!==2)throw Error('wallet-payment-evidence');
    const m=changed[0],prev=old.mandates.find(x=>x.shop===m.shop),fee=BigInt(row.fee??'-1');
    if(!prev?.enabled||fee<1n||fee>feeCap||next.coin!==prior.coin-BigInt(prev.amount)-fee||
       m.paid.until!==m.nextDue||!eq(m.paid,{tier:prev.tier,recipient:prev.recipient,amount:prev.amount,nonce:prev.nonce,until:m.paid.until,revision:prev.revision,tag:prev.tag})||
       !eq(chargeSuccessor(old,prev,m.paid.until-periodMs),newState))throw Error('wallet-payment-evidence');
    const matches=row.outputs.filter(o=>o.payment_addr?.bech32===addressFor(prev.recipient)&&String(o.value)===prev.amount&&Array.isArray(o.asset_list)&&o.asset_list.length===0&&!o.inline_datum&&!o.datum_hash&&!o.reference_script);
    if(matches.length!==1)throw Error('wallet-payment-evidence');
    if(!authenticMandate(old,prev)||!authenticPaid(newState,m))return null;
    return {shop:m.shop,member:old.owner,tier:tiers[prev.tier].id,amount:prev.amount,fee:String(fee),paidUntil:m.paid.until,nonce:prev.nonce};
  }
  // Recovery needs only the authentic one-shot mint and exact live NFT UTxO,
  // not the application catalog or a potentially unbounded historical scan.
  async function locateCurrent(receipt){
    if(!recoveryOnly||receipt?.policy!==policy||receipt?.scriptAddress!==address||receipt?.keeperPayment!==keeperPayment||
       !format(hash32,receipt?.walletId)||!format(hash32,receipt?.openTxHash))throw Error('wallet-recovery-receipt');
    const id=receipt.walletId,head=await clock();
    const refs=await request('asset_utxos',{_asset_list:[[policy,id]],_extended:true});
    if(refs.length!==1||!format(hash32,refs[0].tx_hash)||!index(refs[0].tx_index))throw Error('wallet-recovery-utxo');
    const ref=refs[0],hashes=[...new Set([receipt.openTxHash,ref.tx_hash])];
    const records=await request('tx_info',{_tx_hashes:hashes,_inputs:true,_assets:true,_scripts:true});
    if(records.length!==hashes.length||new Set(records.map(r=>r.tx_hash)).size!==hashes.length||
       records.some(r=>!hashes.includes(r.tx_hash)||!Array.isArray(r.outputs)||!Array.isArray(r.plutus_contracts)||
         !r.plutus_contracts.some(x=>x.script_hash===policy)||r.plutus_contracts.some(x=>x.valid_contract!==true)||
         !index(r.block_height)||head.height-r.block_height<depth||!index(r.absolute_slot)||r.absolute_slot>head.slot))throw Error('wallet-recovery-evidence');
    const opened=records.find(r=>r.tx_hash===receipt.openTxHash),current=records.find(r=>r.tx_hash===ref.tx_hash);
    const initial=opened.outputs.map(o=>readOutput(o,id,opened.tx_hash)).filter(Boolean);
    if(!opened.assets_minted?.some(a=>a.policy_id===policy&&a.asset_name===id&&String(a.quantity)==='1')||
       initial.length!==1||initial[0].state.nextNonce!=='0'||initial[0].state.mandates.length!==0)throw Error('wallet-recovery-evidence');
    const live=current.outputs.map(o=>readOutput(o,id,current.tx_hash)).filter(Boolean);
    if(live.length!==1||live[0].utxo.input.outputIndex!==ref.tx_index||live[0].state.owner!==initial[0].state.owner||
       !eq(live[0].state.refund,initial[0].state.refund)||live[0].state.tag!==initial[0].state.tag)throw Error('wallet-recovery-evidence');
    const latest={...live[0],closed:false,confirmed:true,txHash:current.tx_hash,slot:current.absolute_slot,block:current.block_height};
    await verifyUnspent(latest);return {head,latest};
  }
  async function observe(id,knownHead){
    const head=knownHead??await clock(),events=[];
    if(!format(hash32,id))throw Error('wallet-id');
    // Explicit bounded pagination: never infer absence from a partial response.
    for(let offset=0;offset<=maxHistory;offset+=pageSize){
      const page=await request('asset_txs?_asset_policy='+policy+'&_asset_name='+id+'&_history=true&limit='+pageSize+'&offset='+offset);
      if(page.length>pageSize)throw Error('wallet-history');
      events.push(...page);if(events.length>maxHistory)throw Error('wallet-history-review-required');
      if(page.length<pageSize)break;
    }
    if(!events.length)return {head,entries:[],latest:null};
    const ids=events.map(x=>x.tx_hash);if(ids.some(x=>!format(hash32,x))||new Set(ids).size!==ids.length)throw Error('wallet-history');
    const records=[];
    for(let i=0;i<ids.length;i+=16){const expected=ids.slice(i,i+16),page=await request('tx_info',{_tx_hashes:expected,_inputs:true,_assets:true,_scripts:true});
      if(page.length!==expected.length||new Set(page.map(x=>x.tx_hash)).size!==expected.length||page.some(x=>!expected.includes(x.tx_hash)))throw Error('wallet-history');records.push(...page);}
    if(records.some(r=>!Array.isArray(r.inputs)||!Array.isArray(r.outputs)||!Array.isArray(r.plutus_contracts)||!r.plutus_contracts.some(x=>x.script_hash===policy)||r.plutus_contracts.some(x=>x.valid_contract!==true)||!index(r.block_height)||r.block_height>head.height||!index(r.absolute_slot)||r.absolute_slot>head.slot))throw Error('wallet-history');
    const entries=[];let prior=null;
    while(records.length){
      const found=records.filter(r=>prior?r.inputs.some(i=>i.tx_hash===prior.utxo?.input.txHash&&i.tx_index===prior.utxo?.input.outputIndex):r.assets_minted?.some(a=>a.policy_id===policy&&a.asset_name===id&&String(a.quantity)==='1'));
      if(found.length!==1)throw Error('wallet-history');const row=found[0];records.splice(records.indexOf(row),1);
      const outputs=row.outputs.map(o=>readOutput(o,id,row.tx_hash)).filter(Boolean),next=outputs[0]??null;
      if(outputs.length>1||(!prior&&(!next||next.state.mandates.length||next.state.nextNonce!=='0'))||
         (prior&&(row.absolute_slot<prior.slot||row.block_height<prior.block||(!next&&!row.assets_minted?.some(a=>a.policy_id===policy&&a.asset_name===id&&String(a.quantity)==='-1'))))||
         (!next&&records.length))throw Error('wallet-history');
      if(next&&(!authentic(next.state)||(prior&&(!eq({owner:next.state.owner,refund:next.state.refund,id:next.state.walletId,tag:next.state.tag},{owner:prior.state.owner,refund:prior.state.refund,id:prior.state.walletId,tag:prior.state.tag})))))throw Error('wallet-authentication');
      const payment=prior&&next?verifyPayment(row,prior,next):null;
      // Confirmed state and historic payment proof, never optimistic DB.
      prior={state:next?.state??prior.state,coin:next?.coin??0n,utxo:next?.utxo??null,closed:!next,payment,
        txHash:row.tx_hash,slot:row.absolute_slot,block:row.block_height,confirmed:head.height-row.block_height>=depth};entries.push(prior);
    }
    return {head,entries,latest:prior};
  }
  async function display(id,proof){
    const {head,entries,latest}=proof;if(!latest)return {walletId:id,confirmed:false,state:'pending-confirmation',balanceLovelace:'0',minimumStateLovelace:'0',spendableLovelace:'0',mandates:[]};
    const stable=entries.findLast(e=>e.confirmed),when=Math.max(head.now,now()),pending=!latest.confirmed;
    const basis=stable??latest,closed=basis.closed,coin=closed?0n:basis.coin;
    const params=closed?null:(await protocol(head.epoch)).params,minimumCoin=closed?0n:minimum(basis.state,coin,params);
    const paidByShop=new Map();for(const e of entries)if(e.confirmed&&e.payment)paidByShop.set(e.payment.shop,e.payment);
    const mandates=basis.state.mandates.map(m=>{
      const paid=paidByShop.get(m.shop),eligible=!!paid&&paid.paidUntil>when,enabled=!closed&&m.enabled&&authenticMandate(basis.state,m);
      let status=enabled?(eligible?'active':when>=m.nextDue?'due':'pending'):(eligible?'cancelled':'expired');
      if(enabled&&!eligible&&when>=m.nextDue){const proposed=chargeSuccessor(basis.state,m,when+120000);const min=minimum(proposed,coin,params);if(coin-BigInt(m.amount)-1n<min)status='insufficient';}
      return {shop:m.shop,tier:tiers[m.tier].id,lovelace:m.amount,nonce:m.nonce,enabled,paidTier:paid?.tier??null,paidUntil:paid?.paidUntil??null,nextDue:enabled?m.nextDue:null,state:pending?'pending':status,eligible};
    });
    return {walletId:id,confirmed:!!stable&&!pending,state:pending?'pending-confirmation':closed?'closed':'open',
      txHash:latest.txHash,balanceLovelace:String(coin),minimumStateLovelace:String(minimumCoin),spendableLovelace:String(max(0n,coin-minimumCoin)),mandates};
  }
  async function quote(operation,{wallet,latest,head,amount,offer,shop,revision,nonce}){
    const close=operation==='close',charge=operation==='charge',open=operation==='open';
    if(recoveryOnly&&!['close','withdraw','cancel','prune'].includes(operation))throw conflict('wallet-recovery-only');
    const [{payer,coin,available},{params,costModels}]=await Promise.all([payerInputs(wallet,charge||close),protocol(head.epoch),open?null:verifyUnspent(latest)]);
    const builder=new TxBuilder({network:'preprod',params,costModels});
    // Refresh after every remote read; short validity only after state and wallet checks.
    const fresh=await clock();if(fresh.epoch!==head.epoch||fresh.slot<head.slot)throw conflict('wallet-state-changed');
    const lower=fresh.slot,upper=lower+(charge?120:90),upperTime=timing.timeAt(upper);
    if(upper<=wallSlot()+50)throw conflict('wallet-quote-stale');
    let state,after,balanceBefore=0n,balanceAfter,parts,feeParts=null,selectedMandate=null;
    if(open){
      const seed=available[0],refund=walletIdentity(wallet.changeAddress);
      if(!refund||!decimal.test(amount??'')||BigInt(amount)<sharedFloor)throw conflict('wallet-balance');
      state={owner:payer.paymentHash,refund,walletId:walletIdFor(seed.input),nextNonce:'0',mandates:[],tag:''};state.tag=walletTag(mac,policy,state);
      after=state;balanceAfter=BigInt(amount);
      parts=[spend.pubKey({utxo:seed}),guard.pubKey({keyHash:state.owner}),mint.plutus({script,redeemer:{data:{type:'JSON',content:{constructor:0,fields:[outputReference(seed.input.txHash,seed.input.outputIndex)]}}},assets:{[state.walletId]:1n}}),makeOutput(state,balanceAfter)];
    }else{
      state=latest.state;balanceBefore=latest.coin;
      if(!authentic(state)||!latest.utxo)throw conflict('wallet-authentication');
      const payerIdentity=walletIdentity(wallet.changeAddress);
      if(!charge&&(!payerIdentity||payerIdentity.payment!==state.owner||!eq(payerIdentity,state.refund)))throw conflict('wallet-holder');
      const unlock=(redeemer)=>spend.plutus({script,utxo:latest.utxo,datum:'inline',redeemer:{data:redeemer}});
      const memberGuard=guard.pubKey({keyHash:state.owner});
      after=state;balanceAfter=balanceBefore;
      if(charge){
        if(payer.paymentHash!==keeperPayment)throw conflict('wallet-keeper');
        const m=state.mandates.find(x=>x.shop===shop&&x.nonce===nonce);
        if(!m?.enabled||!authenticMandate(state,m)||fresh.now<m.nextDue)throw conflict('wallet-not-due');selectedMandate=m;after=chargeSuccessor(state,m,upperTime);
        feeParts=fee=>{const nextCoin=balanceBefore-BigInt(m.amount)-fee;if(nextCoin<minimum(after,max(0n,nextCoin),params))throw conflict('wallet-insufficient');
          balanceAfter=nextCoin;return [unlock(mConStr0([shop,BigInt(nonce)])),guard.pubKey({keyHash:keeperPayment}),output({address:addressFor(m.recipient),value:{lovelace:BigInt(m.amount)}}),makeOutput(after,nextCoin)];};
      }else if(close){
        after=null;balanceAfter=0n;
        feeParts=fee=>{if(balanceBefore<=fee)throw conflict('wallet-insufficient');return [unlock(mConStr(6,[mBool(true)])),memberGuard,mint.plutus({script,redeemer:{data:mConStr1([])},assets:{[state.walletId]:-1n}}),output({address:addressFor(state.refund),value:{lovelace:balanceBefore-fee}})];};
      }else{
        let redeemer;
        if(operation==='topup'||operation==='withdraw'){
          if(!decimal.test(amount??'')||BigInt(amount)<=0n)throw conflict('wallet-balance');const delta=BigInt(amount);
          balanceAfter=operation==='topup'?balanceBefore+delta:balanceBefore-delta;
          redeemer=mConStr(operation==='topup'?1:2,[delta]);
        }else if(operation==='mandate'){
          const merchant=walletIdentity(shop.address),tier=tiers.findIndex(x=>x.id===offer.id),prior=state.mandates.find(x=>x.shop===shop.id);
          if(!merchant||merchant.payment===state.owner||tier<0||!validTierLovelace(offer.lovelace)||!format(hash32,revision)||BigInt(state.nextNonce)>=9007199254740991n||(!prior&&state.mandates.length>=maxMandates))throw conflict('wallet-mandate');
          const m={shop:shop.id,tier,recipient:merchant,amount:offer.lovelace,nonce:state.nextNonce,enabled:true,nextDue:prior?.nextDue??upperTime,paid:prior?.paid??null,revision,tag:''};m.tag=mandateTag(mac,policy,state,m.shop,m);
          selectedMandate=m;after={...state,nextNonce:String(BigInt(state.nextNonce)+1n),mandates:prior?state.mandates.map(x=>x.shop===m.shop?m:x):[...state.mandates,m]};
          redeemer=mConStr(3,[m.shop,tier,addressData(merchant),BigInt(m.amount),revision,m.tag]);
        }else if(operation==='cancel'||operation==='prune'){
          const m=state.mandates.find(x=>x.shop===shop&&x.nonce===nonce);
          if(!m||(operation==='cancel'?!m.enabled:m.enabled||m.paid&&m.paid.until>fresh.now))throw conflict('wallet-mandate');
          selectedMandate=m;after={...state,mandates:operation==='cancel'?state.mandates.map(x=>x.shop===m.shop?{...x,enabled:false}:x):state.mandates.filter(x=>x.shop!==m.shop)};
          redeemer=mConStr(operation==='cancel'?4:5,[shop,BigInt(nonce)]);
        }else throw conflict('wallet-operation');
        if(balanceAfter<minimum(after,max(0n,balanceAfter),params))throw conflict('wallet-insufficient');
        // Explicit ordinary owner input pays the owner-signed fee; withdrawal
        // surplus alone must never silently fund it.
        parts=[unlock(redeemer),spend.pubKey({utxo:available[0]}),memberGuard,makeOutput(after,balanceAfter)];
      }
    }
    if(after&&!feeParts&&balanceAfter<minimum(after,max(0n,balanceAfter),params))throw conflict('wallet-insufficient');
    const common=[validity({invalidBefore:lower,invalidHereafter:upper}),collateral({utxo:coin})],options={payer:{changeAddress:payer.address,utxos:available},topUpCollateral:false};
    let built;
    try{
      if(feeParts){let fee=1n;for(let i=0;i<12;i++){try{built=await builder.build([...common,...feeParts(fee)],{...options,fee});break;}catch(e){const required=e?.details?.minFee;if(e?.code!=='FEE_TOO_LOW'||typeof required!=='bigint'||required<=fee)throw e;if(required>feeCap)throw conflict('wallet-fee-cap');fee=required;}}if(!built)throw conflict('wallet-fee-cap');}
      else built=await builder.build([...common,...parts],options);
    }catch(e){if(e?.code==='INSUFFICIENT_COLLATERAL')throw conflict('wallet-collateral');if(e?.code==='INSUFFICIENT_FUNDS'||e?.code==='OUTPUT_BELOW_MIN_COIN')throw conflict('wallet-insufficient');throw e;}
    const body=cst.Transaction.fromCbor(built.tx).body(),costs=assertAutopayWalletCosts(body,{collateralInputLovelace:chainCoin(coin),expectedCollateralRef:exactRef(coin),returnAddress:payer.address,collateralPercent:params.collateralPercent});
    const signers=body.requiredSigners()?.values()??[];if(!signers.some(k=>k.toCore()===(charge?keeperPayment:state.owner)))throw conflict('wallet-preview');
    const unit=policy+state.walletId,outputs=body.outputs(),inputs=body.inputs().values().map(refId),owned=new Set(available.map(exactRef));
    if(!cleanBody(body)||body.fee()!==built.fee||upper!==body.ttl()||lower!==body.validityStartInterval()||upper<=wallSlot()+50)throw conflict('wallet-preview');
    const foreign=inputs.filter(i=>!owned.has(i));if(open?foreign.length!==0:foreign.length!==1||foreign[0]!==exactRef(latest.utxo))throw conflict('wallet-preview');
    const created=outputs.filter(o=>o.toCore().address===address);
    if(close){
      if(inputs.length!==1||outputs.length!==1||!plain(outputs[0])||outputs[0].toCore().address!==addressFor(state.refund)||outputs[0].amount().coin()!==balanceBefore-body.fee()||body.mint()?.size!==1||body.mint().get(unit)!==-1n)throw conflict('wallet-preview');
    }else{
      const o=created[0];if(created.length!==1||o.amount().coin()!==balanceAfter||o.amount().multiasset()?.size!==1||o.amount().multiasset().get(unit)!==1n||!o.datum()?.asInlineData()||!eq(decodePayWallet(o.datum().asInlineData().toCbor()),after)||o.scriptRef())throw conflict('wallet-preview');
      if(open?body.mint()?.size!==1||body.mint().get(unit)!==1n:body.mint()?.size)throw conflict('wallet-preview');
      if(charge){const m=selectedMandate,others=outputs.filter(x=>x!==o);if(inputs.length!==1||others.length!==1||!plain(others[0])||others[0].toCore().address!==addressFor(m.recipient)||others[0].amount().coin()!==BigInt(m.amount)||balanceAfter!==balanceBefore-BigInt(m.amount)-body.fee())throw conflict('wallet-preview');}
      else if(outputs.some(x=>x!==o&&(!plain(x)||x.toCore().address!==addressFor(state.refund))))throw conflict('wallet-preview');
    }
    const min=after?minimum(after,balanceAfter,params):0n;
    return {state,after,preview:{network:'preprod',txHash:built.txHash,expiresAtSlot:upper,previewRecord:built.toJSON()},
      summary:{action:operation,network:'preprod',scheme:walletScheme,policy,walletId:state.walletId,txHash:built.txHash,unsignedCbor:built.tx,expiresAtSlot:upper,validFromSlot:lower,...costs,
      sourceVaultRef:open?null:{...latest.utxo.input},priorDatumCbor:open?null:latest.utxo.output.plutusData,
      balanceBeforeLovelace:String(balanceBefore),balanceAfterLovelace:String(balanceAfter),minimumStateLovelace:String(min),spendableLovelace:String(max(0n,balanceAfter-min)),
      ...(close?{refundLovelace:String(balanceBefore-body.fee())}:{}),...(selectedMandate?{shop:selectedMandate.shop,nonce:selectedMandate.nonce,tier:tiers[selectedMandate.tier].id,lovelace:selectedMandate.amount,nextDue:selectedMandate.nextDue,recipientAddress:addressFor(selectedMandate.recipient)}:{})}};
  }
  // Read-only exact quote restoration for dormant signer-parent authority.
  // The parent-minted ticket binds the exact original preview record.
  async function restoreNativeOwnerPreview(prepared,unsigned,ownerAddress){
    const owner=walletIdentity(ownerAddress);if(!owner||prepared?.network!=='preprod'||!format(hash32,prepared.txHash))return false;
    const built=await new TxBuilder({network:'preprod',evaluator:null}).restore(prepared.previewRecord);
    if(built.tx!==unsigned||built.txHash!==prepared.txHash||built.validity?.invalidHereafter!==prepared.expiresAtSlot||built.signers.byronAddresses.length||built.signers.nativeScripts.length||built.signers.keyHashes.length!==1||built.signers.keyHashes[0]!==owner.payment)return false;
    const tx=cst.Transaction.fromCbor(unsigned),body=tx.body();
    if(!tx.isValid()||String(tx.getId())!==prepared.txHash||body.ttl()!==prepared.expiresAtSlot||(body.networkId()!=null&&body.networkId()!==0))return false;
    const scope={normalRefs:body.inputs().values().map(refId).sort(),collateralRefs:(body.collateral()?.values()??[]).map(refId).sort(),
      validFromSlot:body.validityStartInterval()??null,expiresAtSlot:body.ttl()};
    return validNativeInputScope(scope)?scope:null;
  }
  async function verifyNativeOwnerPreview(prepared,unsigned,ownerAddress){
    const scope=await restoreNativeOwnerPreview(prepared,unsigned,ownerAddress);if(!scope)return null;
    const refs=[...scope.normalRefs,...scope.collateralRefs];
    const observed=await request('utxo_info',{_utxo_refs:refs,_extended:false});
    return observed.length===refs.length&&new Set(observed.map(r=>r.tx_hash+'#'+r.tx_index)).size===refs.length&&observed.every(r=>r.is_spent===false&&refs.includes(r.tx_hash+'#'+r.tx_index))?scope:null;
  }
  return {terms,clock,wallSlot,observe,locateCurrent,display,quote,verifyAbsent,verifyUnspent,authentic,authenticMandate,authenticPaid,restoreNativeOwnerPreview,verifyNativeOwnerPreview,assemble:assembleWalletWitness};
}
