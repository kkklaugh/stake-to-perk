import {Serialization} from '@cardano-sdk/core';
import {TxBuilder,cst,message,output,validity} from '@meshsdk/core';
import {decimal,decodeWallet,fail,hash28,parsePreprodKey,verifiedJoinInputs,type PreprodReads} from './unsigned-preprod.js';

export async function buildPay(chain:PreprodReads,wallet:unknown,merchantPayment:string,merchantStake:string,lovelace:string,invoice:readonly string[]) {
  const payer=await decodeWallet(wallet,true);
  if (!hash28(merchantPayment)||!hash28(merchantStake)||payer.paymentHash===merchantPayment||payer.stakeHash===merchantStake)
    fail("same-role","Use another Preprod account to pay this merchant.");
  if (!decimal(lovelace)||BigInt(lovelace)<2_000_000n||BigInt(lovelace)>1_000_000_000_000n)
    fail("pay-amount","Invalid Preprod payment amount.");
  const recipient=cst.serializeAddress({pubKeyHash:merchantPayment,stakeCredentialHash:merchantStake},0);
  const head=await chain.tip();
  const [params,verified]=await Promise.all([chain.protocol(head.epoch),verifiedJoinInputs(chain,payer,recipient)]);
  const inputs=verified.filter(input=>parsePreprodKey(input.output.address).paymentHash===payer.paymentHash);
  if (!inputs.length) fail("no-funds","A confirmed plain tADA output owned by this payment key is required.");
  const expiresAtSlot=head.slot+120;
  const built=await new TxBuilder({network:"preprod",params,evaluator:null})
    .build([validity({invalidHereafter:expiresAtSlot}),message({text:invoice}),output({address:recipient,value:{lovelace:BigInt(lovelace)}})],
      {payer:{changeAddress:payer.address,utxos:inputs}});
  const outputs=Serialization.Transaction.fromCbor(built.tx as Parameters<typeof Serialization.Transaction.fromCbor>[0]).body().outputs();
  const payments=outputs.filter(o=>o.address().toBech32()===recipient);
  if(payments.length!==1||payments[0].amount().coin()!==BigInt(lovelace)||
     outputs.some(o=>![recipient,payer.address].includes(o.address().toBech32())))
    fail("pay-amount","The encoded transaction cannot pay the exact price to the verified merchant.");
  return {network:"preprod",action:"pay",unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:built.fee.toString(),
    lovelace,recipientAddress:recipient,expiresAtSlot,previewRecord:built.toJSON()};
}
