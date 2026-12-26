// Offline real Mesh Plutus evaluation with synthetic Ed25519 witnesses and
// an in-memory ledger/index. Never calls a network provider or submit endpoint.
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync,sign,verify,createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtempSync,copyFileSync,symlinkSync,rmSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(new URL('..',import.meta.url).pathname),cbor=createRequire(join(root,'google-src/package.json'))('cbor');
import {blake2b} from '../../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,TxBuilder}
 from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createPayWalletChain,decodePayWallet,periodMs,payWalletPolicyFor} from '../.work/off-chain/scripts/pay-wallet-chain.mjs';
import {createPayWalletAccounting,createPayWalletApi,smartWalletOwnerKey,validPayWalletRows} from '../core/scripts/pay-wallet-api.mjs';
const timing=new TxBuilder({network:'preprod',evaluator:null});
const addr=x=>cst.serializeAddress({pubKeyHash:x.payment,stakeCredentialHash:x.stake},0);
const keyHash=b=>Buffer.from(blake2b(b,{dkLen:28})).toString('hex');
const ledger=new Map(),history=[];
const ref=(h,i)=>h+'#'+i;
function wallet(seed,amounts){
  const {privateKey,publicKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({type:'spki',format:'der'}).subarray(-32),identity={payment:keyHash(raw),stake:seed.repeat(28)},address=addr(identity);
  for(const [i,value] of amounts.entries())ledger.set(ref(seed.repeat(32),i),{input:{txHash:seed.repeat(32),outputIndex:i},output:{address,amount:[{unit:'lovelace',quantity:value}]}});
  const snapshot=()=>({networkId:0,changeAddress:'00'+identity.payment+identity.stake,utxos:[...ledger.values()].filter(u=>u.output.address===address&&u.output.amount.length===1).map(({input,output})=>cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},{address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor())});
  const proof=message=>{const header=cbor.encode(new Map([[1,-8],['address',Buffer.from(snapshot().changeAddress,'hex')]]));return {signature:cbor.encode([header,new Map([['hashed',false]]),message,sign(null,cbor.encode(['Signature1',header,Buffer.alloc(0),message]),privateKey)]).toString('hex'),key:cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,raw]])).toString('hex')};};
  return {identity,address,snapshot,proof,witness:h=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(h,'hex'),privateKey).toString('hex')};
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
 if(url.endsWith('utxo_info'))return Response.json(input._utxo_refs.map(r=>{const [h,i]=r.split('#');return {tx_hash:h,tx_index:Number(i),is_spent:!ledger.has(r)};}));
 assert(url.endsWith('tx_info'));return Response.json(history.filter(r=>input._tx_hashes.includes(r.tx_hash)));
};
const pin=payWalletPolicyFor(keeper.identity.payment),walletPolicy=pin.policy;
const pinArgs={keeperPayment:keeper.identity.payment,expectedPolicy:pin.policy,expectedAddress:pin.scriptAddress};
const live=createPayWalletChain({tip,mac,now:()=>now,fetcher,reads,protocolSnapshot,...pinArgs});
assert.equal(live.terms.policy,walletPolicy);
const shop={id:'ab'.repeat(16),address:merchant.snapshot().changeAddress,public:true,name:'Fixture A',payOffers:[{id:'sPlus',lovelace:'2000000'},{id:'sPro',lovelace:'3000000'}]};
const shop2={id:'cd'.repeat(16),address:secondMerchant.snapshot().changeAddress,public:true,name:'Fixture B',payOffers:[{id:'sPlus',lovelace:'2000000'}]};
const revision='34'.repeat(32);
async function mine(packet,signer,chain=live,policy=walletPolicy){
 const signed=await chain.assemble(packet.preview,signer.witness(packet.preview.txHash)),tx=cst.Transaction.fromCbor(signed.signedCbor),body=tx.body();
 assert.equal(String(tx.getId()),signed.txHash);assert.equal(tx.isValid(),true);
 const unit=policy+packet.state.walletId;
 const inputs=body.inputs().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())}));
 for(const i of inputs)assert(ledger.delete(ref(i.tx_hash,i.tx_index)),'double spend fixture');
 const outs=body.outputs().map((o,i)=>{
  const asset=o.amount().multiasset()?.get(unit),value=String(o.amount().coin()),address=o.toCore().address,datum=o.datum()?.asInlineData()?.toCbor();
  ledger.set(ref(signed.txHash,i),{input:{txHash:signed.txHash,outputIndex:i},output:{address,amount:[{unit:'lovelace',quantity:value},...(asset?[{unit,quantity:String(asset)}]:[])],...(datum?{plutusData:datum}:{})}});
  return {tx_index:i,payment_addr:{bech32:address},value,asset_list:asset?[{policy_id:policy,asset_name:packet.state.walletId,quantity:String(asset)}]:[],inline_datum:datum?{bytes:datum}:null,reference_script:null};
 });
 const minted=body.mint()?.get(unit);
 history.push({tx_hash:signed.txHash,absolute_slot:timing.slotAt(now),block_height:height,fee:String(body.fee()),inputs,outputs:outs,
  native_scripts:[],collateral_inputs:body.collateral().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())})),collateral_output:null,assets_minted:minted?[{policy_id:policy,asset_name:packet.state.walletId,quantity:String(minted)}]:[],plutus_contracts:[{script_hash:policy,valid_contract:true}]});
 now+=1000;return {body,signed,outs};
}
const open=await live.quote('open',{wallet:owner.snapshot(),head:await live.clock(),amount:'15000000'});
const walletId=open.state.walletId,record={payWallets:[{walletId,key:smartWalletOwnerKey(mac,owner.identity),openTxHash:open.summary.txHash,until:open.summary.expiresAtSlot}]};
assert(validPayWalletRows(record.payWallets));const account=createPayWalletAccounting({walletChain:live,mac,now:()=>now});
await mine(open,owner);height+=7;
const latest=async()=> (await live.observe(walletId)).latest,show=async()=>live.display(walletId,await live.observe(walletId));
assert.equal((await show()).balanceLovelace,'15000000');assert.equal((await show()).mandates.length,0);
async function ownerStep(op,args){const packet=await live.quote(op,{wallet:owner.snapshot(),head:await live.clock(),latest:await latest(),...args});await mine(packet,owner);height+=7;return packet;}
const top=await ownerStep('topup',{amount:'4000000'});assert.equal(top.summary.balanceAfterLovelace,'19000000');
const wd=await ownerStep('withdraw',{amount:'2000000'});assert.equal(wd.summary.balanceAfterLovelace,'17000000');
// Real builders/chain with an in-memory CAS and independent legacy-mode checks.
let catalog={...structuredClone(record),shops:[shop,shop2]},catalogVersion=0,legacyConflict=false,simulateConcurrentCatalog=false;
let config={uiEnabled:true,writesEnabled:true,chargesEnabled:true},tickets=new Map(),ticketId=0;
const api=createPayWalletApi({walletChain:live,accounting:account,legacyBlocks:async()=>{if(simulateConcurrentCatalog){catalogVersion++;simulateConcurrentCatalog=false;}return legacyConflict;},
 read:async()=>({state:structuredClone(catalog),version:catalogVersion}),write:async(v,s)=>{if(v!==catalogVersion)return false;catalog=structuredClone(s);catalogVersion++;return true;},
 retryDelay:async()=>{},clock:()=>now,seal:(_purpose,claim)=>{const id=String(++ticketId);tickets.set(id,claim);return id;},open:(_purpose,ticket,origin)=>{const c=tickets.get(ticket);return c?.origin===origin?c:null;},
 reply:(x,status=200)=>({status,...x}),reject:(code,status=400)=>({status,code}),allowsPayPortfolio:()=>true,config,keeperNamespace:'a'.repeat(32)});
