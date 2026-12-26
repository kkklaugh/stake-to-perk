import assert from 'node:assert/strict';
import {createWalletPreparationLedger} from '../core/scripts/wallet-preparation-ledger.mjs';
const owner='addr_test1fixture',txHash='1'.repeat(64),old='2'.repeat(64),now=1700000000;
let tip={block_no:1000,abs_slot:1000,epoch_no:3,block_time:now},spent=false,missing=false,invalid=false,outage=false,alternate=false,assets=false,queryHistory=[],spenderProof=false,skew=false,lookupCount=0,scanMode='normal',scriptShape=false,missingShape=false,mutation=null;
const source={tx_hash:old,block_height:990,absolute_slot:900,outputs:[{tx_index:0,payment_addr:{bech32:owner},value:'50000000',asset_list:[]}]};
const spender={tx_hash:'3'.repeat(64),block_height:995,absolute_slot:980,inputs:[{tx_hash:old,tx_index:0,payment_addr:{bech32:owner}}],outputs:[]};
const created={tx_hash:txHash,block_height:994,absolute_slot:950,inputs:[{tx_hash:old,tx_index:0}],outputs:[{tx_index:0,payment_addr:{bech32:owner},value:'5000000',asset_list:[]},{tx_index:1,payment_addr:{bech32:owner},value:'44829791',asset_list:[]}]};
const fetcher=async(url,opt)=>{
 assert(url.startsWith('https://preprod.koios.rest/api/v1/'));assert.equal(opt.redirect,'error');queryHistory.push(url);
 if(outage)return Response.json([],{status:503});
 if(url.endsWith('/tip'))return Response.json([tip]);
 if(url.includes('/epoch_params'))return Response.json([{epoch_no:3,min_fee_a:44,min_fee_b:155381,coins_per_utxo_size:4310,max_tx_size:16384}]);
 const body=JSON.parse(opt.body);
 if(url.includes('/address_txs?')){assert.equal(body._addresses[0],owner);assert.equal(body._after_block_height,source.block_height);const row={tx_hash:spender.tx_hash,epoch_no:3,block_height:spender.block_height,block_time:now-10};if(scanMode==='duplicate')return Response.json([row,row]);if(scanMode==='unordered')return Response.json([{...row,tx_hash:'f'.repeat(64)},row]);if(scanMode==='malformed')return Response.json([{...row,block_time:null}]);if(scanMode==='oversized')return Response.json(Array.from({length:101},(_,i)=>({...row,tx_hash:i.toString(16).padStart(64,'0')})));return Response.json(spenderProof?[row]:[]);}
 if(url.endsWith('/tx_info')){assert(body._metadata&&body._withdrawals&&body._certs&&body._governance);if(body._tx_hashes.includes(txHash))lookupCount++;return Response.json([source,...(missing&&!(skew&&lookupCount>1)?[]:[created]),...(spenderProof?[spender]:[])].filter(x=>body._tx_hashes.includes(x.tx_hash)).map(x=>({...x,...(invalid?{plutus_contracts:[{valid_contract:false}],collateral_inputs:[{}],collateral_output:{payment_addr:{bech32:owner},value:'4000000',asset_list:[]},native_scripts:[]}:scriptShape&&x.tx_hash===old?{plutus_contracts:[{valid_contract:true}],collateral_inputs:[{}],collateral_output:{payment_addr:{bech32:owner},value:'4000000',asset_list:[]},native_scripts:[]}:missingShape?{}:{plutus_contracts:[],collateral_inputs:[],collateral_output:null,native_scripts:[]}),reference_inputs:[],assets_minted:[],certificates:[],withdrawals:[],proposal_procedures:[],voting_procedures:[],treasury_donation:'0',deposit:'0',metadata:null,...(mutation?.(x)??{}),outputs:x.outputs.map(o=>({...o,...(alternate?{payment_addr:{bech32:'addr_test1other'}}:{}),...(assets?{asset_list:[{qty:1}]}:{})}))})));}
 if(url.endsWith('/utxo_info'))return Response.json(body._utxo_refs.map(r=>({tx_hash:r.split('#')[0],tx_index:Number(r.split('#')[1]),is_spent:spent})));
 throw Error('unexpected');
};
const l=createWalletPreparationLedger(fetcher,()=>now*1000),receipt={txHash,expiresAtSlot:960,changeLovelace:'44829791',inputs:[{txHash:old,outputIndex:0}]};
const h=await l.tip();assert.equal((await l.protocol(h)).minFeeA,44);
assert.equal((await l.proof(receipt.inputs,owner,h))[0].lovelace,'50000000');
assert.equal((await l.confirm(receipt,owner)).state,'confirmed');
spent=true;assert.equal((await l.confirm(receipt,owner)).state,'confirmed');spent=false;
for(const set of [()=>{invalid=true;},()=>{alternate=true;},()=>{assets=true;},()=>{outage=true;}]){set();await assert.rejects(()=>l.confirm(receipt,owner));spent=invalid=alternate=assets=outage=false;}
tip.block_no=999;assert.equal((await l.confirm(receipt,owner)).state,'pending');tip.block_no=1000;
missing=true;assert.equal((await l.confirm(receipt,owner)).state,'pending');tip.abs_slot=1081;
assert.equal((await l.confirm(receipt,owner)).state,'expired-unconfirmed');
spent=true;await assert.rejects(()=>l.confirm(receipt,owner));spenderProof=true;tip.block_no=1002;assert.equal((await l.confirm(receipt,owner)).state,'expired-unconfirmed');spenderProof=false;spent=false;
tip.block_time=now-121;await assert.rejects(()=>l.tip());
console.log('Independent Preprod mocked proof: exact unspent owned outputs, six-block depth, wrong address/assets, failed contract, provider outage, expiry+safety margin, original-input checks and stale tip rejection passed.');

