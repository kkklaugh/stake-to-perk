// Invoked by the real offline Plutus transaction fixture after the web bundle is built.
import assert from 'node:assert/strict';
import {cst} from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {assertAssembledPreview} from '../public/autopay-assemble-guard.mjs';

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
