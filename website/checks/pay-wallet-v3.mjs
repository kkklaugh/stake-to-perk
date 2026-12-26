// Offline real Mesh Plutus evaluation with synthetic Ed25519 witnesses and
// an in-memory ledger/index. Never calls a network provider or submit endpoint.
import assert from 'node:assert/strict';
import {publicV3Initial,recurringV3Tick} from '../keeper/pay-wallet-v3-public-recurring.mjs';
import {V3,keeperAddress,guardCharge,checkChargeAuthorization,runV3Cycle,newJournalV3,configV3,exactWitness} from '../keeper/pay-wallet-v3-keeper.mjs';
import {createHmac,generateKeyPairSync,sign,randomUUID} from 'node:crypto';
import {blake2b} from '../../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,TxBuilder}
 from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createPayWalletChain,decodePayWallet,periodMs,payWalletPolicyFor} from '../.work/off-chain/scripts/pay-wallet-chain.mjs';
import {assertPayWalletV3Quote,assertPinnedPayWalletV3Terms} from '../.work/off-chain/scripts/pay-wallet-v3-guard.mjs';
import {createPayWalletAccounting,createPayWalletApi,smartWalletOwnerKey,validPayWalletRows} from '../core/scripts/pay-wallet-api.mjs';
const timing=new TxBuilder({network:'preprod',evaluator:null});
const addr=x=>cst.serializeAddress({pubKeyHash:x.payment,stakeCredentialHash:x.stake},0);
const keyHash=b=>Buffer.from(blake2b(b,{dkLen:28})).toString('hex');
const ledger=new Map(),history=[];
const ref=(h,i)=>h+'#'+i;
function wallet(seed,amounts){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({type:'spki',format:'der'}).subarray(-32),identity={payment:keyHash(raw),stake:seed==='22'?keyHash(raw):seed.repeat(28)},address=addr(identity);
  for(const [i,value] of amounts.entries())ledger.set(ref(seed.repeat(32),i),{input:{txHash:seed.repeat(32),outputIndex:i},output:{address,amount:[{unit:'lovelace',quantity:value}]}});
  const snapshot=()=>({networkId:0,changeAddress:'00'+identity.payment+identity.stake,utxos:[...ledger.values()].filter(u=>u.output.address===address&&u.output.amount.length===1).map(({input,output})=>cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},{address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor())});
  return {identity,address,snapshot,witness:h=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(h,'hex'),privateKey).toString('hex')};
}
const owner=wallet('11',['50000000','5000000']),keeper=wallet('22',['5000000']),merchant=wallet('33',[]),secondMerchant=wallet('44',[]);
const reads={utxos:async addresses=>new Map(addresses.map(a=>[a,[...ledger.values()].filter(u=>u.output.address===a)]))};
const mac=(purpose,data)=>createHmac('sha256',Buffer.alloc(32,15)).update(purpose).update(data).digest();
let now=timing.timeAt(142499187),height=1000,outage=false;
const tip=async()=>({slot:timing.slotAt(now),height,epoch:333,blockTime:now/1000});
const protocolSnapshot=async()=>({params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]});
const fetcher=async(url,opts={})=>{
 if(outage)return Response.json([],{status:503});
 assert(url.startsWith('https://preprod.koios.rest/api/v1/'));
 if(url.includes('asset_txs?')){
  const q=new URL(url).searchParams,name=q.get('_asset_name'),policy=q.get('_asset_policy'),includes=x=>x.asset_name===name&&x.policy_id===policy;
  const events=history.filter(r=>r.assets_minted.some(includes)||r.outputs.some(o=>o.asset_list.some(includes))).map(r=>({tx_hash:r.tx_hash})).reverse();
  return Response.json(events.slice(Number(q.get('offset')),Number(q.get('offset'))+Number(q.get('limit'))));
 }
 const input=JSON.parse(opts.body);
 if(url.endsWith('utxo_info')){const [r]=input._utxo_refs,[h,i]=r.split('#');return Response.json([{tx_hash:h,tx_index:Number(i),is_spent:!ledger.has(r)}]);}
 assert(url.endsWith('tx_info'));return Response.json(history.filter(r=>input._tx_hashes.includes(r.tx_hash)));
};
const pin=payWalletPolicyFor(keeper.identity.payment),walletPolicy=pin.policy;
const live=createPayWalletChain({tip,mac,now:()=>now,fetcher,reads,protocolSnapshot,keeperPayment:keeper.identity.payment,expectedPolicy:pin.policy,expectedAddress:pin.scriptAddress});
assert.equal(live.terms.policy,walletPolicy);
const shop={id:'ab'.repeat(16),address:merchant.snapshot().changeAddress,public:true,name:'Fixture A',payOffers:[{id:'sPlus',lovelace:'2000000'},{id:'sPro',lovelace:'3000000'}]};
const shop2={id:'cd'.repeat(16),address:secondMerchant.snapshot().changeAddress,public:true,name:'Fixture B',payOffers:[{id:'sPlus',lovelace:'2000000'}]};
const revision='34'.repeat(32);
async function mine(packet,signer,chain=live){
 const signed=await chain.assemble(packet.preview,signer.witness(packet.preview.txHash)),tx=cst.Transaction.fromCbor(signed.signedCbor),body=tx.body();
 assert.equal(String(tx.getId()),signed.txHash);assert.equal(tx.isValid(),true);
 const policy=chain.terms.policy,unit=policy+packet.state.walletId;
 const inputs=body.inputs().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())}));
 for(const i of inputs)assert(ledger.delete(ref(i.tx_hash,i.tx_index)),'double spend fixture');
 const outs=body.outputs().map((o,i)=>{
  const asset=o.amount().multiasset()?.get(unit),value=String(o.amount().coin()),address=o.toCore().address,datum=o.datum()?.asInlineData()?.toCbor();
  ledger.set(ref(signed.txHash,i),{input:{txHash:signed.txHash,outputIndex:i},output:{address,amount:[{unit:'lovelace',quantity:value},...(asset?[{unit,quantity:String(asset)}]:[])],...(datum?{plutusData:datum}:{})}});
  return {tx_index:i,payment_addr:{bech32:address},value,asset_list:asset?[{policy_id:policy,asset_name:packet.state.walletId,quantity:String(asset)}]:[],inline_datum:datum?{bytes:datum}:null,reference_script:null};
 });
 const minted=body.mint()?.get(unit);
 history.push({tx_hash:signed.txHash,absolute_slot:timing.slotAt(now),block_height:height,fee:String(body.fee()),inputs,outputs:outs,
  assets_minted:minted?[{policy_id:policy,asset_name:packet.state.walletId,quantity:String(minted)}]:[],plutus_contracts:[{script_hash:policy,valid_contract:true}]});
 now+=1000;return {body,signed,outs};
}
// Browser guards use the exact dedicated beta keeper pin (not synthetic keeper).
const betaKey='3c3a9145f59b5b57d597ce1f680006335bded2d09f69b3d76c4ac380';
const betaPin=payWalletPolicyFor(betaKey),beta=createPayWalletChain({tip,mac,now:()=>now,fetcher,reads,protocolSnapshot,keeperPayment:betaKey,expectedPolicy:betaPin.policy,expectedAddress:betaPin.scriptAddress});
assertPinnedPayWalletV3Terms(beta.terms);
// Default reviewed public pin is null. A staging policy must never be
// accepted by a browser actually at the canonical public or unknown origin.
const savedLocation=Object.getOwnPropertyDescriptor(globalThis,'location');
try {
 Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:'https://stake-to-perk-preprod.vercel.app'}});
 assert.throws(()=>assertPinnedPayWalletV3Terms(beta.terms));
 Object.defineProperty(globalThis,'location',{configurable:true,value:{origin:'https://wrong.vercel.app'}});
 assert.throws(()=>assertPinnedPayWalletV3Terms(beta.terms));
} finally {
 if(savedLocation)Object.defineProperty(globalThis,'location',savedLocation);else delete globalThis.location;
}