const origin='https://fixture.invalid';
const receiptArgs={wallet:owner.snapshot(),walletId,txHash:open.summary.txHash,expiresAtSlot:open.summary.expiresAtSlot};
const historicalOpen=await api('status',receiptArgs,origin);
assert.equal(historicalOpen.network,'preprod');assert.equal(historicalOpen.receipt.state,'confirmed');assert.equal(historicalOpen.confirmed,true);
assert.equal((await api('status',{...receiptArgs,txHash:'bb'.repeat(32)},origin)).status,404);

const packet=await api('mandate-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,tier:'sPlus',lovelace:'2000000'},origin);assert.equal(packet.status,200);
legacyConflict=true;
const blocked=await api('assemble',{ticket:packet.ticket,witness:owner.witness(packet.txHash)},origin);assert.equal(blocked.code,'pay-mode-conflict');assert.equal(catalogVersion,0);
assert.equal((await api('mandate-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,tier:'sPlus',lovelace:'2000000'},origin)).code,'pay-mode-conflict');
legacyConflict=false;config.writesEnabled=false;
assert.equal((await api('topup-quote',{wallet:owner.snapshot(),walletId,lovelace:'1000000'},origin)).code,'wallet-enrollment-paused');
assert.equal((await api('assemble',{ticket:packet.ticket,witness:owner.witness(packet.txHash)},origin)).code,'wallet-enrollment-paused');
config.writesEnabled=true;
const add=await ownerStep('mandate',{shop,offer:shop.payOffers[0],revision});
config.writesEnabled=false;config.chargesEnabled=false;
const pauseCancel=await api('cancel-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,nonce:'0'},origin);assert.equal(pauseCancel.status,200);
assert.equal((await api('charge-quote',{wallet:keeper.snapshot(),walletId,shop:shop.id,nonce:'0'},origin,true)).code,'wallet-not-found');
assert.equal((await api('charge-quote',{wallet:keeper.snapshot(),walletId,shop:shop.id,nonce:'0'},origin,false)).code,'wallet-not-found');
config.writesEnabled=true;config.chargesEnabled=true;

assert.equal(add.summary.nonce,'0');assert.equal((await account.access(record,shop.id,owner.identity)).length,0);
assert.equal(await account.blocksLegacy(record,shop.id,owner.identity),true);
assert.equal((await account.revenue(record,shop.id)).total,'0');
await assert.rejects(()=>live.quote('charge',{wallet:keeper.snapshot(),latest:latest(),head:live.clock(),shop:shop.id,nonce:'0'})); // malformed cannot build
await assert.rejects(async()=>live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-not-due');
now=add.summary.nextDue+1000;
const charge=await live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'});
const chargeFee=BigInt(charge.summary.feeLovelace);
await assert.rejects(async()=>live.quote('charge',{wallet:owner.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-keeper');
const oldState=await latest();
// Separate synthetic public route state demonstrates the same catalog CAS
// logic under ready -> exact processing-known -> archived health. No actual
// public pin, host, secret or provider is used.
let publicCatalog=structuredClone(catalog),publicVersion=0;
const baseReadyJournalVersion='11111111-1111-4111-8111-111111111111',processingJournalVersion='22222222-2222-4222-8222-222222222222';
const readyHealth={status:'ready',fence:2,deploymentSha:'41'.repeat(20),namespace:'42'.repeat(16),journalNamespace:'43'.repeat(16),submitUntil:now+600000,observedAt:now,journalVersion:baseReadyJournalVersion,intent:null};
let publicHealth=readyHealth;
const publicCfg={mode:'public',uiEnabled:true,writesEnabled:true,chargesEnabled:true,publicHealthRead:async()=>publicHealth};
const publicApi=createPayWalletApi({walletChain:live,accounting:account,legacyBlocks:async()=>false,
 read:async()=>({state:structuredClone(publicCatalog),version:publicVersion}),
 write:async(v,next)=>{if(v!==publicVersion)return false;publicCatalog=structuredClone(next);publicVersion++;return true;},
 retryDelay:async()=>{},clock:()=>now,seal:(_purpose,claim)=>{const key=String(++ticketId);tickets.set(key,claim);return key;},
 open:(_purpose,ticket,origin)=>{const c=tickets.get(ticket);return c?.origin===origin?c:null;},
 reply:(x,status=200)=>({status,...x}),reject:(code,status=400)=>({status,code}),allowsPayPortfolio:()=>true,config:publicCfg,keeperNamespace:readyHealth.namespace});
const publicArgs={wallet:keeper.snapshot(),walletId,shop:shop.id,nonce:'0'},publicOrder=await publicApi('charge-quote',publicArgs,origin,true);
assert.equal(publicOrder.status,200);assert.equal(tickets.get(publicOrder.ticket).publicHealth.fence,readyHealth.fence);assert.equal(tickets.get(publicOrder.ticket).publicHealth.readyJournalVersion,baseReadyJournalVersion);assert.equal(publicVersion,0);
const publicCheck={ticket:publicOrder.ticket,txHash:publicOrder.txHash,phase:'before-sign'};
assert.notEqual((await publicApi('charge-check',publicCheck,origin,true)).status,200); // not processing-known yet
const publicIntent={walletId,txHash:publicOrder.txHash,sourceVaultRef:publicOrder.sourceVaultRef,shop:shop.id,nonce:'0',revision,baseReadyJournalVersion,phase:'prepared'};
const knownHealth={...readyHealth,journalVersion:processingJournalVersion,status:'processing-known',intent:publicIntent};publicHealth=knownHealth;
assert.equal((await publicApi('charge-check',publicCheck,origin,true)).status,200);
assert.equal((await publicApi('charge-quote',publicArgs,origin,true)).status,503); // no unrelated new intent
assert.equal((await publicApi('topup-quote',{wallet:owner.snapshot(),walletId,lovelace:'1000000'},origin)).status,503);
assert.equal((await publicApi('cancel-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,nonce:'0'},origin)).status,200); // owner recovery not health-gated
assert.notEqual((await publicApi('charge-check',{...publicCheck,phase:'before-submit'},origin,true)).status,200);
assert.notEqual((await publicApi('assemble',{ticket:publicOrder.ticket,witness:keeper.witness(publicOrder.txHash)},origin,true)).status,200);assert.equal(publicVersion,0);
publicHealth={...knownHealth,fence:3};assert.notEqual((await publicApi('charge-check',publicCheck,origin,true)).status,200);
publicHealth={...knownHealth,intent:{...publicIntent,baseReadyJournalVersion:'33333333-3333-4333-8333-333333333333'}};assert.notEqual((await publicApi('charge-check',publicCheck,origin,true)).status,200);
publicHealth={...knownHealth,intent:{...publicIntent,txHash:'ef'.repeat(32)}};assert.notEqual((await publicApi('charge-check',publicCheck,origin,true)).status,200);
publicHealth=null;assert.notEqual((await publicApi('charge-check',publicCheck,origin,true)).status,200);
assert.equal((await publicApi('cancel-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,nonce:'0'},origin)).status,200);
publicCfg.chargesEnabled=false;assert.equal((await publicApi('keeper-vaults',{},origin,true)).status,200);assert.equal((await publicApi('keeper-vaults',{},origin,false)).status,404);publicCfg.chargesEnabled=true;
publicHealth={...knownHealth,intent:{...publicIntent,phase:'signed'}};
const publicAssembled=await publicApi('assemble',{ticket:publicOrder.ticket,witness:keeper.witness(publicOrder.txHash)},origin,true);
assert.equal(publicAssembled.status,200);assert.equal(publicVersion,1);
assert.notEqual((await publicApi('charge-check',{...publicCheck,phase:'before-submit'},origin,true)).status,200);
publicHealth={...knownHealth,intent:{...publicIntent,phase:'archived'}};
const archivedCheck=await publicApi('charge-check',{...publicCheck,phase:'before-submit'},origin,true);assert.equal(archivedCheck.status,200);assert.equal(archivedCheck.reservation,'reserved');assert.equal(publicVersion,1);
publicHealth=null;assert.notEqual((await publicApi('charge-check',{...publicCheck,phase:'before-submit'},origin,true)).status,200);
assert.equal(publicVersion,1);
console.log('Future public keeper health READY->exact processing prepared/signed/archived, new work denial, owner exit and read-only bootstrap passed.');

const apiOrder=await api('charge-quote',{wallet:keeper.snapshot(),walletId,shop:shop.id,nonce:'0'},origin,true);assert.equal(apiOrder.status,200);
const checkArgs={ticket:apiOrder.ticket,txHash:apiOrder.txHash,phase:'before-sign'};
const beforeSign=await api('charge-check',checkArgs,origin,true);
assert.equal(beforeSign.status,200);assert.equal(beforeSign.reservation,'unreserved');assert.equal(beforeSign.network,'preprod');
assert.equal(beforeSign.txHash,apiOrder.txHash);assert.equal(beforeSign.nonce,'0');assert.equal(beforeSign.lovelace,'2000000');
assert.deepEqual(beforeSign.sourceVaultRef,apiOrder.sourceVaultRef);assert.equal(beforeSign.recipientAddress,apiOrder.recipientAddress);
assert.equal(beforeSign.revision,revision);assert.equal(beforeSign.observedAtSlot,timing.slotAt(now));
assert.equal(catalogVersion,0);
assert.equal((await api('charge-check',checkArgs,origin,false)).status,404);
assert.equal((await api('charge-check',checkArgs,'https://wrong.invalid',true)).code,'preview-expired');
assert.equal((await api('charge-check',{...checkArgs,ticket:'unknown'},origin,true)).code,'preview-expired');
assert.equal((await api('charge-check',{...checkArgs,txHash:'ff'.repeat(32)},origin,true)).code,'preview-expired');
assert.equal((await api('charge-check',{...checkArgs,phase:'invalid'},origin,true)).code,'bad-request');
assert.equal((await api('charge-check',{...checkArgs,phase:'before-submit'},origin,true)).code,'wallet-state-changed');
simulateConcurrentCatalog=true;
assert.equal((await api('charge-check',checkArgs,origin,true)).code,'wallet-state-changed');assert.equal(catalogVersion,1);catalogVersion=0;
const wrongNonceTicket=String(++ticketId);tickets.set(wrongNonceTicket,{...tickets.get(apiOrder.ticket),nonce:'99'});
assert.equal((await api('charge-check',{...checkArgs,ticket:wrongNonceTicket},origin,true)).code,'wallet-not-due');
const wrongRevisionTicket=String(++ticketId);tickets.set(wrongRevisionTicket,{...tickets.get(apiOrder.ticket),revision:'ef'.repeat(32)});
assert.equal((await api('charge-check',{...checkArgs,ticket:wrongRevisionTicket},origin,true)).code,'wallet-not-due');

const shopStored=catalog.shops[0],originalPrice=shopStored.payOffers[0].lovelace,originalAddress=shopStored.address;
shopStored.payOffers[0].lovelace='2000001';assert.equal((await api('charge-check',checkArgs,origin,true)).code,'price-changed');shopStored.payOffers[0].lovelace=originalPrice;
shopStored.public=false;assert.equal((await api('charge-check',checkArgs,origin,true)).code,'price-changed');shopStored.public=true;
shopStored.address=shop2.address;assert.equal((await api('charge-check',checkArgs,origin,true)).code,'price-changed');shopStored.address=originalAddress;
legacyConflict=true;assert.equal((await api('charge-check',checkArgs,origin,true)).code,'pay-mode-conflict');legacyConflict=false;
config.chargesEnabled=false;assert.equal((await api('charge-check',checkArgs,origin,true)).status,404);config.chargesEnabled=true;
const exactReservation={txHash:apiOrder.txHash,fromTx:oldState.txHash,until:apiOrder.expiresAtSlot,action:'charge',shop:shop.id};
catalog.payWallets[0].pending=exactReservation;
const beforeSubmit=await api('charge-check',{...checkArgs,phase:'before-submit'},origin,true);
assert.equal(beforeSubmit.status,200);assert.equal(beforeSubmit.reservation,'reserved');assert.equal(catalogVersion,0);
shopStored.payOffers[0].lovelace='2000001';
assert.equal((await api('charge-check',{...checkArgs,phase:'before-submit'},origin,true)).code,'price-changed');
assert.equal((await api('assemble',{ticket:apiOrder.ticket,witness:keeper.witness(apiOrder.txHash)},origin,true)).code,'price-changed');
shopStored.payOffers[0].lovelace=originalPrice;
catalog.payWallets[0].pending={...exactReservation,txHash:'ef'.repeat(32)};
assert.equal((await api('charge-check',checkArgs,origin,true)).code,'wallet-state-changed');
delete catalog.payWallets[0].pending;
const beforeExpiry=now;now=timing.timeAt(apiOrder.expiresAtSlot-49);
assert.equal((await api('charge-check',checkArgs,origin,true)).code,'preview-expired');now=beforeExpiry;
outage=true;assert.equal((await api('charge-check',checkArgs,origin,true)).status,503);outage=false;
assert.equal(catalogVersion,0);

const apiCancel=await api('cancel-quote',{wallet:owner.snapshot(),walletId,shop:shop.id,nonce:'0'},origin);assert.equal(apiCancel.status,200);
const outcomes=await Promise.all([api('assemble',{ticket:apiOrder.ticket,witness:keeper.witness(apiOrder.txHash)},origin,true),api('assemble',{ticket:apiCancel.ticket,witness:owner.witness(apiCancel.txHash)},origin)]);
assert.equal(outcomes.filter(x=>x.status===200).length,1);assert.equal(outcomes.filter(x=>x.code==='wallet-state-changed').length,1);assert.equal(catalogVersion,1);
const pendingRecord=catalog.payWallets[0].pending;
const pendingStatus=await api('status',{wallet:owner.snapshot(),walletId,txHash:pendingRecord.txHash,expiresAtSlot:pendingRecord.until},origin);
assert.equal(pendingStatus.state,'pending-confirmation');assert.equal(pendingStatus.confirmed,false);assert.equal(pendingStatus.receipt.state,'pending');assert.equal(pendingStatus.balanceLovelace,'17000000');


const racingCancel=await live.quote('cancel',{wallet:owner.snapshot(),latest:oldState,head:await live.clock(),shop:shop.id,nonce:'0'});
assert.equal(cst.Transaction.fromCbor(racingCancel.summary.unsignedCbor).body().inputs().values().some(i=>String(i.transactionId())===oldState.txHash),true);
await assert.rejects(()=>live.assemble(racingCancel.preview,keeper.witness(racingCancel.preview.txHash)));
await assert.rejects(()=>live.assemble(charge.preview,owner.witness(charge.preview.txHash)));

const charged=await mine(charge,keeper);
assert.equal(charged.body.inputs().values().length,1);assert.equal(charged.body.outputs().length,2);assert.equal(charged.body.outputs()[0].amount().coin(),2000000n);
assert.equal((await account.revenue(record,shop.id)).total,'0'); // not confirmed
height+=7;
assert.notEqual((await api('charge-check',{...checkArgs,phase:'before-submit'},origin,true)).status,200);
await assert.rejects(()=>live.verifyUnspent(oldState));
await assert.rejects(async()=>live.quote('cancel',{wallet:owner.snapshot(),latest:oldState,head:await live.clock(),shop:shop.id,nonce:'0'}));
const chargeRow=history.find(r=>r.tx_hash===charge.summary.txHash);
const realFee=chargeRow.fee;chargeRow.fee='1000001';await assert.rejects(()=>account.access(record,shop.id,owner.identity));chargeRow.fee=realFee;
const merchantOutput=chargeRow.outputs.find(o=>o.payment_addr.bech32===merchant.address);
const recipient=merchantOutput.payment_addr;merchantOutput.payment_addr={bech32:secondMerchant.address};await assert.rejects(()=>account.access(record,shop.id,owner.identity));merchantOutput.payment_addr=recipient;
const amount=merchantOutput.value;merchantOutput.value='1999999';await assert.rejects(()=>account.access(record,shop.id,owner.identity));merchantOutput.value=amount;
const scripts=chargeRow.plutus_contracts;chargeRow.plutus_contracts=[{script_hash:walletPolicy,valid_contract:false}];await assert.rejects(()=>account.access(record,shop.id,owner.identity));chargeRow.plutus_contracts=scripts;
const paid=(await show()).mandates[0];assert.equal(paid.state,'active');assert.equal(paid.paidTier,'sPlus');assert.equal(paid.eligible,true);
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
const recovery=createPayWalletChain({tip,now:()=>now,fetcher,reads,protocolSnapshot,recoveryOnly:true,...pinArgs});
const beforeRecovery=await recovery.observe(walletId);assert.equal(beforeRecovery.latest.txHash,(await latest()).txHash);
await assert.rejects(async()=>recovery.quote('close',{wallet:keeper.snapshot(),latest:beforeRecovery.latest,head:await recovery.clock()}));
await assert.rejects(async()=>recovery.quote('mandate',{wallet:owner.snapshot(),latest:beforeRecovery.latest,head:await recovery.clock(),shop:shop2,offer:shop2.payOffers[0],revision}));
const recoveryQuote=await recovery.quote('close',{wallet:owner.snapshot(),latest:beforeRecovery.latest,head:await recovery.clock()});
assert.equal(recoveryQuote.summary.balanceBeforeLovelace,(await show()).balanceLovelace);
const close=recoveryQuote;await mine(close,owner);height+=7;assert.equal(close.summary.balanceAfterLovelace,'0');assert.equal(BigInt(close.summary.refundLovelace),15000000n-chargeFee-BigInt(close.summary.feeLovelace));
assert.equal((await show()).state,'closed');assert.equal((await account.access(record,shop.id,owner.identity)).length,1);
// Either CAS claimant can win. The simulated direct charge consumes the
// prior input; the competing cancelled ticket (if it won CAS) is conservatively
// pending until its exact TTL+margin and independent absence proof.
const immediatelyClosed=await api('status',{...receiptArgs,wallet:owner.snapshot()},origin);
assert.equal(immediatelyClosed.receipt.state,'confirmed');
now=Math.max(now,timing.timeAt(pendingRecord.until+121));
const closedStatus=await api('status',{...receiptArgs,wallet:owner.snapshot()},origin);
assert.equal(closedStatus.state,'closed');assert.equal(closedStatus.receipt.state,'confirmed');
catalog.payWallets[0].pending={txHash:'cf'.repeat(32),fromTx:close.summary.txHash,action:'close',until:timing.slotAt(now)-121};
const expiredArgs={wallet:owner.snapshot(),walletId,txHash:catalog.payWallets[0].pending.txHash,expiresAtSlot:catalog.payWallets[0].pending.until};
const expiredStatus=await api('status',expiredArgs,origin);assert.equal(expiredStatus.receipt.state,'expired-unconfirmed');
outage=true;assert.equal((await api('status',expiredArgs,origin)).status,503);outage=false;

now=paid.paidUntil+1000;assert.equal((await account.access(record,shop.id,owner.identity)).length,0);
console.log('V3 real local Plutus open/topup/withdraw/mandate/charge/cancel/edit/close, shared balance, retained paid tier, exact fee',String(chargeFee),'passed');

// Exact isolated origin, flags and independent writes/charges.
const {evergreenAutopayScope,payWalletPreviewOrigin,canonicalPreprod}=await import('../core/scripts/autopay-scope.mjs');
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'0',DYAD_AUTOPAY_CATALOG_NAMESPACE:'a'.repeat(32),DYAD_AUTOPAY_ENROLLMENT:'0',DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:payWalletPreviewOrigin,DYAD_PAY_WALLET_V3_UI:'1',DYAD_PAY_WALLET_V3_WRITES:'0',DYAD_PAY_WALLET_V3_CHARGES:'1'};
const ok=evergreenAutopayScope(env,payWalletPreviewOrigin);assert.equal(ok.allowed,true);assert.equal(ok.enrollment,false);assert.equal(ok.walletV3.writesEnabled,false);assert.equal(ok.walletV3.chargesEnabled,true);assert(ok.path.startsWith('dyad-evergreen-pay-wallet-v3-preview/'));
for(const patch of [{VERCEL_ENV:'production'},{DYAD_AUTOPAY_TEST_PERIOD:'1'},{DYAD_AUTOPAY_ENROLLMENT:'1'},{DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:'https://wrong.invalid'},{DYAD_AUTOPAY_CATALOG_NAMESPACE:''},{DYAD_AUTOPAY_RELEASE_MODE:'monthly'}])assert.equal(evergreenAutopayScope({...env,...patch},payWalletPreviewOrigin).allowed,false);
assert.equal(evergreenAutopayScope(env,canonicalPreprod).allowed,false);
assert.equal(evergreenAutopayScope({...env,DYAD_PAY_WALLET_V3_UI:'0'},payWalletPreviewOrigin).walletV3.chargesEnabled,false);
console.log('Independent malicious fee/recipient/amount/invalid Plutus history rejected; stale cancellation race, wrong witnesses, owner recovery without MAC, exact isolated scope checked.');
console.log('Independent API CAS race / legacy mode conflict at quote and assemble / paused cancellation / paused enrollment and keeper auth checks passed.');
console.log('Keeper charge-check phases: authenticated exact ticket/hash/nonce/revision, merchant change/unlist, pending conflict, concurrent catalog, paused/expiry/outage, read-only and reassembly checks passed.');


// Actual request router, not just the inner API: deployment attestation comes
// only from the validated server configuration and authenticated keeper path.
const {createEvergreen,emptyEvergreen}=await import('../core/scripts/evergreen-core.mjs');
const deploymentSha='a1'.repeat(20),fixtureOrigin='https://fixture.invalid';
let writes=0;
const router=(sha,withWallet=true)=>createEvergreen({store:{read:async()=>({state:emptyEvergreen(),version:0}),write:async()=>{writes++;return false;}},
 secret:Buffer.alloc(32,4),chain:{},verifyProof:()=>false,clock:()=>now,
 ...(withWallet?{walletFactory:()=>live,walletConfig:{uiEnabled:true,chargesEnabled:true},walletKeeperAccess:req=>req.headers.get('x-dyad-keeper-token')==='fixture-token',walletDeploymentSha:sha}:{})});
const routeRequest=(token='fixture-token',reqOrigin=fixtureOrigin)=>new Request(fixtureOrigin+'/api/v3/pay-wallet/keeper-vaults',{method:'POST',headers:{'content-type':'application/json',origin:reqOrigin,'x-dyad-keeper-token':token,'x-dyad-v3-deployment-sha':'ff'.repeat(20)},body:'{}'});
const attested=await router(deploymentSha)(routeRequest());assert.equal(attested.status,200);assert.equal(attested.headers.get('x-dyad-v3-deployment-sha'),deploymentSha);
const noToken=await router(deploymentSha)(routeRequest('wrong'));assert.equal(noToken.status,404);assert.equal(noToken.headers.get('x-dyad-v3-deployment-sha'),null);
const wrongOrigin=await router(deploymentSha)(routeRequest('fixture-token','https://wrong.invalid'));assert.equal(wrongOrigin.status,403);assert.equal(wrongOrigin.headers.get('x-dyad-v3-deployment-sha'),null);
for(const sha of [undefined,'bad','f'.repeat(39),'F'.repeat(40)]){const denied=await router(sha)(routeRequest());assert.equal(denied.status,503);assert.equal(denied.headers.get('x-dyad-v3-deployment-sha'),null);}
const productionLike=await router(deploymentSha,false)(routeRequest());assert.equal(productionLike.status,503);assert.equal(productionLike.headers.get('x-dyad-v3-deployment-sha'),null);
assert.equal(writes,0);
console.log('V3 authenticated keeper actual request-router deployment SHA attestation, invalid/missing SHA, wrong token/origin, non-V3 scope denied, no writes.');


// Public V3 maintenance UI closes new V2 enrollment while existing V2 keeper
// directory and distinct old credentials remain usable. The real V1/V2
// cancellation/renewal fixture separately assembles under enrollment closed.
const oldTerms={scheme:'dyad-autopay-member-fee-v2',policy:'66'.repeat(28),periodMs:2592000000,testMode:false};
const maintenanceRouter=createEvergreen({store:{read:async()=>({state:emptyEvergreen(),version:0}),write:async()=>{throw Error('no write');}},
 secret:Buffer.alloc(32,8),chain:{},verifyProof:()=>false,clock:()=>now,
 autopayFactory:()=>({terms:oldTerms}),keeperAccess:req=>req.headers.get('x-dyad-keeper-token')==='old-fixture-token',enrollmentAllowed:()=>true,
 walletFactory:()=>live,walletConfig:{mode:'public',uiEnabled:true,writesEnabled:false,chargesEnabled:false,publicHealthRead:async()=>null},
 walletKeeperAccess:req=>req.headers.get('x-dyad-keeper-token')==='new-fixture-token',walletDeploymentSha:deploymentSha});
const v2Terms=await maintenanceRouter(new Request(fixtureOrigin+'/api/v2/autopay/terms'));assert.equal((await v2Terms.json()).enrollmentOpen,false);
const v3Terms=await maintenanceRouter(new Request(fixtureOrigin+'/api/v3/pay-wallet/terms'));const v3Maintenance=await v3Terms.json();assert.equal(v3Maintenance.uiEnabled,true);assert.equal(v3Maintenance.writesEnabled,false);
const oldDir=token=>new Request(fixtureOrigin+'/api/v2/autopay/keeper-vaults',{method:'POST',headers:{'content-type':'application/json',origin:fixtureOrigin,'x-dyad-keeper-token':token},body:'{}'});
assert.equal((await maintenanceRouter(oldDir('old-fixture-token'))).status,200);
assert.equal((await maintenanceRouter(oldDir('new-fixture-token'))).status,404);
assert.equal((await maintenanceRouter(routeRequest('new-fixture-token'))).status,200);
assert.equal((await maintenanceRouter(routeRequest('old-fixture-token'))).status,404);
console.log('Existing V2 keeper directory remains available under V3 maintenance; separate capabilities, V2 enrollment closed, V3 public writes paused.');

// Direct native owner manual finite stage. Real pinned local Plutus and real
// owner CIP8; simulated signer issuer, catalog and ledger, no network/submit.
const {createNativeManualOwnerApi,nativeManualScope}=await import('../.work/off-chain/scripts/native-manual-owner.mjs');
const {validNativeManualCatalog}=await import('../core/scripts/native-manual-owner-schema.mjs');
const {manualScope,manualQuoteConsentBytes,manualOwnerConsentBytes,manualCanonical,manualAttemptBytes,manualJournalDigest,manualCancelUnreservedBytes,manualOwnerScopeCommitment,nativeManualParent}=await import('../core/scripts/native-manual-owner-wire.mjs');
const {createNativeOwnerTerminal}=await import('../core/scripts/native-owner-terminal.mjs');
const {reviewedPreviewPayWalletPin}=await import('../core/scripts/pay-wallet-v3-pins.mjs');
const signerParser=process.env.DYAD_MANUAL_SIGNER_MODULE?await import(pathToFileURL(process.env.DYAD_MANUAL_SIGNER_MODULE).href):null;
const hh=x=>createHash('sha256').update(x).digest('hex'),pw=wallet('99',['50000000','6000000']),ownerHex=pw.snapshot().changeAddress,pp=reviewedPreviewPayWalletPin,issuer=generateKeyPairSync('ed25519'),sessionBinding=hh('session');
mkdirSync(join(root,'.work'),{recursive:true});const dir=mkdtempSync(join(root,'.work/manual-proof-'));
try{
 copyFileSync(join(root,'gate/dyad-preprod-gate/api/wallet-proof.mjs'),join(dir,'wallet-proof.mjs'));symlinkSync(join(root,'google-src/node_modules'),join(dir,'node_modules'),'dir');const {verifyWalletProof}=await import(pathToFileURL(join(dir,'wallet-proof.mjs')).href);
 const pc=createPayWalletChain({tip,mac,now:()=>now,fetcher,reads,protocolSnapshot,keeperPayment:pp.keeperPayment,expectedPolicy:pp.policy,expectedAddress:pp.scriptAddress}),pa=createPayWalletAccounting({walletChain:pc,mac,now:()=>now});
 let ps={payWallets:[],nativeManualIntents:[]},pv=0,allow=true,currentSigner=true,pt=new Map(),pid=0,unknown=false;
 const pread=async()=>({state:structuredClone(ps),version:pv}),pwrite=async(v,s)=>{if(v!==pv)return false;assert(validNativeManualCatalog(s));ps=structuredClone(s);pv++;if(unknown)throw Error('lost response');return true;};
 const pseal=(_p,c)=>{const t='fixture'+(++pid)+'.'+'a'.repeat(43);pt.set(t,structuredClone(c));return t;},popen=(_p,t,o)=>{const c=pt.get(t);return c?.origin===o&&c.expires>now?structuredClone(c):null;};
 const realTerminal=createNativeOwnerTerminal({now:()=>now,fetcher:async(url,opt={})=>{
  if(url.endsWith('/genesis'))return Response.json([{networkmagic:'1',networkid:'Testnet',systemstart:1654041600}]);
  if(url.endsWith('/tip'))return Response.json([{block_no:height,abs_slot:timing.slotAt(now),block_time:Math.floor(now/1000)}]);
  return fetcher(url,opt);
 }});
 const api=createNativeManualOwnerApi({walletChain:pc,accounting:pa,read:pread,write:pwrite,snapshot:async a=>({network:'preprod',verifiedPreprod:true,address:a,utxos:pw.snapshot().utxos}),seal:pseal,open:popen,verifyProof:verifyWalletProof,verifySigner:async()=>currentSigner,verifyAttemptAttestation:async(x,b)=>verify(null,b,issuer.publicKey,Buffer.from(x.attestation,'hex')),proveTerminal:realTerminal,preparationFence:()=>false,allowedOwnerDigest:hh(ownerHex),authorize:async p=>['status','pending-status','cancel-unreserved'].includes(p)||allow,clock:()=>now});assert(api);
 const namespace='11'.repeat(16),ownerDigest=hh(ownerHex),salt=hh('fixture scope salt'),scopePin={ownerScopeCommitment:manualOwnerScopeCommitment({namespace,ownerDigest,salt})},scope={namespace,path:'dyad-evergreen-pay-wallet-v3-preview/'+namespace+'/catalog-v1.json',walletV3:{mode:'preview',writesEnabled:false,chargesEnabled:false}};
 const env={VERCEL_PROJECT_ID:'prj_EYivUZaVUygMTVNrrihY5OFMLzhj',VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:nativeManualParent,DYAD_NATIVE_MANUAL_OWNER_ENABLED:'1',DYAD_PAY_WALLET_V3_WRITES:'0',DYAD_PAY_WALLET_V3_CHARGES:'0',DYAD_AUTOPAY_ENROLLMENT:'0',DYAD_AUTOPAY_CATALOG_NAMESPACE:namespace,DYAD_NATIVE_MANUAL_OWNER_DIGEST:ownerDigest,DYAD_NATIVE_MANUAL_OWNER_SCOPE_SALT:salt};
 assert.equal(nativeManualScope(env,nativeManualParent,scope),null);assert(nativeManualScope(env,nativeManualParent,scope,scopePin));
 for(const bad of [{...env,VERCEL_ENV:'production'},{...env,DYAD_PAY_WALLET_V3_WRITES:'1'},{...env,DYAD_PAY_WALLET_V3_CHARGES:'1'},{...env,DYAD_AUTOPAY_ENROLLMENT:'1'}])assert.equal(nativeManualScope(bad,nativeManualParent,scope,scopePin),null);
 assert.equal(nativeManualScope(env,'https://immutable-other.vercel.app',scope,scopePin),null);
 async function step(intent){
  const q={owner:ownerHex,sessionBinding,nonce:hh('nonce '+intent.action),issuedAt:now,intent};q.proof=pw.proof(manualQuoteConsentBytes(q));
  allow=false;await assert.rejects(api.quote(q));allow=true;currentSigner=false;await assert.rejects(api.quote(q));currentSigner=true;
  if(intent.action==='open'){const race=await Promise.allSettled([api.quote(q),api.quote(q)]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);var packet=race.find(r=>r.status==='fulfilled').value;}else var packet=await api.quote(q);
  const scope=manualScope(packet),ticketDigest=hh(packet.ticket);
  if(signerParser){const q=await signerParser.manualOwnerQuote(packet,ownerHex);for(const k of Object.keys(scope))assert.equal(q[k],scope[k]);assert.equal(q.ticketDigest,ticketDigest);}
  const base={ticket:packet.ticket,owner:ownerHex,sessionBinding,scope,ticketDigest,reservationId:ticketDigest};
  assert.equal(ps.nativeManualIntents.at(-1).phase,'reserved');assert(validNativeManualCatalog(ps));await assert.rejects(api.quote(q));
  const consent={...base,proof:pw.proof(manualOwnerConsentBytes(base))};await assert.rejects(api.confirm({...consent,proof:{...consent.proof,signature:'aa'}}));
  assert.equal((await api.confirm(consent)).status,'reserved');assert.equal(ps.nativeManualIntents.at(-1).phase,'consented');
  const claim=popen('native-manual-owner-ticket-v1',packet.ticket,nativeManualParent),witness=pw.witness(packet.quote.txHash),signed=await pc.assemble(claim.preview,witness);
  const attempt={...base,consentDigest:hh(manualCanonical(consent.proof)),signedDigest:hh(signed.signedCbor),witnessDigest:hh(witness),attestedAt:now};attempt.journalDigest=manualJournalDigest(attempt);attempt.attestation=sign(null,manualAttemptBytes(attempt),issuer.privateKey).toString('hex');
  await assert.rejects(api.attempt({...attempt,attestation:'00'.repeat(64)}));await assert.rejects(api.attempt({...attempt,journalDigest:hh('wrong journal')}));
  const twice=await Promise.allSettled([api.attempt(attempt),api.attempt(attempt)]);assert.equal(twice.filter(r=>r.status==='fulfilled').length,1);assert.equal(ps.nativeManualIntents.at(-1).phase,'attempted');
  const {attestation,attestedAt,...check}=attempt,oldVersion=pv;assert.equal((await api['attempt-check'](check)).status,'attempted');assert.equal(pv,oldVersion);await assert.rejects(api['attempt-check']({...check,signedDigest:hh('wrong signed')}));
  assert.equal((await api.status({owner:ownerHex,sessionBinding,txHash:scope.hash})).status,'pending');
  await mine({state:{walletId:scope.walletId},preview:claim.preview},pw,pc,pp.policy);height+=7;
  assert.equal((await api.status({owner:ownerHex,sessionBinding:hh('fresh status'),txHash:scope.hash})).status,'confirmed');
  assert(validNativeManualCatalog(ps));return packet.quote;
 }
 const first=await step({action:'open',lovelace:'14000000'});
 const excessive={owner:ownerHex,sessionBinding,nonce:hh('above cap'),issuedAt:now,intent:{action:'topup',walletId:first.walletId,lovelace:'40000000'}};excessive.proof=pw.proof(manualQuoteConsentBytes(excessive));const before=ps.nativeManualIntents.length;await assert.rejects(api.quote(excessive));assert.equal(ps.nativeManualIntents.length,before);
 const top=await step({action:'topup',walletId:first.walletId,lovelace:'2000000'});assert.equal(top.balanceAfterLovelace,'16000000');
 const closed=await step({action:'close',walletId:first.walletId});assert.equal(closed.balanceAfterLovelace,'0');assert(BigInt(closed.refundLovelace)>15000000n);
 assert((await pc.observe(first.walletId)).latest.closed);
 const bad={owner:ownerHex,sessionBinding,nonce:hh('bad'),issuedAt:now,intent:{action:'mandate'}};await assert.rejects(api.quote({...bad,proof:{signature:'aa',key:'aa'}}));
 const {evergreenAutopayScope}=await import('../core/scripts/autopay-scope.mjs');
 const legacyEnv={...env,DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'0',DYAD_AUTOPAY_CATALOG_NAMESPACE:namespace,DYAD_PAY_WALLET_V3_UI:'1'};
 assert(evergreenAutopayScope(legacyEnv,nativeManualParent).allowed);
 assert.equal(evergreenAutopayScope({...legacyEnv,DYAD_PAY_WALLET_V3_WRITES:'1'},'https://immutable-prior.vercel.app').allowed,false);
 // Explicit fresh owner proof cancels only a nonce without any durable
 // quote. Both cancellation and quote compete on the same catalog version.
 const cancelledNonce=hh('request never delivered'),cancelRequest={owner:ownerHex,sessionBinding,nonce:cancelledNonce,issuedAt:now};
 cancelRequest.proof=pw.proof(manualCancelUnreservedBytes(cancelRequest));
 const conflictingQuote={owner:ownerHex,sessionBinding,nonce:cancelledNonce,issuedAt:now,intent:{action:'open',lovelace:'10000000'}};
 conflictingQuote.proof=pw.proof(manualQuoteConsentBytes(conflictingQuote));
 await assert.rejects(api['cancel-unreserved']({...cancelRequest,proof:pw.proof(manualCancelUnreservedBytes({...cancelRequest,nonce:hh('wrong')}))}));
 // Simulate cancellation response loss after durable CAS.
 unknown=true;await assert.rejects(api['cancel-unreserved'](cancelRequest),/unknown/);unknown=false;
 assert.equal((await api['pending-status']({owner:ownerHex,sessionBinding:hh('fresh'),nonce:cancelledNonce})).status,'cancelled-unreserved');
 const cancelledVersion=pv;assert.equal((await api['cancel-unreserved'](cancelRequest)).status,'cancelled-unreserved');assert.equal(pv,cancelledVersion);
 const lateQuote={...conflictingQuote,sessionBinding:hh('new session')};lateQuote.proof=pw.proof(manualQuoteConsentBytes(lateQuote));await assert.rejects(api.quote(lateQuote));
 const raceNonce=hh('simultaneous cancellation'),raceQuote={...conflictingQuote,nonce:raceNonce},raceCancel={...cancelRequest,nonce:raceNonce};raceQuote.proof=pw.proof(manualQuoteConsentBytes(raceQuote));raceCancel.proof=pw.proof(manualCancelUnreservedBytes(raceCancel));
 const raceResults=await Promise.allSettled([api['cancel-unreserved'](raceCancel),api.quote(raceQuote)]);assert.equal(raceResults.filter(x=>x.status==='fulfilled').length,1);
 if(ps.nativeManualIntents.some(x=>x.nonce===raceNonce))throw Error('expected fast cancel fixture to win before chain quote; no synthetic cleanup');
 assert(ps.nativeManualNonceTombstones.some(x=>x.nonce===raceNonce));assert(validNativeManualCatalog(ps));
 const malformedTomb=structuredClone(ps);malformedTomb.nativeManualNonceTombstones.push({...malformedTomb.nativeManualNonceTombstones[0]});assert(!validNativeManualCatalog(malformedTomb));
 const capState=structuredClone(ps);capState.nativeManualNonceTombstones=Array.from({length:64},(_,i)=>({...ps.nativeManualNonceTombstones[0],nonce:hh('cap '+i)}));assert(validNativeManualCatalog(capState));capState.nativeManualNonceTombstones.push({...capState.nativeManualNonceTombstones[0],nonce:hh('overflow')});assert(!validNativeManualCatalog(capState));
 const lost={owner:ownerHex,sessionBinding,nonce:hh('lost response'),issuedAt:now,intent:{action:'open',lovelace:'10000000'}};lost.proof=pw.proof(manualQuoteConsentBytes(lost));
 unknown=true;await assert.rejects(api.quote(lost),/unknown/);unknown=false;
 const lostRow=ps.nativeManualIntents.at(-1);const cannotCancel={...cancelRequest,nonce:lost.nonce};cannotCancel.proof=pw.proof(manualCancelUnreservedBytes(cannotCancel));await assert.rejects(api['cancel-unreserved'](cannotCancel));assert.equal(lostRow.phase,'reserved');assert(validNativeManualCatalog(ps));
 await assert.rejects(api.quote(lost));
 const noHash={owner:ownerHex,sessionBinding:hh('fresh status'),nonce:lost.nonce},vBefore=pv;
 allow=false;const discovered=await api['pending-status'](noHash);assert.equal(discovered.txHash,lostRow.scope.hash);assert.equal(discovered.status,'pending');assert.equal(pv,vBefore);
 assert.equal((await api['pending-status']({...noHash,nonce:hh('absent')})).status,'unknown');currentSigner=false;await assert.rejects(api['pending-status'](noHash));currentSigner=true;allow=true;
 const corrupt=structuredClone(ps);corrupt.payWallets=corrupt.payWallets.filter(r=>r.walletId!==lostRow.scope.walletId);assert(!validNativeManualCatalog(corrupt));
 now+=300000;const unresolved=await api.status({owner:ownerHex,sessionBinding:hh('fresh reconnect'),txHash:lostRow.scope.hash});assert.equal(unresolved.status,'pending');assert.equal(ps.nativeManualIntents.at(-1).phase,'reserved');
 const newQuote={...lost,nonce:hh('not allowed while sticky'),issuedAt:now};newQuote.proof=pw.proof(manualQuoteConsentBytes(newQuote));await assert.rejects(api.quote(newQuote));
 console.log('PASS explicit fresh owner no-row cancellation tombstone, lost response, cross-session late quote, atomic race, malformed and cap, existing quote never cancelled.');
 console.log('PASS manual unknown committed reserve withholds quote, exact new request denied; missing source evidence after TTL remains sticky, corrupted old-writer linkage fails, noncanonical historical stage origin denied.');
 if(signerParser)console.log('PASS exact real parent open/topup/close packet parsed by independent signer module; quote/body/ticket digests match.');
 console.log('PASS direct native manual owner actual pinned local Plutus open/topup/close+refund; real owner CIP8 before quote & final review, atomic existing catalog+Pay reserve, one-use consent/attempt CAS, actual independent confirmed source/terminal, wrong issuer/current signer/paused/scope/unsupported action denial. No real funds.');
}finally{rmSync(dir,{recursive:true,force:true});}