missing=true;spent=false;skew=true;lookupCount=0;tip.block_time=now;tip.abs_slot=1081;assert.equal((await l.confirm(receipt,owner)).state,'pending');console.log('Transient prepared hash reappears immediately before terminal: remains pending.');

skew=false;spent=true;spenderProof=true;for(const mode of ['duplicate','unordered','malformed','oversized']){scanMode=mode;await assert.rejects(()=>l.confirm(receipt,owner));}scanMode='normal';assert.equal((await l.confirm(receipt,owner)).state,'expired-unconfirmed');console.log('Malformed, unordered, duplicate and oversized spender index pages fail closed.');

missing=false;spent=false;scriptShape=true;assert.equal((await l.proof(receipt.inputs,owner,await l.tip()))[0].lovelace,'50000000');scriptShape=false;missingShape=true;await assert.rejects(()=>l.confirm(receipt,owner));missingShape=false;
console.log('Actual Koios missing top-level validity with explicit key-only shape accepted; valid normal Plutus source supported; missing required shape fails closed.');

for(const shape of [{reference_inputs:[{}]},{metadata:{}},{treasury_donation:'1'},{deposit:'1'},{deposit:0},{assets_minted:[{}]},{certificates:[{}]},{withdrawals:[{}]},{proposal_procedures:[{}]},{voting_procedures:[{}]},{collateral_inputs:[{}]},{collateral_output:{}},{plutus_contracts:[{valid_contract:true}]},{native_scripts:[{}]}]){mutation=x=>x.tx_hash===txHash?shape:{};await assert.rejects(()=>l.confirm(receipt,owner));}
for(const scripts of [[{valid_contract:false}],[{valid_contract:true},{valid_contract:false}],[{valid_contract:'true'}],[{}]]){mutation=x=>x.tx_hash===old?{plutus_contracts:scripts,collateral_inputs:[{}],collateral_output:{payment_addr:{bech32:owner},value:'4000000',asset_list:[]},native_scripts:[]}:{};await assert.rejects(()=>l.proof(receipt.inputs,owner,tip.block_no?{height:tip.block_no,slot:tip.abs_slot,epoch:tip.epoch_no}:h));}
mutation=null;console.log('Strict prepared transaction shape and false/mixed/malformed nested Plutus validity rejection PASS.');

for(const value of [null,false,'true',1,{},[]]){mutation=x=>x.tx_hash===txHash?{valid_contract:value}:{};await assert.rejects(()=>l.confirm(receipt,owner));}
for(const value of [false,1,'fake',[],{}]){mutation=x=>x.tx_hash===old?{plutus_contracts:[{valid_contract:true}],collateral_inputs:[{}],collateral_output:value,native_scripts:[]}:{};await assert.rejects(async()=>l.proof(receipt.inputs,owner,await l.tip()));}
mutation=null;console.log('Reject malformed explicit top-level validity and primitive/invalid collateral return object.');

mutation=x=>x.tx_hash===old?{plutus_contracts:[{valid_contract:true}],collateral_inputs:[{}],collateral_output:{payment_addr:{bech32:owner},value:'4000000',asset_list:'[]'},native_scripts:[]}:{};assert.equal((await l.proof(receipt.inputs,owner,await l.tip()))[0].lovelace,'50000000');
for(const value of ['not-json','{}','null','[{}]','[1]','['+' '.repeat(33000)+']']){mutation=x=>x.tx_hash===old?{plutus_contracts:[{valid_contract:true}],collateral_inputs:[{}],collateral_output:{payment_addr:{bech32:owner},value:'4000000',asset_list:value},native_scripts:[]}:{};await assert.rejects(async()=>l.proof(receipt.inputs,owner,await l.tip()));}
mutation=null;console.log('Actual string-encoded collateral asset list accepted only as bounded valid array; malformed/oversized rejected.');
