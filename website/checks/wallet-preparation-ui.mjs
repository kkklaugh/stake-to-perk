import assert from 'node:assert/strict';
import {walletPreparationView} from '../extras/v2.prepare-wallet-panel.mjs';
import {bindWalletPreparation} from '../extras/v2.prepare-wallet-actions.mjs';
const host='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app',owner='00'+'11'.repeat(56);
const quote={network:'preprod',action:'prepare-wallet',txHash:'a'.repeat(64),expiresAtSlot:1120,ticket:'fixture',collateralLovelace:'5000000',changeLovelace:'44829791',feeLovelace:'170209',inputs:[{txHash:'b'.repeat(64),outputIndex:0}],unsignedCbor:'00'};
const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
let active={},calls=[],invalid=false,submitted=false,reservation=null,status='pending',unknown=false;
const context=()=>({active,accessPass:'fixture-pass',snapshot:async()=>({networkId:0,changeAddress:owner,utxos:['fixture']}),sign:async()=>{calls.push('sign');return 'witness';},submit:async()=>{submitted=true;if(unknown)throw Error('unknown');}});
const request=async(path,body)=>{calls.push(path);if(path.endsWith('/quote'))return quote;if(path.endsWith('/reserve')){reservation={owner,txHash:quote.txHash,expiresAtSlot:quote.expiresAtSlot,changeLovelace:quote.changeLovelace,inputs:quote.inputs};return {reserved:true,txHash:quote.txHash};}if(path.endsWith('/assemble'))return {txHash:quote.txHash,signedCbor:'fixture'};return {state:status,receipt:reservation};};
const guard={ready:()=>true,assertQuote:async()=>{if(invalid)throw Error('bad');},assertAssembled:async()=>{},confirm:async()=>({state:status})};
const locks={request:async(k,options,fn)=>fn({})};
const a=bindWalletPreparation({context,request,guard,storage,origin:()=>host,locks});
const terms={walletPreparationEnabled:true};
assert.equal(a.enabled({}),false);
assert.equal(bindWalletPreparation({context,request,guard,storage,origin:()=>host,locks:null}).enabled(terms),false);
assert.equal(bindWalletPreparation({context,request,guard,storage,origin:()=>host+'/evil',locks}).enabled(terms),false);
for(const language of ['en','zh']){
 assert.equal(walletPreparationView({terms:{},actionError:'wallet-collateral',language}),null);
 assert.equal(walletPreparationView({terms,actionError:'wallet-insufficient',language}),null);
 const v=walletPreparationView({terms,actionError:'wallet-collateral',language,quote,state:'review'});
 assert.deepEqual(v.rows.map(r=>r[1]),['5 tADA','44.829791 tADA','0.170209 tADA']);
}
await a.quote(terms,'20000000','failure-fixture');invalid=true;
await assert.rejects(()=>a.sign(terms,quote));assert(!calls.includes('sign'));assert(!submitted);
invalid=false;await a.quote(terms,'20000000','failure-fixture');active={};await assert.rejects(()=>a.sign(terms,quote));assert(!calls.includes('sign'));
await a.quote(terms,'20000000','failure-fixture');unknown=true;const r=await a.sign(terms,quote);assert(submitted);assert.equal(a.pending(owner).txHash,r.txHash);
await assert.rejects(()=>a.quote(terms,'20000000','failure-fixture'));assert.equal((await a.confirm(terms)).state,'pending');
const beforeReload=calls.filter(x=>x==='sign').length;const reloaded=bindWalletPreparation({context,request,guard,storage,origin:()=>host,locks});assert.equal((await reloaded.confirm(terms)).state,'pending');assert.equal(calls.filter(x=>x==='sign').length,beforeReload);
const otherMap=new Map(),emptyStorage={getItem:k=>otherMap.get(k)??null,setItem:(k,v)=>otherMap.set(k,v),removeItem:k=>otherMap.delete(k)};const secondDevice=bindWalletPreparation({context,request,guard,storage:emptyStorage,origin:()=>host,locks});assert.equal((await secondDevice.confirm(terms)).state,'pending');assert.equal(calls.filter(x=>x==='sign').length,beforeReload);
status='confirmed';assert.equal((await a.confirm(terms)).state,'confirmed');assert.equal(a.pending(owner),null);
assert(calls.indexOf('/api/v3/wallet-preparation/reserve')<calls.indexOf('sign'));
console.log('Bilingual preview, disabled and wrong origin/lock, failed verification/account switch no sign, exact reservation before sign, unknown submit persisted and confirmation cleanup mock fixture PASS.');

// Recovery still runs with enrollment paused. A stale local receipt can only be
// replaced after independently proving it terminal, never by server ID alone.
const oldReceipt={owner,txHash:'c'.repeat(64),expiresAtSlot:1120,changeLovelace:'44829791',inputs:quote.inputs};
const newReceipt={...oldReceipt,txHash:'d'.repeat(64)};
const k='dyad-preprod:wallet-preparation:v1:'+owner.slice(2,58);storage.setItem(k,JSON.stringify(oldReceipt));
let oldTerminal=false;
const stale=bindWalletPreparation({context,request:async()=>({state:'pending',receipt:newReceipt}),guard:{...guard,confirm:async r=>({state:r.txHash===oldReceipt.txHash&&oldTerminal?'expired-unconfirmed':'pending'})},storage,origin:()=>host,locks});
assert(!stale.enabled({walletPreparationEnabled:false}));assert(stale.recoverable());
await assert.rejects(()=>stale.confirm({walletPreparationEnabled:false}));assert.equal(stale.pending(owner).txHash,oldReceipt.txHash);
oldTerminal=true;assert.equal((await stale.confirm({walletPreparationEnabled:false})).state,'pending');assert.equal(stale.pending(owner).txHash,newReceipt.txHash);
assert.equal(calls.filter(x=>x==='sign').length,beforeReload);
console.log('Paused recovery and stale receipt independently terminal before adopting newer device reservation PASS.');

const rotatedOwner=owner.slice(0,58)+'99'.repeat(28);const rotatedContext=()=>({...context(),snapshot:async()=>({networkId:0,changeAddress:rotatedOwner,utxos:['fixture']})});let proofOwner=null;
const rotated=bindWalletPreparation({context:rotatedContext,request:async()=>({state:'confirmed',receipt:newReceipt}),guard:{...guard,confirm:async(r,address)=>{proofOwner=address;return {state:'confirmed'};}},storage,origin:()=>host,locks});
assert.equal((await rotated.confirm({walletPreparationEnabled:false})).state,'confirmed');assert.equal(proofOwner,owner);assert.equal(rotated.pending(rotatedOwner),null);
console.log('Rotated stake address with same payment key reconciles immutable original receipt, no signing.');