const browserOpen=await beta.quote('open',{wallet:owner.snapshot(),head:await beta.clock(),amount:'15000000'});
const browserArgs={quote:browserOpen.summary,terms:beta.terms,intent:{action:'open',lovelace:'15000000'},wallet:owner.snapshot(),payerAddress:owner.address,priorLedger:null};
assert.equal(assertPayWalletV3Quote(browserArgs),true);
assert.throws(()=>assertPayWalletV3Quote({...browserArgs,intent:{action:'open',lovelace:'15000001'}}));
assert.throws(()=>assertPayWalletV3Quote({...browserArgs,terms:{...beta.terms,keeperPayment:keeper.identity.payment}}));
// Body hash remains the same when a malicious server swaps the script witness.
const changedTx=cst.Transaction.fromCbor(browserOpen.summary.unsignedCbor),changedWitness=changedTx.witnessSet();
const changedRedeemers=changedWitness.redeemers(),changedRedeemer=changedRedeemers.values()[0];
changedRedeemer.setData(cst.PlutusData.fromCbor('d87a80'));changedRedeemers.setValues([changedRedeemer]);
changedWitness.setRedeemers(changedRedeemers);changedTx.setWitnessSet(changedWitness);
assert.equal(String(changedTx.getId()),browserOpen.summary.txHash);
assert.throws(()=>assertPayWalletV3Quote({...browserArgs,quote:{...browserOpen.summary,unsignedCbor:changedTx.toCbor()}}));

