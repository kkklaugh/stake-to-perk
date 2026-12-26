import {Serialization} from '@cardano-sdk/core';
import {assertAutopayQuoteRisk} from './autopay-assemble-guard.mjs';
import {payWalletPreviewOrigin,payWalletPublicOrigin,payWalletTermFields,reviewedPreviewPayWalletPin,reviewedPublicPayWalletPin,validReviewedPublicPayWalletPin} from './pay-wallet-v3-pins.mjs';
function pinForActualOrigin(origin=globalThis.location?.origin??payWalletPreviewOrigin){
 const chosen=origin===payWalletPreviewOrigin?reviewedPreviewPayWalletPin:origin===payWalletPublicOrigin&&validReviewedPublicPayWalletPin(reviewedPublicPayWalletPin)?reviewedPublicPayWalletPin:null;
 if(!chosen)throw Error('Unreviewed smart wallet origin/policy');
 return {...payWalletTermFields,policy:chosen.policy,scriptAddress:chosen.scriptAddress,keeperPayment:chosen.keeperPayment};
}
const fail=()=>{throw Error('Smart wallet authorization differs from reviewed intent');};
const require=x=>{if(!x)fail();};
const hex=(v,n)=>typeof v==='string'&&new RegExp('^[0-9a-f]{'+n+'}$').test(v);
const integer=v=>{require(typeof v==='string'&&/^\d+$/.test(v));return BigInt(v);};
const fields=(d,count,alt=0n)=>{const c=d?.asConstrPlutusData();require(c?.getAlternative()===alt&&c.getData().getLength()===count);return c.getData();};
const bytes=(d,n)=>{const x=Array.from(d?.asBoundedBytes()??[],b=>b.toString(16).padStart(2,'0')).join('');require(hex(x,n));return x;};
const num=d=>{const x=d?.asInteger();require(typeof x==='bigint'&&x>=0n&&x<=9007199254740991n);return x.toString();};
const addr=d=>{const f=fields(d,2);return '00'+bytes(fields(f.get(0),1).get(0),56)+bytes(fields(fields(fields(f.get(1),1).get(0),1).get(0),1).get(0),56);};
const paid=d=>{const c=d?.asConstrPlutusData();if(c?.getAlternative()===1n){fields(d,0,1n);return null;}const f=fields(fields(d,1).get(0),7);return {tier:num(f.get(0)),recipient:addr(f.get(1)),amount:num(f.get(2)),nonce:num(f.get(3)),until:num(f.get(4)),revision:bytes(f.get(5),64),tag:bytes(f.get(6),64)};};
function mandate(d){const f=fields(d,10),bool=f.get(5).asConstrPlutusData()?.getAlternative();require(bool===0n||bool===1n);fields(f.get(5),0,bool);return {shop:bytes(f.get(0),32),tier:num(f.get(1)),recipient:addr(f.get(2)),amount:num(f.get(3)),nonce:num(f.get(4)),enabled:bool===1n,nextDue:num(f.get(6)),paid:paid(f.get(7)),revision:bytes(f.get(8),64),tag:bytes(f.get(9),64)};}
function state(d){const f=fields(d,6),list=f.get(4).asList();require(list&&list.getLength()<=6);const mandates=[];for(let i=0;i<list.getLength();i++)mandates.push(mandate(list.get(i)));require(new Set(mandates.map(m=>m.shop)).size===mandates.length&&new Set(mandates.map(m=>m.nonce)).size===mandates.length);return {owner:bytes(f.get(0),56),refund:addr(f.get(1)),walletId:bytes(f.get(2),64),nextNonce:num(f.get(3)),mandates,tag:bytes(f.get(5),64)};}
const eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const ref=i=>i.transactionId()+'#'+i.index().toString();
const plain=o=>!o.amount().multiasset()?.size&&!o.datum()&&!o.scriptRef();
export function assertPinnedPayWalletV3Terms(terms,origin){const pin=pinForActualOrigin(origin);for(const [k,v] of Object.entries(pin))require(terms?.[k]===v);return true;}
// priorLedger must come from independent current Preprod index proof, not quote.
// datumCbor is exact inline datum bytes from ledger; refuse unknown/missing proof.
export function assertPayWalletV3Quote({quote,terms,intent,wallet,payerAddress,priorLedger},origin){
 const pin=pinForActualOrigin(origin);assertPinnedPayWalletV3Terms(terms,origin);assertAutopayQuoteRisk(quote,payerAddress,wallet.utxos);
 require(quote.scheme===pin.scheme&&quote.policy===pin.policy&&quote.network==='preprod'&&quote.action===intent.action&&hex(quote.walletId,64)&&/^00[0-9a-f]{112}$/.test(wallet.changeAddress)&&wallet.networkId===0);
 const tx=Serialization.Transaction.fromCbor(quote.unsignedCbor),body=tx.body(),unit=pin.policy+quote.walletId,action=intent.action,opening=action==='open',closing=action==='close',fee=body.fee();
 require(tx.isValid()&&!tx.auxiliaryData()&&!body.auxiliaryDataHash()&&tx.getId()===quote.txHash&&body.ttl()===quote.expiresAtSlot&&body.validityStartInterval()===quote.validFromSlot&&body.ttl()-body.validityStartInterval()===90&&
   !body.withdrawals()?.size&&!body.certs()?.size()&&!body.referenceInputs()?.size()&&!body.update()&&!body.votingProcedures()&&!body.proposalProcedures()?.size()&&!body.donation());
 require(body.requiredSigners()?.values().length===1&&body.requiredSigners().values()[0].toCore()===wallet.changeAddress.slice(2,58));
 const witnesses=tx.witnessSet(),scripts=witnesses.plutusV3Scripts()?.values(),redeemers=witnesses.redeemers()?.values();
 require(scripts?.length===1&&scripts[0].hash()===pin.policy&&Array.isArray(redeemers)&&!witnesses.nativeScripts()?.size()&&!witnesses.plutusV1Scripts()?.size()&&!witnesses.plutusV2Scripts()?.size()&&!witnesses.plutusData()?.size()&&!witnesses.bootstraps()?.size());
 const owned=new Map(wallet.utxos.map(raw=>{const u=Serialization.TransactionUnspentOutput.fromCbor(raw);return [ref(u.input()),u.output()];}));
 let before=0n,prev=null;const foreign=body.inputs().values().filter(i=>!owned.has(ref(i)));
 if(opening){require(foreign.length===0&&quote.sourceVaultRef===null&&quote.priorDatumCbor===null);}
 else{
   require(priorLedger?.confirmed===true&&priorLedger.unspent===true&&priorLedger.address===pin.scriptAddress&&priorLedger.assetPolicy===pin.policy&&priorLedger.assetName===quote.walletId&&typeof priorLedger.datumCbor==='string');
   const src=quote.sourceVaultRef;require(src?.txHash===priorLedger.txHash&&src.outputIndex===priorLedger.outputIndex&&foreign.length===1&&ref(foreign[0])===src.txHash+'#'+src.outputIndex&&
     state(Serialization.PlutusData.fromCbor(priorLedger.datumCbor)).owner===wallet.changeAddress.slice(2,58));
   prev=state(Serialization.PlutusData.fromCbor(priorLedger.datumCbor));require(eq(prev,state(Serialization.PlutusData.fromCbor(quote.priorDatumCbor)))&&prev.walletId===quote.walletId&&prev.refund===wallet.changeAddress);
   before=integer(priorLedger.lovelace);
 }
 const ordinary=body.inputs().values().slice().sort((a,b)=>String(a.transactionId()).localeCompare(String(b.transactionId()))||Number(a.index()-b.index()));
 const spendRedeemer=redeemers.find(r=>r.tag()===0),mintRedeemer=redeemers.find(r=>r.tag()===1);
 require(redeemers.length===(closing?2:1));
 if(opening){
   require(!spendRedeemer&&mintRedeemer?.index()===0n);
   const seed=fields(mintRedeemer.data(),1).get(0),r=fields(seed,2),seedRef=bytes(r.get(0),64)+'#'+num(r.get(1));
   require(ordinary.some(i=>ref(i)===seedRef)&&seed.hash()===quote.walletId);
 }else{
   require(spendRedeemer&&spendRedeemer.index()===BigInt(ordinary.findIndex(i=>ref(i)===ref(foreign[0]))));
   if(closing){require(mintRedeemer?.index()===0n);fields(mintRedeemer.data(),0,1n);fields(fields(spendRedeemer.data(),1,6n).get(0),0,1n);}
   else require(!mintRedeemer);
 }
 let total=before;for(const i of body.inputs().values()){const o=owned.get(ref(i));if(o){require(plain(o)&&o.toCore().address===payerAddress);total+=o.amount().coin();}}
 const outputs=body.outputs(),vaults=outputs.filter(o=>o.toCore().address===pin.scriptAddress),mint=body.mint();
 require(total===outputs.reduce((a,o)=>a+o.amount().coin(),0n)+fee&&integer(quote.balanceBeforeLovelace)===before);
 if(closing){
   require(vaults.length===0&&body.inputs().values().length===1&&outputs.length===1&&plain(outputs[0])&&outputs[0].toCore().address===payerAddress&&outputs[0].amount().coin()===before-fee&&mint?.size===1&&mint.get(unit)===-1n&&integer(quote.refundLovelace)===before-fee&&integer(quote.balanceAfterLovelace)===0n);return true;
 }
 require(vaults.length===1&&outputs.every(o=>o===vaults[0]||plain(o)&&o.toCore().address===payerAddress));const v=vaults[0],assets=v.amount().multiasset(),next=state(v.datum()?.asInlineData());
 require(!v.scriptRef()&&assets?.size===1&&assets.get(unit)===1n&&next.owner===wallet.changeAddress.slice(2,58)&&next.refund===wallet.changeAddress&&next.walletId===quote.walletId);
 const after=v.amount().coin();require(after===integer(quote.balanceAfterLovelace)&&after>=2000000n);
 if(opening){require(mint?.size===1&&mint.get(unit)===1n&&after===integer(intent.lovelace)&&next.nextNonce==='0'&&next.mandates.length===0);return true;}
 require(!mint?.size&&prev.owner===next.owner&&prev.refund===next.refund&&prev.walletId===next.walletId&&prev.tag===next.tag);
 let expected=prev;
 if(action==='topup'||action==='withdraw'){
   require(after===before+(action==='topup'?1n:-1n)*integer(intent.lovelace)&&num(fields(spendRedeemer.data(),1,action==='topup'?1n:2n).get(0))===intent.lovelace);
 }
 else{
   require(after===before);
   const old=prev.mandates.find(m=>m.shop===intent.shop),m=next.mandates.find(m=>m.shop===intent.shop);
   if(action==='mandate'){
     require(m&&m.enabled&&m.tier===String(['sPlus','sPro','sUltra'].indexOf(intent.tier))&&m.amount===intent.lovelace&&m.recipient===intent.recipientAddress&&m.nonce===prev.nextNonce&&eq(m.paid,old?.paid??null));
     const r=fields(spendRedeemer.data(),6,3n);
     require(bytes(r.get(0),32)===m.shop&&num(r.get(1))===m.tier&&addr(r.get(2))===m.recipient&&num(r.get(3))===m.amount&&bytes(r.get(4),64)===m.revision&&bytes(r.get(5),64)===m.tag);
     require(m.nextDue===(old?.nextDue??String(1655683200000+body.ttl()*1000)));
     expected={...prev,nextNonce:String(BigInt(prev.nextNonce)+1n),mandates:old?prev.mandates.map(x=>x.shop===intent.shop?m:x):[...prev.mandates,m]};
   }else if(action==='cancel'){const r=fields(spendRedeemer.data(),2,4n);require(bytes(r.get(0),32)===intent.shop&&num(r.get(1))===intent.nonce&&old?.enabled&&old.nonce===intent.nonce);expected={...prev,mandates:prev.mandates.map(x=>x.shop===intent.shop?{...x,enabled:false}:x)};}
   else if(action==='prune'){const r=fields(spendRedeemer.data(),2,5n);require(bytes(r.get(0),32)===intent.shop&&num(r.get(1))===intent.nonce&&old&&!old.enabled&&old.nonce===intent.nonce&&(!old.paid||BigInt(old.paid.until)<=BigInt(1655683200000+body.validityStartInterval()*1000)));expected={...prev,mandates:prev.mandates.filter(x=>x.shop!==intent.shop)};}
   else fail();
 }
 require(eq(next,expected));return true;
}
