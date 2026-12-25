// Invoked by the real offline Plutus transaction fixture after the web bundle is built.
import assert from 'node:assert/strict';
import {cst} from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {assertAssembledPreview,assertAutopayQuoteRisk,assertPinnedAutopayTerms,assertAutopayWalletIntent} from '../public/autopay-assemble-guard.mjs';

export function checkAssembledPreview(draft,opened){
 assert.equal(assertAssembledPreview(draft.unsignedCbor,opened.signedCbor,opened.txHash),opened.signedCbor);
 assert.throws(()=>assertAssembledPreview(draft.unsignedCbor,opened.signedCbor,'00'.repeat(32)),/differs/);
 assert.throws(()=>assertAssembledPreview(draft.unsignedCbor,draft.unsignedCbor,draft.txHash),/Missing/);
 const parts=cst.readTransactionItems(opened.signedCbor).top.items;
 const altered=(index,value)=>Buffer.concat([Buffer.from([0x84]),...parts.map((part,i)=>Buffer.from(i===index?value:part))]).toString('hex');
 assert.throws(()=>assertAssembledPreview(draft.unsignedCbor,altered(2,[0xf4]),opened.txHash),/differs/);
 const onlyKeys='a100'+cst.Transaction.fromCbor(opened.signedCbor).witnessSet().vkeys().toCbor();
 assert.throws(()=>assertAssembledPreview(draft.unsignedCbor,altered(1,Buffer.from(onlyKeys,'hex')),opened.txHash),/script witnesses differ/);
}

export function checkQuoteRisk(quote,member,other){
 const payer=member.utxos[0].output.address;
 assert.equal(assertAutopayQuoteRisk(quote,payer,member.snapshot.utxos),true);
 assert.throws(()=>assertAutopayQuoteRisk({...quote,feeLovelace:'1'},payer,member.snapshot.utxos),/budget mismatch/);
 assert.throws(()=>assertAutopayQuoteRisk({...quote,collateralAtRiskLovelace:'2000001'},payer,member.snapshot.utxos),/budget mismatch/);
 assert.throws(()=>assertAutopayQuoteRisk({...quote,collateralReturnAddress:other.utxos[0].output.address},payer,member.snapshot.utxos),/return mismatch/);
 assert.throws(()=>assertAutopayQuoteRisk(quote,payer,other.snapshot.utxos),/owned pure/);
}

export function checkWalletIntent(quote,terms,intent,member){
 const payer=member.utxos[0].output.address,action={...intent,action:'autopay-open'};
 assert.equal(assertPinnedAutopayTerms(terms),true);
 assert.throws(()=>assertPinnedAutopayTerms({...terms,policy:'00'.repeat(28)}),/Unknown autopay/);
 assert.equal(assertAutopayWalletIntent(quote,terms,action,member.snapshot,payer),true);
 assert.throws(()=>assertAutopayWalletIntent(quote,terms,{...action,lovelace:'3600000'},member.snapshot,payer),/does not match user intent/);
 assert.throws(()=>assertAutopayWalletIntent(quote,terms,{...action,shop:'dd'.repeat(16)},member.snapshot,payer),/does not match user intent/);
}
export function checkRefundIntent(quote,terms,member){
 assert.equal(assertAutopayWalletIntent(quote,terms,{action:'autopay-cancel',vaultId:quote.vaultId},member.snapshot,member.utxos[0].output.address),true);
}
