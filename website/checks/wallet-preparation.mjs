// Offline synthetic ledger, actual Mesh builder and CIP30 CBOR, no network.
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {blake2b} from '@noble/hashes/blake2b';
import {cst,DEFAULT_PROTOCOL_PARAMETERS} from '@meshsdk/core';
import {buildWalletPreparation} from './scripts/wallet-preparation-builder.mjs';
import {preparationPlan} from './scripts/wallet-preparation-plan.mjs';
import {verifyPreparationQuote,verifyPreparationAssembled} from './scripts/wallet-preparation-guard.mjs';
import {assertAssembledPreview} from './scripts/autopay-assemble-guard.mjs';
import {assembleWalletWitness} from './worker-beta/unsigned-preprod.ts';
const {privateKey,publicKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
const payment=Buffer.from(blake2b(raw,{dkLen:28})).toString('hex'),stake='11'.repeat(28),address=cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:stake},0);
const txHash='12'.repeat(32),outputIndex=0,lovelace='50000000';
const chainRef={input:{txHash,outputIndex},output:{address,amount:[{unit:'lovelace',quantity:lovelace}]}};
const wallet={networkId:0,changeAddress:'00'+payment+stake,utxos:[cst.TransactionUnspentOutput.fromCore([{txId:txHash,index:outputIndex},{address,value:{coins:BigInt(lovelace)}}]).toCbor()]};
const head={height:1000,slot:142499187,epoch:333};
const params={...DEFAULT_PROTOCOL_PARAMETERS,epoch:head.epoch};
const reads={tip:async()=>head,protocol:async()=>params,utxos:async()=>new Map([[address,[chainRef]]])};
const verified=[{txHash,outputIndex,lovelace,address,confirmed:true,unspent:true}];
const requiredOrdinary=20000000n;
const plan=preparationPlan([{txHash,outputIndex,coin:50000000n}],requiredOrdinary,5000000n);
assert.equal(plan.state,'prepare');
assert.equal(preparationPlan([{txHash,outputIndex,coin:50000000n},{txHash,outputIndex:1,coin:5000000n}],requiredOrdinary,5000000n).state,'ready');
assert.equal(preparationPlan([{txHash,outputIndex,coin:25000000n}],requiredOrdinary,5000000n).state,'insufficient');
const packet=await buildWalletPreparation({reads,wallet,requiredOrdinary,independentProof:async()=>verified});
const quote=packet.summary,guardArgs={quote,wallet,payerAddress:address,requiredOrdinary,verified,head,protocol:params};
console.log('quote',quote.feeLovelace,quote.changeLovelace);
assert(verifyPreparationQuote(guardArgs));
const witness='a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(quote.txHash,'hex'),privateKey).toString('hex');
const signed=await assembleWalletWitness({network:'preprod',txHash:quote.txHash,expiresAtSlot:quote.expiresAtSlot,previewRecord:packet.previewRecord},witness);
assert(await verifyPreparationAssembled({quote,signedCbor:signed.signedCbor,protocol:params,assertAssembled:assertAssembledPreview,owner:wallet.changeAddress}));
await assert.rejects(()=>verifyPreparationAssembled({quote,signedCbor:signed.signedCbor,protocol:params,assertAssembled:assertAssembledPreview,owner:'00'+'22'.repeat(56)}));
for(const change of [
 {quote:{...quote,changeLovelace:'1'}},
 {quote:{...quote,feeLovelace:'1000001'}},
 {quote:{...quote,collateralLovelace:'4000000'}},
 {head:{...head,slot:quote.expiresAtSlot}},
 {verified:[{...verified[0],unspent:false}]},
 {verified:[{...verified[0],confirmed:false}]},
 {verified:[{...verified[0],lovelace:'50000001'}]},
 {wallet:{...wallet,networkId:1}},
 {requiredOrdinary:100000000n}
])assert.throws(()=>verifyPreparationQuote({...guardArgs,...change}));
console.log('Wallet preparation real unsigned + synthetic witness/assembly; malicious metadata, proof, fee, amount, time rejected; no submission.');
// Alter actual transaction body and refresh displayed hash: a mere hash/fee
// comparison would pass these if the independent intent/body guard did not.
function changed(mutator){
 const tx=cst.Transaction.fromCbor(quote.unsignedCbor),body=tx.body();mutator(body);tx.setBody(body);
 return {...quote,unsignedCbor:tx.toCbor(),txHash:String(tx.getId())};
}
const foreign=cst.serializeAddress({pubKeyHash:'22'.repeat(28),stakeCredentialHash:stake},0);
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setOutputs([cst.TransactionOutput.fromCore({address:foreign,value:{coins:5000000n}}),b.outputs()[1]]))}));
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setAuxiliaryDataHash('23'.repeat(32)))}));
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setFee(1000001n))}));
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setTtl(quote.expiresAtSlot+1))}));
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setNetworkId(1))}));
assert.throws(()=>verifyPreparationQuote({...guardArgs,quote:changed(b=>b.setCollateral(b.inputs()))}));
await assert.rejects(()=>verifyPreparationAssembled({quote,signedCbor:changed(b=>b.setFee(300000n)).unsignedCbor,protocol:params,assertAssembled:assertAssembledPreview,owner:wallet.changeAddress}));
await assert.rejects(()=>assembleWalletWitness({network:'preprod',txHash:quote.txHash,expiresAtSlot:quote.expiresAtSlot,previewRecord:packet.previewRecord},witness.slice(0,-2)+'ff'));
console.log('Actual alternate recipient, metadata, fee, TTL, wrong-network, collateral, changed assembly and corrupt signature rejected.');
