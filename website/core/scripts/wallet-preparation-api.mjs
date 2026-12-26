// Disabled candidate: wiring to the actual catalog schema/route requires
// independent review. Server never signs, submits or holds user keys.
import {createHash} from 'node:crypto';
import {walletIdentity} from './evergreen-policy.mjs';
import {refKey} from './wallet-preparation-plan.mjs';
const HOST='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
export const walletPreparationPath=/^\/api\/v3\/wallet-preparation\/(quote|reserve|assemble|status)$/;
const purpose='wallet-preparation-v1',hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),index=x=>Number.isSafeInteger(x)&&x>=0;
const amount=x=>typeof x==='string'&&/^[1-9][0-9]{0,12}$/.test(x);
const sessionDigest=x=>createHash('sha256').update(x).digest('hex');
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
export function validPreparationRows(rows){
 return rows===undefined||Array.isArray(rows)&&rows.length<=120&&new Set(rows.map(r=>r.key)).size===rows.length&&rows.every(r=>['pending','confirmed','expired-unconfirmed'].includes(r.state)&&hash(r.key)&&walletIdentity(r.originalOwner)&&hash(r.txHash)&&index(r.expiresAtSlot)&&amount(r.changeLovelace)&&Array.isArray(r.inputs)&&r.inputs.length>=1&&r.inputs.length<=32&&r.inputs.every(i=>hash(i.txHash)&&index(i.outputIndex))&&new Set(r.inputs.map(refKey)).size===r.inputs.length);
}
export function preparationFailureTicket({action,input,origin,seal,clock}){
 const owner=walletIdentity(input.wallet?.changeAddress),op=action.replace(/-quote$/,'');if(!owner||origin!==HOST||input.wallet?.networkId!==0||typeof input.accessPass!=='string'||!['open','topup','withdraw','mandate','cancel','prune','close'].includes(op))return null;
 if(['open','topup'].includes(op)&&(!amount(input.lovelace)||BigInt(input.lovelace)<(op==='open'?2000000n:1n)))return null;
 const base=['open','topup'].includes(op)?BigInt(input.lovelace)+1000000n:5000000n,requiredOrdinary=String(base>5000000n?base:5000000n);
 const intent={op,walletId:input.walletId??null,lovelace:input.lovelace??null,shop:input.shop??null,tier:input.tier??null,nonce:input.nonce??null};
 return {requiredOrdinary,failureTicket:seal(purpose+'-failure',{origin,expires:clock()+120000,owner:input.wallet.changeAddress,session:sessionDigest(input.accessPass),intent,requiredOrdinary})};
}
export const preparationOwnerKey=(mac,owner)=>mac(purpose+'-owner',owner.payment).toString('hex');
export const preparationBlocks=(state,mac,owner)=>Boolean((state.walletPreparations??[]).find(r=>r.key===preparationOwnerKey(mac,owner)&&r.state==='pending'));
export function createWalletPreparationApi({config,read,write,mac,seal,open,allowsPayPortfolio,clock=Date.now,ledger,build,assemble,verifyAssembly,blocksV3=async()=>false,recheckFailure=async()=>false,reply,reject}){
 const rowFor=(state,key)=>(state.walletPreparations??[]).find(r=>r.key===key);
 const ownerKey=owner=>preparationOwnerKey(mac,owner);
 const asReceipt=(r,address)=>({owner:r.originalOwner,txHash:r.txHash,expiresAtSlot:r.expiresAtSlot,changeLovelace:r.changeLovelace,inputs:r.inputs});
 async function inspect(row,address){return row?(row.state!=='pending'?{state:row.state}:await ledger.confirm(asReceipt(row,address),ledger.address(row.originalOwner))):{state:'not-created'};}
 const usable=()=>config?.uiEnabled===true&&config?.walletPreparationEnabled===true;
 async function handle(action,input,origin){
  try{
   if(origin!==HOST||(!usable()&&action!=='status'))return reject('wallet-preparation-disabled',503);
   const address=input.wallet?.changeAddress,owner=walletIdentity(address);
   if(input.wallet?.networkId!==0||!owner||typeof input.accessPass!=='string')return reject('proof',403);
   const key=ownerKey(owner),record=await read();
   if(!allowsPayPortfolio(input,origin,record.state))return reject('proof',403);
   const existing=rowFor(record.state,key);
   if(action==='status'){
    const observed=await inspect(existing,address);
    if(existing?.state==='pending'&&['confirmed','expired-unconfirmed'].includes(observed.state)){
      for(let i=0;i<5;i++){const latest=await read(true),row=rowFor(latest.state,key);
       if(!row||row.txHash!==existing.txHash||!allowsPayPortfolio(input,origin,latest.state))return reject('wallet-preparation-reservation',409);
       if(row.state===observed.state)return reply({state:row.state,receipt:asReceipt(row,address)});
       if(row.state!=='pending')return reject('wallet-preparation-reservation',409);
       if(await write(latest.version,{...latest.state,walletPreparations:latest.state.walletPreparations.map(r=>r===row?{...r,state:observed.state}:r)}))return reply({state:observed.state,receipt:asReceipt(row,address)});
      }return reject('busy',409);
    }
    return reply({state:observed.state,receipt:existing?asReceipt(existing,address):null});
   }
   if(action==='quote'){
    const failure=open(purpose+'-failure',input.failureTicket,origin);
    if(!failure||failure.owner!==address||failure.session!==sessionDigest(input.accessPass)||!amount(failure.requiredOrdinary)||BigInt(failure.requiredOrdinary)>1000001000000n)return reject('wallet-preparation-proof',403);
    if(await blocksV3(record.state,owner))return reject('pending-confirmation',409);
    const observed=await inspect(existing,address);
    if(existing?.state==='pending')return reject('pending-confirmation',409);
    if(!await recheckFailure(failure,input,origin))return reject('wallet-preparation-not-required',409);
    const packet=await build(input.wallet,BigInt(failure.requiredOrdinary));
    const q=packet.summary;
    const claim={origin,expires:clock()+120000,owner:address,key,session:sessionDigest(input.accessPass),summary:q,intent:failure.intent,requiredOrdinary:failure.requiredOrdinary,previewRecord:packet.previewRecord};
    const ticket=seal(purpose,claim);if(ticket.length>206000)return reject('wallet-preparation-size',409);return reply({...q,ticket});
   }
   const claim=open(purpose,input.ticket,origin);
   if(!claim||claim.owner!==address||claim.key!==key||claim.session!==sessionDigest(input.accessPass)||claim.summary?.action!=='prepare-wallet'||!hash(claim.summary.txHash))return reject('preview-expired',409);
   const q=claim.summary;
   const row={key,originalOwner:claim.owner,state:'pending',txHash:q.txHash,expiresAtSlot:q.expiresAtSlot,changeLovelace:q.changeLovelace,inputs:q.inputs};
   if(!validPreparationRows([row]))return reject('preview-expired',409);
   async function freshProof(){
    const head=await ledger.tip();
    if(head.slot<q.validFromSlot||head.slot+20>=q.expiresAtSlot||clock()>=claim.expires)throw Error('preview-expired');
    return ledger.proof(q.inputs,ledger.address(address),head);
   }
   if(action==='reserve'){
    for(let i=0;i<5;i++){
     const latest=await read(true);if(!allowsPayPortfolio(input,origin,latest.state)||!usable())return reject('proof',403);
     if(await blocksV3(latest.state,owner))return reject('pending-confirmation',409);
     const prior=rowFor(latest.state,key);
     if(prior&&same(prior,row)){await freshProof();return reply({reserved:true,txHash:q.txHash});}
     if(prior?.state==='pending')return reject('pending-confirmation',409);
     if(!await recheckFailure(claim,input,origin))return reject('wallet-preparation-not-required',409);
     await freshProof();
     const rows=(latest.state.walletPreparations??[]).filter(r=>r.key!==key);
     if(rows.length>=120)return reject('wallet-preparation-capacity',409);
     if(await write(latest.version,{...latest.state,walletPreparations:[...rows,row]}))return reply({reserved:true,txHash:q.txHash});
    }
    return reject('busy',409);
   }
   if(action==='assemble'){
    if(!existing||!same(existing,row))return reject('wallet-preparation-reservation',409);
    await freshProof();
    const result=await assemble({network:'preprod',txHash:q.txHash,expiresAtSlot:q.expiresAtSlot,previewRecord:claim.previewRecord},input.witness);
    await verifyAssembly(q,result.signedCbor,address);
    const after=await read(true);
    if(!allowsPayPortfolio(input,origin,after.state)||!same(rowFor(after.state,key),row)||!usable())return reject('wallet-preparation-reservation',409);
    await freshProof();
    return reply({txHash:q.txHash,signedCbor:result.signedCbor});
   }
   return reject('method',405);
  }catch{return reject('wallet-preparation-unavailable',503);}
 }
 return handle;
}
