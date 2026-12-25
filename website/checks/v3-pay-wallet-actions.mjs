import assert from 'node:assert/strict';
import {bindV3OwnerActions,payWalletIntent,stagedPayWalletOrigin,v3QuoteEnvelope} from '../extras/v2.pay-wallet-actions.mjs';
const url='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app/v2';
assert(stagedPayWalletOrigin(url));for(const x of ['https://stake-to-perk-preprod.vercel.app',url.replace('https','http'),url.replace('.vercel.app','.vercel.app.fake.com'),url.replace('.vercel.app','.vercel.app:444')])assert(!stagedPayWalletOrigin(x));
const terms={network:'preprod',scheme:'dyad-pay-wallet-v3',uiEnabled:true,writesEnabled:true,policy:'a'.repeat(56)};
const owner='00'+'1'.repeat(112),id='b'.repeat(64),hash='c'.repeat(64),active={address:owner},state={state:'open',confirmed:true,walletId:id,spendableLovelace:'10000000',mandates:[]};
const intent=payWalletIntent('withdraw',{value:'2.5'},state);
assert.equal(intent.lovelace,'2500000');assert.throws(()=>payWalletIntent('withdraw',{value:'12'},state),/insufficient/);assert.throws(()=>payWalletIntent('open',{value:'10'},state));
const q={action:'withdraw',network:'preprod',scheme:terms.scheme,policy:terms.policy,walletId:id,txHash:hash,unsignedCbor:'00',ticket:'fixture-ticket-00000',validFromSlot:1,expiresAtSlot:500,feeLovelace:'230000',collateralInputLovelace:'5000000',collateralAtRiskLovelace:'350000',collateralReturnLovelace:'4650000',balanceBeforeLovelace:'15000000',balanceAfterLovelace:'12500000',minimumStateLovelace:'5000000',spendableLovelace:'7500000'};
assert.equal(v3QuoteEnvelope(q,terms,intent),q);for(const x of [{scheme:'legacy'},{policy:'f'.repeat(56)},{feeLovelace:'1000001'},{collateralReturnLovelace:'5000000'},{walletId:'f'.repeat(64)}])assert.throws(()=>v3QuoteEnvelope({...q,...x},terms,intent));
let current=active,signs=0,submits=0,requests=[],assertions=0,status='pending',mismatch=false,quoteReject=false;
const store=new Map(),storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
const context=()=>({active:current,accessPass:'fixture-owner-pass',snapshot:async()=>({networkId:0,changeAddress:current.address,utxos:['00']}),sign:async()=>{signs++;return '00';},submit:async()=>{assert(store.size===1);submits++;throw Error('ambiguous submit');}});
const request=async(path,body)=>{requests.push(path);if(path.endsWith('withdraw-quote'))return q;if(path.endsWith('/assemble'))return{scheme:terms.scheme,action:q.action,walletId:id,txHash:mismatch?'f'.repeat(64):hash,signedCbor:'00'};if(path.endsWith('/status'))return {status};throw Error('unexpected endpoint');};
// These fixture guards intentionally do not parse CBOR. This test is only
// orchestration coverage: reviewed real CBOR/receipt guard still mandatory.
const guard={ready:()=>true,assertQuote:async()=>{assertions++;if(quoteReject)throw Error('fixture guard rejection');},assertAssembled:async()=>{assertions++;},confirmedReceipt:async(_p,r,s)=>r.status==='included'&&s.confirmed===true,expiredReceipt:async(_p,r,s)=>r.status==='expired'&&s?.openAbsent===true};
const no=bindV3OwnerActions({request,context,storage,origin:()=>url,guard:null});assert.equal(no.enabled(terms),false);await assert.rejects(no.quote(terms,intent,state));assert.equal(signs,0);assert.equal(requests.length,0);
const w=bindV3OwnerActions({request,context,storage,origin:()=>url,guard});assert(w.enabled(terms));assert(!w.enabled({...terms,writesEnabled:false}));await assert.rejects(w.sign(q,terms,state));assert.equal(signs,0);
quoteReject=true;await assert.rejects(w.quote(terms,intent,state));quoteReject=false;assert.equal(signs,0);
const preview=await w.quote(terms,intent,state);assert.equal(preview,q);assert.equal(signs,0);current={address:'00'+'2'.repeat(112)};await assert.rejects(w.sign(q,terms,state),/wallet-changed/);assert.equal(signs,0);current=active;
await w.quote(terms,intent,state);mismatch=true;await assert.rejects(w.sign(q,terms,state),/assembly-mismatch/);assert.equal(submits,0);mismatch=false;
await w.quote(terms,intent,state);const receipt=await w.sign(q,terms,state);assert.equal(receipt.txHash,hash);assert.equal(submits,1);assert.equal(store.size,1);await assert.rejects(w.quote(terms,intent,state),/pending-confirmation/);
const reopened=bindV3OwnerActions({request,context,storage,origin:()=>url,guard});assert(reopened.pending(owner,terms));assert(await reopened.confirm(owner,terms,{...state,confirmed:false}));status='included';assert(await reopened.confirm(owner,terms,{...state,confirmed:false}));assert.equal(await reopened.confirm(owner,terms,state),null);assert.equal(store.size,0);
console.log('V3 owner action orchestration: strict staging and terms, guarded preview, identity switch, wrong assembly denial, persisted ambiguous submission, confirmed-only cleanup. All mock; no real signature or transaction.');
