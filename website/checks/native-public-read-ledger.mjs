import assert from 'node:assert/strict';
import {createNativeReadLedger} from '../core/scripts/native-read-ledger.mjs';
const h='11'.repeat(32),owner='addr_test1fixture',now=1800000000000,source={txHash:h,outputIndex:0,lovelace:'5000000'};
const tx={tx_hash:h,block_height:100,absolute_slot:500,plutus_contracts:[],collateral_inputs:[],collateral_output:null,native_scripts:[],outputs:[{tx_index:0,payment_addr:{bech32:owner},value:'5000000',asset_list:[],inline_datum:null,reference_script:null}]};
let mode='ok';const calls=[];
const ledger=createNativeReadLedger(async(url,opt)=>{calls.push(url);assert.equal(opt.credentials,'omit');assert.equal(opt.redirect,'error');
 if(url.endsWith('/tip'))return Response.json([{block_no:106,abs_slot:506,epoch_no:3,block_time:now/1000}]);
 if(url.endsWith('/tx_info'))return Response.json([mode==='wrong-owner'?{...tx,outputs:[{...tx.outputs[0],payment_addr:{bech32:'addr_test1wrong'}}]}:mode==='invalid'?{...tx,valid_contract:false}:tx]);
 if(url.endsWith('/utxo_info'))return Response.json([{tx_hash:h,tx_index:0,is_spent:mode==='spent'}]);
 throw Error('unreviewed route');
},()=>now);
const head=await ledger.tip(),result=await ledger.proof([source],owner,head);assert.equal(result[0].lovelace,'5000000');assert(result[0].unspent);
for(const bad of ['wrong-owner','invalid','spent']){mode=bad;await assert.rejects(ledger.proof([source],owner,head));}
assert(calls.every(u=>/^https:\/\/preprod\.koios\.rest\/api\/v1\/(tip|tx_info|utxo_info)$/.test(u)));
console.log('PASS public native read-only confirmed owner/ADA output proof, wrong owner/invalid/spent denial; no tx route/provider writes (synthetic).');
