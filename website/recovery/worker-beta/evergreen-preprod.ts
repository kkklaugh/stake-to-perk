import {Serialization} from '@cardano-sdk/core';
import {TxBuilder,cst,message,output,spend,validity} from '@meshsdk/core';
import {assertCoinOnly,chainCoin,decimal,decodeWallet,fail,hash28,hash32,integer,
 parsePreprodKey,record,verifiedJoinInputs,type PreprodReads,type Preview} from './unsigned-preprod.js';

/** The evergreen path has no plan dates, validator or platform signing authority. */
export async function buildEvergreenJoin(chain:PreprodReads,wallet:unknown,creator:string,stake:string,
 principal:string,marker:readonly string[],activationLovelace:string="0"):Promise<Preview & {outputIndex:number}>{
 const payer=await decodeWallet(wallet,true);
 if(!hash28(creator)||!hash28(stake)||!decimal(principal)||(BigInt(principal)<2_000_000n||BigInt(principal)>1_000_000_000_000n)||
    payer.paymentHash===creator||payer.stakeHash===stake)fail("same-role","Use a separate Preprod member account.");
 const hybrid=cst.serializeAddress({pubKeyHash:payer.paymentHash,stakeCredentialHash:stake},0);
 if(!decimal(activationLovelace)||BigInt(activationLovelace)>BigInt(principal))fail("activation-unavailable","Invalid activation fee.");
 const recipient=cst.serializeAddress({pubKeyHash:creator,stakeCredentialHash:stake},0);
 const activation=BigInt(activationLovelace);
 const tip=await chain.tip();
 const [params,verified]=await Promise.all([chain.protocol(tip.epoch),verifiedJoinInputs(chain,payer,hybrid)]);
 const inputs=verified.filter(u=>parsePreprodKey(u.output.address).paymentHash===payer.paymentHash);
 if(!inputs.length)fail("no-funds","Use a confirmed plain tADA output held by this payment key.");
 const builder=new TxBuilder({network:"preprod",params,evaluator:null});
 const expires=tip.slot+120;
 const built=await builder.build([validity({invalidHereafter:expires}),message({text:marker}),
  output({address:hybrid,value:{lovelace:BigInt(principal)}}),
  ...(activation>0n?[output({address:recipient,value:{lovelace:activation}})]:[])],
  {payer:{changeAddress:payer.address,utxos:inputs}});
 if(built.outputs.filter(o=>o.address===hybrid).length!==1||
    built.outputs.some(o=>o.address!==payer.address&&o.address!==hybrid&&!(activation>0n&&o.address===recipient)))
  fail("join-output","Could not prepare the verified membership output.");
 const actual=Serialization.Transaction.fromCbor(built.tx as Parameters<typeof Serialization.Transaction.fromCbor>[0]).body().outputs();
 const principalOutputs=actual.filter(o=>o.address().toBech32()===hybrid);
 const feeOutputs=actual.filter(o=>o.address().toBech32()===recipient);
 if(principalOutputs.length!==1||principalOutputs[0].amount().coin()!==BigInt(principal)||
    (activation===0n?feeOutputs.length!==0:feeOutputs.length!==1||feeOutputs[0].amount().coin()!==activation))
   fail("join-output","Membership principal or merchant fee does not match the quote.");
 return {...record("join",built,principal,payer.paymentHash,hybrid,expires),
  outputIndex:built.outputs.findIndex(o=>o.address===hybrid)};
}

export async function buildEvergreenExit(chain:PreprodReads,wallet:unknown,stake:string,
 outpoint:{txHash:string;outputIndex:number}):Promise<Preview>{
 const payer=await decodeWallet(wallet,false);
 if(!hash28(stake)||!hash32(outpoint.txHash)||!integer(outpoint.outputIndex,0,65_535))
  fail("exit-output","A confirmed evergreen outpoint is required.");
 const hybrid=cst.serializeAddress({pubKeyHash:payer.paymentHash,stakeCredentialHash:stake},0);
 if(hybrid===payer.address)fail("exit-change","Select an ordinary change address.");
 const tip=await chain.tip();
 const [params,live]=await Promise.all([chain.protocol(tip.epoch),chain.utxos([hybrid])]);
 const input=live.get(hybrid)?.find(u=>u.input.txHash===outpoint.txHash&&u.input.outputIndex===outpoint.outputIndex);
 if(!input)fail("no-stake","This member output has already been spent.");
 assertCoinOnly(input);
 if(input.output.amount.length!==1)fail("exit-output","Expected a pure test ADA position.");
 const principal=chainCoin(input);
 const expires=tip.slot+120;
 const builder=new TxBuilder({network:"preprod",params,evaluator:null});
 const built=await builder.build([validity({invalidHereafter:expires}),spend.pubKey({utxo:input})],
  {payer:{changeAddress:payer.address,utxos:[]}});
 if(!built.outputs.length||built.fee>=principal||built.outputs.some(o=>o.address!==payer.address))
  fail("exit-change","Could not prepare an independent member withdrawal.");
 return record("exit",built,principal.toString(),payer.paymentHash,hybrid,expires);
}