await mine(browserOpen,owner,beta);height+=7;
const browserId=browserOpen.state.walletId;
async function browserStep(action,args,intent){
  const latest=(await beta.observe(browserId)).latest,head=await beta.clock(),wallet=owner.snapshot();
  const packet=await beta.quote(action,{wallet,latest,head,...args});
  const priorLedger={confirmed:true,unspent:true,address:betaPin.scriptAddress,assetPolicy:betaPin.policy,assetName:browserId,txHash:latest.utxo.input.txHash,outputIndex:latest.utxo.input.outputIndex,lovelace:String(latest.coin),datumCbor:latest.utxo.output.plutusData};
  const guardArgs={quote:packet.summary,terms:beta.terms,intent:{action,...intent},wallet,payerAddress:owner.address,priorLedger};
  assert.equal(assertPayWalletV3Quote(guardArgs),true);
  assert.throws(()=>assertPayWalletV3Quote({...guardArgs,priorLedger:{...priorLedger,unspent:false}}));
  await mine(packet,owner,beta);height+=7;return packet;
}
await browserStep('topup',{amount:'3000000'},{lovelace:'3000000'});
await browserStep('withdraw',{amount:'2000000'},{lovelace:'2000000'});
await browserStep('mandate',{shop,offer:shop.payOffers[0],revision},{shop:shop.id,tier:'sPlus',lovelace:'2000000',recipientAddress:shop.address});
// Exact pinned V3 keeper quote fixture, synthetic collateral with no matching
// private key: guard real local Plutus CBOR without touching the live test wallet.
const collateralHash='aa'.repeat(32),collateralRef=collateralHash+'#0';
ledger.set(collateralRef,{input:{txHash:collateralHash,outputIndex:0},output:{address:keeperAddress,amount:[{unit:'lovelace',quantity:'5000000'}]}});
const v3Wallet={networkId:0,changeAddress:'00'+V3.keeperPayment+V3.keeperPayment,utxos:[cst.TransactionUnspentOutput.fromCore([{txId:collateralHash,index:0},{address:keeperAddress,value:{coins:5000000n}}]).toCbor()]};
let betaLatest=(await beta.observe(browserId)).latest;
now=betaLatest.state.mandates[0].nextDue+1000;
const betaHead=await beta.clock(),betaMandate=betaLatest.state.mandates[0];
const betaCharge=await beta.quote('charge',{wallet:v3Wallet,latest:betaLatest,head:betaHead,shop:shop.id,nonce:'0'});
const guardArgs={quote:betaCharge.summary,latest:betaLatest,mandate:betaMandate,head:betaHead,collateral:{ref:collateralRef,wallet:v3Wallet}};
assert.equal(guardCharge(guardArgs).txHash,betaCharge.summary.txHash);
assert.throws(()=>guardCharge({...guardArgs,quote:{...betaCharge.summary,feeLovelace:'1000001'}}));
assert.throws(()=>guardCharge({...guardArgs,quote:{...betaCharge.summary,lovelace:'3000000'}}));
assert.throws(()=>guardCharge({...guardArgs,collateral:{ref:'bb'.repeat(32)+'#0'}}));
assert.throws(()=>guardCharge({...guardArgs,mandate:{...betaMandate,enabled:false}}));
assert.throws(()=>exactWitness(betaCharge.summary.unsignedCbor,betaCharge.summary.unsignedCbor,betaCharge.summary.txHash));
const namespace='56'.repeat(16),fakeConfig={armed:false,namespace,walletId:browserId,openTxHash:browserOpen.summary.txHash,shop:shop.id,nonce:'0',collateralRef,deployment:'12'.repeat(20),until:now+3600000};
let journal=newJournalV3(namespace),version=0,signs=0,submits=0,quotes=0;
const journalStore={acquire:async()=>true,read:async()=>({journal:structuredClone(journal),version}),cas:async(l,v,j)=>{assert.equal(v,version);journal=structuredClone(j);return {journal:structuredClone(journal),version:++version};},archive:async()=>{throw Error('must not archive');},release:async()=>{}};
const page={scheme:V3.scheme,policy:V3.policy,periodMs:V3.periodMs,namespace,next:null,wallets:[{walletId:browserId,openTxHash:browserOpen.summary.txHash,expiresAtSlot:browserOpen.summary.expiresAtSlot}]};
const authorization={scheme:V3.scheme,network:V3.network,policy:V3.policy,walletId:browserId,txHash:betaCharge.summary.txHash,shop:shop.id,nonce:'0',tier:'sPlus',lovelace:'2000000',recipientAddress:betaCharge.summary.recipientAddress,revision:betaMandate.revision,sourceVaultRef:betaLatest.utxo.input,expiresAtSlot:betaCharge.summary.expiresAtSlot,validFromSlot:betaCharge.summary.validFromSlot,observedAtSlot:betaHead.slot,reservation:'unreserved'};
assert.equal(checkChargeAuthorization(authorization,{quote:betaCharge.summary,mandate:betaMandate,latest:betaLatest,phase:'before-sign',head:betaHead,wallSlot:betaHead.slot}),true);
assert.throws(()=>checkChargeAuthorization({...authorization,lovelace:'3000000'},{quote:betaCharge.summary,mandate:betaMandate,latest:betaLatest,phase:'before-sign',head:betaHead,wallSlot:betaHead.slot}));
assert.throws(()=>checkChargeAuthorization(authorization,{quote:betaCharge.summary,mandate:betaMandate,latest:betaLatest,phase:'before-submit',head:betaHead,wallSlot:betaHead.slot}));
const quoteRequest=async(action)=>{if(action==='keeper-vaults')return page;if(action==='charge-quote'){quotes++;return {...betaCharge.summary,ticket:'synthetic-only'};}if(action==='charge-check')return authorization;throw Error('unexpected assemble');};
const cycle=(o={})=>runV3Cycle({config:fakeConfig,store:journalStore,ledger:{chain:beta,collateral:async()=>({ref:collateralRef,wallet:v3Wallet})},request:quoteRequest,verifyDeployment:async()=>true,signWitness:async()=>{signs++;throw Error('offline fixture signer deliberately not available');},submit:async()=>{submits++;throw Error('never submit');},now:()=>now,...o});
assert.deepEqual(await cycle(),{state:'dry-run',listed:1});assert.equal(signs,0);assert.equal(quotes,0);
await assert.rejects(()=>cycle({config:{...fakeConfig,armed:true},verifyDeployment:async()=>false}),/v3-permission/);assert.equal(quotes,0);
await assert.rejects(()=>cycle({request:async()=>({...page,namespace:'00'.repeat(16)})}),/v3-directory/);
await assert.rejects(()=>cycle({config:{...fakeConfig,armed:true}}),/fixture signer/);
assert.equal(signs,1);assert.equal(quotes,1);assert.equal(submits,0);assert.equal(journal.pending.phase,'reserved');
assert.equal((await cycle({config:{...fakeConfig,armed:true}})).state,'awaiting-confirmation');assert.equal(signs,1);assert.equal(quotes,1);assert.equal(submits,0);
// Fresh fixture journal only; live one-shot reset is expressly prohibited.
journal=newJournalV3(namespace);version=0;
await assert.rejects(()=>cycle({config:{...fakeConfig,armed:true},request:async action=>action==='charge-check'?{...authorization,lovelace:'3000000'}:quoteRequest(action)}),/v3-authorization/);
assert.equal(signs,1);assert.equal(submits,0);assert.equal(journal.pending.phase,'reserved');
assert.equal((await cycle({config:{...fakeConfig,armed:true}})).state,'awaiting-confirmation');
journal={...newJournalV3(namespace),pending:false};
await assert.rejects(()=>cycle(),/v3-journal/);
console.log('V3 pinned keeper exact local Plutus quote guard, fee/recipient/collateral/witness tamper, dry-run, wrong scope/deployment, interrupted signer and no retry PASS');
await browserStep('cancel',{shop:shop.id,nonce:'0'},{shop:shop.id,nonce:'0'});
await browserStep('close',{},{});
const open=await live.quote('open',{wallet:owner.snapshot(),head:await live.clock(),amount:'15000000'});
const walletId=open.state.walletId,record={payWallets:[{walletId,key:smartWalletOwnerKey(mac,owner.identity),openTxHash:open.summary.txHash,until:open.summary.expiresAtSlot}]};
assert(validPayWalletRows(record.payWallets));const account=createPayWalletAccounting({walletChain:live,mac,now:()=>now});
await mine(open,owner);height+=7;
const latest=async()=> (await live.observe(walletId)).latest,show=async()=>live.display(walletId,await live.observe(walletId));
assert.equal((await show()).balanceLovelace,'15000000');assert.equal((await show()).mandates.length,0);
async function ownerStep(op,args){const packet=await live.quote(op,{wallet:owner.snapshot(),head:await live.clock(),latest:await latest(),...args});await mine(packet,owner);height+=7;return packet;}
const top=await ownerStep('topup',{amount:'4000000'});assert.equal(top.summary.balanceAfterLovelace,'19000000');
const wd=await ownerStep('withdraw',{amount:'2000000'});assert.equal(wd.summary.balanceAfterLovelace,'17000000');
const add=await ownerStep('mandate',{shop,offer:shop.payOffers[0],revision});
assert.equal(add.summary.nonce,'0');assert.equal((await account.access(record,shop.id,owner.identity)).length,0);
assert.equal(await account.blocksLegacy(record,shop.id,owner.identity),true);
assert.equal((await account.revenue(record,shop.id)).total,'0');
await assert.rejects(async()=>live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-not-due');
now=add.summary.nextDue+1000;
await assert.rejects(async()=>live.quote('charge',{wallet:owner.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-keeper');
const charge=await live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'});
// Future public recurring worker: exact local Plutus synthetic keeper only,
 // full positive prepare/sign/assemble/archive/submit with mock network.
const publicScope={...live.terms,origin:'https://stake-to-perk-preprod.vercel.app'},publicConfig={scope:publicScope,namespace:'12'.repeat(16),journalNamespace:'34'.repeat(16),deployment:'56'.repeat(20),enabled:true,until:now+86400000,collateralRef:'22'.repeat(32)+'#0'};
let baseReadyVersion;let publicState=publicV3Initial(publicConfig),publicVersion=randomUUID(),publicFence=0,publicHealth=[],publicSent=0,publicSigns=0,publicArchived=0;
const publicStore={acquire:async owner=>({owner,fence:++publicFence,until:now+180000}),read:async()=>({state:structuredClone(publicState),version:publicVersion}),cas:async(l,v,s)=>{assert.equal(v,publicVersion);publicState=structuredClone(s);return {state:structuredClone(s),version:publicVersion=randomUUID()};},publish:async(l,v,h)=>{assert.equal(v,publicVersion);assert.equal(h.fence,l.fence);publicHealth.push(h);return true;},release:async()=>{},archive:async(l,v,s)=>{assert.equal(v,publicVersion);assert.equal(s.pending.phase,'reserved');assert.equal(s.pending.cbor,publicState.pending.cbor);publicArchived++;return true;}};
const publicPage={scheme:V3.scheme,policy:live.terms.policy,periodMs:V3.periodMs,namespace:publicConfig.namespace,next:null,wallets:[{walletId,openTxHash:open.summary.txHash,expiresAtSlot:open.summary.expiresAtSlot}]};
const publicAuth={scheme:V3.scheme,network:'preprod',policy:live.terms.policy,walletId,txHash:charge.summary.txHash,shop:shop.id,nonce:'0',tier:'sPlus',lovelace:'2000000',recipientAddress:charge.summary.recipientAddress,revision,sourceVaultRef:charge.summary.sourceVaultRef,expiresAtSlot:charge.summary.expiresAtSlot,validFromSlot:charge.summary.validFromSlot,observedAtSlot:(await live.clock()).slot,reservation:'unreserved'};
const publicRequest=async(action,input)=>{
 if(action==='keeper-vaults')return publicPage;
 if(action==='charge-quote'){assert.equal(publicHealth.at(-1).status,'ready');baseReadyVersion=publicHealth.at(-1).journalVersion;return {...charge.summary,ticket:'fixture'};}
 if(action==='charge-check'){const h=publicHealth.at(-1);assert.equal(h.status,'processing-known');assert.equal(h.intent.txHash,charge.summary.txHash);assert.equal(h.intent.baseReadyJournalVersion,baseReadyVersion);assert.notEqual(h.journalVersion,baseReadyVersion);assert.equal(h.intent.phase,input.phase==='before-sign'?'prepared':'archived');return {...publicAuth,reservation:input.phase==='before-submit'?'reserved':'unreserved'};}
 if(action==='assemble'){assert.equal(publicHealth.at(-1).intent.phase,'signed');const signed=await live.assemble(charge.preview,input.witness);return {scheme:V3.scheme,action:'charge',walletId,txHash:signed.txHash,signedCbor:signed.signedCbor};}
 throw Error('unexpected');
};
const publicRun=(patch={})=>recurringV3Tick({config:publicConfig,store:publicStore,ledger:{chain:live,collateral:async()=>({wallet:keeper.snapshot(),ref:publicConfig.collateralRef})},request:publicRequest,signWitness:async h=>{publicSigns++;return keeper.witness(h);},submit:async(c,h)=>{assert.equal(publicHealth.at(-1).status,'unknown');assert.equal(publicState.pending.phase,'sent');assert.equal(publicState.pending.cbor,c);assert.equal(publicArchived,1);publicSent++;return h;},verifyDeployment:async()=>true,verifyStorage:async()=>true,now:()=>now,...patch});
assert.equal(await publicRun(),'submitted');assert.equal(publicSigns,1);assert.equal(publicSent,1);
assert.equal(await publicRun(),'awaiting-confirmation');assert.equal(publicSigns,1);assert.equal(publicSent,1);
const chargeFee=BigInt(charge.summary.feeLovelace);
const charged=await mine(charge,keeper);
assert.equal(charged.body.inputs().values().length,1);assert.equal(charged.body.outputs().length,2);assert.equal(charged.body.outputs()[0].amount().coin(),2000000n);
assert.equal((await account.revenue(record,shop.id)).total,'0'); // not confirmed
height+=7;assert.equal(await publicRun(),'confirmed');assert.equal(publicState.pending,null);assert.equal(publicSigns,1);assert.equal(publicSent,1);const paid=(await show()).mandates[0];assert.equal(paid.state,'active');assert.equal(paid.paidTier,'sPlus');assert.equal(paid.eligible,true);
assert.equal((await account.revenue(record,shop.id)).total,'2000000');
assert.equal((await show()).balanceLovelace,String(15000000n-chargeFee));
assert.equal(keeper.snapshot().utxos.length,1);
const second=await ownerStep('mandate',{shop:shop2,offer:shop2.payOffers[0],revision});
assert.equal(second.summary.nonce,'1');assert.equal((await show()).mandates.length,2);
const disabled=await ownerStep('cancel',{shop:shop.id,nonce:'0'});assert.equal((await show()).mandates[0].enabled,false);
await assert.rejects(async()=>live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-not-due');
const changed=await ownerStep('mandate',{shop,offer:shop.payOffers[1],revision:'56'.repeat(32)});
assert.equal(changed.summary.nonce,'2');const revised=(await show()).mandates[0];assert.equal(revised.tier,'sPro');assert.equal(revised.paidTier,'sPlus');assert.equal(revised.paidUntil,paid.paidUntil);
assert.deepEqual(await account.access(record,shop.id,owner.identity),[{tier:'sPlus',expiresAt:paid.paidUntil}]);
await assert.rejects(async()=>live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'2'}),e=>e.code==='wallet-not-due');
outage=true;await assert.rejects(()=>account.access(record,shop.id,owner.identity));outage=false;
const close=await ownerStep('close',{});assert.equal(close.summary.balanceAfterLovelace,'0');assert.equal(BigInt(close.summary.refundLovelace),15000000n-chargeFee-BigInt(close.summary.feeLovelace));
assert.equal((await show()).state,'closed');assert.equal((await account.access(record,shop.id,owner.identity)).length,1);
now=paid.paidUntil+1000;assert.equal((await account.access(record,shop.id,owner.identity)).length,0);
console.log('V3 real local Plutus open/topup/withdraw/mandate/charge/cancel/edit/close, shared balance, retained paid tier, exact fee',String(chargeFee),'passed');
