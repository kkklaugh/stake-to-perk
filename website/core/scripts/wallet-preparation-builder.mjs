// Isolated source candidate; no HTTP route or feature activation in this file.
import {TxBuilder,cst,spend,output,validity,guard} from '@meshsdk/core';
import {preparationPlan,collateralCoin,splitFeeCap,refKey} from './wallet-preparation-plan.mjs';
import {decodeWallet,verifiedJoinInputs,chainCoin} from '../worker-beta/unsigned-preprod.ts';
export async function buildWalletPreparation({reads,wallet,requiredOrdinary,independentProof}){
 const payer=await decodeWallet(wallet,true),head=await reads.tip();
 const params=await reads.protocol(head.epoch);
 // Exact original ordinary address only. Other same-stake addresses may be
 // membership outputs; never sweep those into a wallet-preparation transfer.
 const live=(await verifiedJoinInputs(reads,payer,'')).filter(u=>u.output.address===payer.address);
 const refs=live.map(u=>({txHash:u.input.txHash,outputIndex:u.input.outputIndex,coin:chainCoin(u)}));
 const selected=preparationPlan(refs,requiredOrdinary,collateralCoin);
 if(selected.state!=='prepare')throw Error('wallet-preparation-'+selected.state);
 const proof=await independentProof(selected.inputs,payer.address,head);
 if(!Array.isArray(proof)||proof.length!==selected.inputs.length||selected.inputs.some(s=>!proof.some(p=>refKey(p)===refKey(s)&&p.address===payer.address&&p.confirmed===true&&p.unspent===true&&p.lovelace===String(s.coin))))throw Error('wallet-preparation-input');
 const chosen=selected.inputs.map(r=>live.find(u=>u.input.txHash===r.txHash&&u.input.outputIndex===r.outputIndex));
 const fresh=await reads.tip();if(fresh.epoch!==head.epoch||fresh.slot<head.slot)throw Error('wallet-preparation-stale');
 const builder=new TxBuilder({network:'preprod',params,evaluator:null});
 const lower=fresh.slot,upper=lower+120;
 const built=await builder.build([validity({invalidBefore:lower,invalidHereafter:upper}),...chosen.map(utxo=>spend.pubKey({utxo})),guard.pubKey({keyHash:payer.paymentHash}),output({address:payer.address,value:{lovelace:collateralCoin}})],{payer:{changeAddress:payer.address,utxos:chosen},topUpCollateral:false});
 const tx=cst.Transaction.fromCbor(built.tx),b=tx.body(),change=b.outputs()[1]?.amount().coin(),fee=b.fee();
 if(b.outputs().length!==2||b.outputs()[0].amount().coin()!==collateralCoin||change<selected.minimumOrdinary||fee<=0n||fee>splitFeeCap||selected.total!==collateralCoin+change+fee)throw Error('wallet-preparation-output');
 return {summary:{network:'preprod',action:'prepare-wallet',txHash:built.txHash,unsignedCbor:built.tx,validFromSlot:lower,expiresAtSlot:upper,collateralLovelace:String(collateralCoin),inputLovelace:String(selected.total),changeLovelace:String(change),feeLovelace:String(fee),inputs:selected.inputs.map(({txHash,outputIndex})=>({txHash,outputIndex}))},previewRecord:built.toJSON()};
}
