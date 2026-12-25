// Offline real Mesh Plutus evaluation with synthetic Ed25519 witnesses and
// an in-memory ledger/index. Never calls a network provider or submit endpoint.
import assert from 'node:assert/strict';
import {createSmartWalletRecovery,recoveryReadOnlyFetch} from '../keeper/pay-wallet-v3-recovery.mjs';
import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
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
  return {identity,address,snapshot,witness:h=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(h,'hex'),privateKey).toString('hex')};
}
const owner=wallet('11',['50000000','5000000']),keeper=wallet('22',['5000000']),merchant=wallet('33',[]),secondMerchant=wallet('44',[]);
const reads={utxos:async addresses=>new Map(addresses.map(a=>[a,[...ledger.values()].filter(u=>u.output.address===a)]))};
const mac=(purpose,data)=>createHmac('sha256',Buffer.alloc(32,15)).update(purpose).update(data).digest();
let now=timing.timeAt(142499187),height=1000,outage=false;
const tip=async()=>({slot:timing.slotAt(now),height,epoch:333,blockTime:now/1000});
const protocolSnapshot=async()=>({params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]});
let recoveryOnlyTest=false,invalidOpening=false,missingCurrent=false,wrongCollateral=false;
const fetcher=async(url,opts={})=>{
 if(outage)return Response.json([],{status:503});
 assert(url.startsWith('https://preprod.koios.rest/api/v1/'));
 if(url.endsWith('/tip'))return Response.json([{abs_slot:timing.slotAt(now),block_no:height,epoch_no:333,block_time:now/1000,hash:'a'.repeat(64)}]);
 if(url.includes('asset_txs?')){
  assert.equal(recoveryOnlyTest,false,'Standalone recovery must not use full history');
  const q=new URL(url).searchParams,name=q.get('_asset_name'),policy=q.get('_asset_policy'),includes=x=>x.asset_name===name&&x.policy_id===policy;
  const events=history.filter(r=>r.assets_minted.some(includes)||r.outputs.some(o=>o.asset_list.some(includes))).map(r=>({tx_hash:r.tx_hash})).reverse();
  return Response.json(events.slice(Number(q.get('offset')),Number(q.get('offset'))+Number(q.get('limit'))));
 }
 const input=JSON.parse(opts.body);
 if(url.endsWith('asset_utxos')){
  assert.equal(input._extended,true);const [[policy,name]]=input._asset_list;
  if(missingCurrent)return Response.json([]);
  const rows=[];for(const u of ledger.values()){
   if(!u.output.amount.some(a=>a.unit===policy+name))continue;
   const event=history.find(r=>r.tx_hash===u.input.txHash),out=event.outputs.find(o=>o.tx_index===u.input.outputIndex);
   rows.push({...out,tx_hash:u.input.txHash,block_height:event.block_height,absolute_slot:event.absolute_slot,block_time:event.absolute_slot});
  }return Response.json(rows);
 }
 if(url.endsWith('utxo_info')){const [r]=input._utxo_refs,[h,i]=r.split('#');const event=history.find(x=>x.tx_hash===h),out=event?.outputs.find(x=>x.tx_index===Number(i));return Response.json([{...out,tx_hash:h,tx_index:Number(i),is_spent:!ledger.has(r),block_height:event?.block_height,absolute_slot:event?.absolute_slot}]);}
 if(url.endsWith('address_info')){
   return Response.json(input._addresses.map(address=>{const utxos=[...ledger.values()].filter(u=>u.output.address===address&&u.output.amount.length===1),rows=utxos.map(u=>({tx_hash:u.input.txHash,tx_index:u.input.outputIndex,value:wrongCollateral?'1':u.output.amount[0].quantity,asset_list:[],datum_hash:null,inline_datum:null,reference_script:null}));return {address,script_address:false,balance:String(rows.reduce((n,x)=>n+BigInt(x.value),0n)),utxo_set:rows};}));
 }
 assert(url.endsWith('tx_info'));return Response.json(history.filter(r=>input._tx_hashes.includes(r.tx_hash)).map(r=>invalidOpening&&r.assets_minted?.some(x=>x.quantity==='1')?{...r,plutus_contracts:[{script_hash:r.plutus_contracts[0].script_hash,valid_contract:false}]}:r));
};
const pin=payWalletPolicyFor(keeper.identity.payment),walletPolicy=pin.policy;
const live=createPayWalletChain({tip,mac,now:()=>now,fetcher,reads,protocolSnapshot,keeperPayment:keeper.identity.payment,expectedPolicy:pin.policy,expectedAddress:pin.scriptAddress});
assert.equal(live.terms.policy,walletPolicy);
const shop={id:'ab'.repeat(16),address:merchant.snapshot().changeAddress,public:true,name:'Fixture A',payOffers:[{id:'sPlus',lovelace:'2000000'},{id:'sPro',lovelace:'3000000'}]};
const shop2={id:'cd'.repeat(16),address:secondMerchant.snapshot().changeAddress,public:true,name:'Fixture B',payOffers:[{id:'sPlus',lovelace:'2000000'}]};
const revision='34'.repeat(32);
async function mine(packet,signer){
 const signed=await live.assemble(packet.preview,signer.witness(packet.preview.txHash)),tx=cst.Transaction.fromCbor(signed.signedCbor),body=tx.body();
 assert.equal(String(tx.getId()),signed.txHash);assert.equal(tx.isValid(),true);
 const unit=walletPolicy+packet.state.walletId;
 const inputs=body.inputs().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())}));
 for(const i of inputs)assert(ledger.delete(ref(i.tx_hash,i.tx_index)),'double spend fixture');
 const outs=body.outputs().map((o,i)=>{
  const asset=o.amount().multiasset()?.get(unit),value=String(o.amount().coin()),address=o.toCore().address,datum=o.datum()?.asInlineData()?.toCbor();
  ledger.set(ref(signed.txHash,i),{input:{txHash:signed.txHash,outputIndex:i},output:{address,amount:[{unit:'lovelace',quantity:value},...(asset?[{unit,quantity:String(asset)}]:[])],...(datum?{plutusData:datum}:{})}});
  return {tx_index:i,payment_addr:{bech32:address},value,asset_list:asset?[{policy_id:walletPolicy,asset_name:packet.state.walletId,quantity:String(asset)}]:[],inline_datum:datum?{bytes:datum}:null,reference_script:null};
 });
 const minted=body.mint()?.get(unit);
 history.push({tx_hash:signed.txHash,absolute_slot:timing.slotAt(now),block_height:height,fee:String(body.fee()),inputs,outputs:outs,
  assets_minted:minted?[{policy_id:walletPolicy,asset_name:packet.state.walletId,quantity:String(minted)}]:[],plutus_contracts:[{script_hash:walletPolicy,valid_contract:true}]});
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
const add=await ownerStep('mandate',{shop,offer:shop.payOffers[0],revision});
assert.equal(add.summary.nonce,'0');assert.equal((await account.access(record,shop.id,owner.identity)).length,0);
assert.equal(await account.blocksLegacy(record,shop.id,owner.identity),true);
assert.equal((await account.revenue(record,shop.id)).total,'0');
await assert.rejects(async()=>live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-not-due');
now=add.summary.nextDue+1000;
await assert.rejects(async()=>live.quote('charge',{wallet:owner.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'}),e=>e.code==='wallet-keeper');
const charge=await live.quote('charge',{wallet:keeper.snapshot(),latest:await latest(),head:await live.clock(),shop:shop.id,nonce:'0'});
const chargeFee=BigInt(charge.summary.feeLovelace);
const charged=await mine(charge,keeper);
assert.equal(charged.body.inputs().values().length,1);assert.equal(charged.body.outputs().length,2);assert.equal(charged.body.outputs()[0].amount().coin(),2000000n);
assert.equal((await account.revenue(record,shop.id)).total,'0'); // not confirmed
height+=7;const paid=(await show()).mandates[0];assert.equal(paid.state,'active');assert.equal(paid.paidTier,'sPlus');assert.equal(paid.eligible,true);
assert.equal((await account.revenue(record,shop.id)).total,'2000000');
assert.equal((await show()).balanceLovelace,String(15000000n-chargeFee));
assert.equal(keeper.snapshot().utxos.length,1);

const receipt={version:1,network:'preprod',scheme:'dyad-pay-wallet-v3',policy:walletPolicy,scriptAddress:pin.scriptAddress,keeperPayment:keeper.identity.payment,walletId,openTxHash:open.summary.txHash};
const safe=recoveryReadOnlyFetch(async()=>{throw Error('provider must not be called');});
for(const [url,opts] of [['https://preprod.koios.rest/api/v1/submittx',{method:'POST'}],['https://mainnet.koios.rest/api/v1/tip',{}],['https://evil.invalid/api/v1/tip',{}],['https://preprod.koios.rest/api/v1/tip?url=bogus',{}]])await assert.rejects(()=>safe(url,opts),/recovery-read-only/);
assert.throws(()=>createSmartWalletRecovery({...receipt,policy:'0'.repeat(56)},{fetcher}),/recovery-policy/);
assert.throws(()=>createSmartWalletRecovery({...receipt,network:'mainnet'},{fetcher}),/recovery-receipt/);
const recovery=createSmartWalletRecovery(receipt,{fetcher,now:()=>now,protocolSnapshot});
recoveryOnlyTest=true;
await assert.rejects(()=>recovery.quote(keeper.snapshot()),/recovery-holder/);
missingCurrent=true;await assert.rejects(()=>recovery.quote(owner.snapshot()));missingCurrent=false;
invalidOpening=true;await assert.rejects(()=>recovery.quote(owner.snapshot()));invalidOpening=false;
const packet=await recovery.quote(owner.snapshot());
assert.equal(BigInt(packet.summary.refundLovelace),15000000n-chargeFee-BigInt(packet.summary.feeLovelace));
assert.equal(packet.summary.collateralReturnAddress,owner.address);
await assert.rejects(()=>recovery.assemble(packet,keeper.witness(packet.preview.txHash)));
for(const patch of [{refundLovelace:'1'},{feeLovelace:'1'},{collateralInputLovelace:'1'},{collateralReturnAddress:keeper.address},{unsignedCbor:charge.summary.unsignedCbor}])await assert.rejects(()=>recovery.assemble({...packet,summary:{...packet.summary,...patch}},owner.witness(packet.preview.txHash)));
wrongCollateral=true;await assert.rejects(()=>recovery.assemble(packet,owner.witness(packet.preview.txHash)));wrongCollateral=false;
const assembled=await recovery.assemble(packet,owner.witness(packet.preview.txHash));
const body=cst.Transaction.fromCbor(assembled.signedCbor).body();
assert.equal(body.outputs().length,1);assert.equal(body.outputs()[0].toCore().address,owner.address);assert.equal(body.mint().get(walletPolicy+walletId),-1n);
assert.equal(assembled.refundLovelace,packet.summary.refundLovelace);
const original=await latest().catch(()=>null);assert.equal(original,null); // Full history forbidden in recovery-only test transport.
// An exact state spend by a competing transaction invalidates the stale recovery.
const priorRef=body.inputs().values()[0],key=String(priorRef.transactionId())+'#'+String(priorRef.index());
const removed=ledger.get(key);ledger.delete(key);await assert.rejects(()=>recovery.assemble(packet,owner.witness(packet.preview.txHash)));ledger.set(key,removed);
now+=120000;await assert.rejects(()=>recovery.assemble(packet,owner.witness(packet.preview.txHash)),/recovery-expired/);
console.log('Independent standalone V3 recovery, direct NFT query, original signer and payout, exact fee/collateral, no MAC/full history/submit, wrong wallet/policy/opening/amount/spent/expiry failures passed.');
