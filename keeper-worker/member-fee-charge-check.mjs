// Exact generated keeper worker + real Mesh local Plutus charge evaluation.
// Every provider response and submission is a deterministic local mock.
import assert from 'node:assert/strict';
import {generateKeyPairSync,createHmac,sign} from 'node:crypto';
import {blake2b} from '../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,TxBuilder} from '../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createAutopayChain,decodeVault,memberFeeScheme,periodNormal} from '../website/.work/off-chain/scripts/autopay-chain.mjs';
import {keeperKey,createPreprodKeeper} from './generated/ledger.mjs';
import {normalPolicy} from './policy-scope.mjs';
const timing=new TxBuilder({network:'preprod',evaluator:null});
const address=id=>cst.serializeAddress({pubKeyHash:id.payment,stakeCredentialHash:id.stake},0);
function wallet(id,coins,dedicated=false){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({type:'spki',format:'der'}).subarray(-32),payment=Buffer.from(blake2b(raw,{dkLen:28})).toString('hex');
 const identity={payment,stake:dedicated?payment:id.repeat(28)},changeAddress=address(identity);
 const utxos=coins.map((quantity,outputIndex)=>({input:{txHash:id.repeat(32),outputIndex},output:{address:changeAddress,amount:[{unit:'lovelace',quantity}]}}));
 const snapshot={networkId:0,changeAddress:'00'+identity.payment+identity.stake,utxos:utxos.map(({input,output})=>cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},{address:output.address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor())};
 const witness=hash=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(hash,'hex'),privateKey).toString('hex');
 return {identity,utxos,snapshot,witness,...(dedicated?{key:keeperKey(privateKey.export({format:'pem',type:'pkcs8'}))}:{})};
}
const member=wallet('11',['90000000','7000000']),keeper=wallet('22',['5000000'],true),merchant=wallet('33',['20000000','6000000']);
const wallets=[member,keeper,merchant];const rowsFor=a=>wallets.find(x=>x.utxos[0].output.address===a)?.utxos??[];
const reads={utxos:async addresses=>new Map(addresses.map(a=>[a,rowsFor(a)]))};
let now=timing.timeAt(142499187),height=2000,collateralDepth=10,submitted=[];
const tip=async()=>({epoch:333,slot:timing.slotAt(now),height,blockTime:now/1000});
const protocolWire={epoch_no:333,min_fee_a:44,min_fee_b:155381,coins_per_utxo_size:4310,max_tx_size:16384,max_val_size:5000,max_block_size:98304,max_bh_size:1100,key_deposit:2000000,pool_deposit:500000000,decentralisation:0,min_pool_cost:'340000000',price_mem:0.0577,price_step:0.0000721,max_tx_ex_mem:'16500000',max_tx_ex_steps:'10000000000',max_block_ex_mem:'80000000',max_block_ex_steps:'40000000000',collateral_percent:150,max_collateral_inputs:3,min_fee_ref_script_cost_per_byte:15,cost_models:{PlutusV1:DEFAULT_V1_COST_MODEL_LIST,PlutusV2:DEFAULT_V2_COST_MODEL_LIST,PlutusV3:DEFAULT_V3_COST_MODEL_LIST}};
const protocolSnapshot=async()=>({params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]});
const history=[];
const collateralRow=()=>({tx_hash:keeper.utxos[0].input.txHash,block_height:height-collateralDepth,absolute_slot:timing.slotAt(now)-100,plutus_contracts:[],outputs:[{tx_index:0,payment_addr:{bech32:keeper.key.address},value:'5000000',asset_list:[],inline_datum:null,datum_hash:null,reference_script:null}]});
const fetcher=async(url,opt={})=>{
 if(url.endsWith('/tip')){const h=await tip();return Response.json([{abs_slot:h.slot,block_no:h.height,epoch_no:h.epoch,block_time:h.blockTime}]);}
 if(url.includes('/epoch_params?'))return Response.json([protocolWire]);
 if(url.endsWith('/address_info')){const {_addresses}=JSON.parse(opt.body);return Response.json(_addresses.map(a=>{const utxos=rowsFor(a);return {address:a,balance:String(utxos.reduce((sum,u)=>sum+BigInt(u.output.amount[0].quantity),0n)),script_address:false,utxo_set:utxos.map(u=>({tx_hash:u.input.txHash,tx_index:u.input.outputIndex,value:u.output.amount[0].quantity,asset_list:[]}))};}));}
 if(url.includes('asset_txs?')){const q=new URL(url),p=q.searchParams.get('_asset_policy'),n=q.searchParams.get('_asset_name');return Response.json(history.filter(r=>r.assets_minted.some(a=>a.policy_id===p&&a.asset_name===n)||r.outputs.some(o=>o.asset_list.some(a=>a.policy_id===p&&a.asset_name===n))).map(r=>({tx_hash:r.tx_hash})).reverse());}
 if(url.endsWith('/tx_info')){const {_tx_hashes}=JSON.parse(opt.body);return Response.json([...history,collateralRow()].filter(r=>_tx_hashes.includes(r.tx_hash)));}
 if(url.endsWith('/utxo_info')){const {_utxo_refs}=JSON.parse(opt.body);return Response.json(_utxo_refs.map(r=>{const [tx_hash,i]=r.split('#'),tx_index=Number(i);return {tx_hash,tx_index,is_spent:history.some(x=>x.inputs.some(y=>y.tx_hash===tx_hash&&y.tx_index===tx_index))};}));}
 if(url.endsWith('/submittx')){const hex=opt.body.toString('hex');submitted.push(hex);return Response.json(String(cst.Transaction.fromCbor(hex).getId()));}
 throw Error('unexpected mock provider route');
};
const live=createAutopayChain({period:periodNormal,version:memberFeeScheme,tip,now:()=>now,fetcher,reads,protocolSnapshot,mac:(purpose,data)=>createHmac('sha256',Buffer.alloc(32,15)).update(purpose).update(data).digest()});
assert.equal(live.terms.policy,normalPolicy);
const shop={id:'ab'.repeat(16),address:merchant.snapshot.changeAddress,public:true,payOffers:[{id:'sPlus',lovelace:'2000000'}]};
const open=await live.quote('open',{wallet:member.snapshot,offer:shop.payOffers[0],shop,cycles:2,head:await live.clock()});
const opened=await live.assemble(open.preview,member.witness(open.preview.txHash)),body=cst.Transaction.fromCbor(opened.signedCbor).body(),id=open.state.vaultId,unit=normalPolicy+id;
history.push({tx_hash:opened.txHash,fee:String(body.fee()),block_height:height,absolute_slot:timing.slotAt(now),inputs:body.inputs().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())})),outputs:body.outputs().map((o,i)=>({tx_index:i,payment_addr:{bech32:o.toCore().address},value:String(o.amount().coin()),inline_datum:o.datum()?.asInlineData()?{bytes:o.datum().asInlineData().toCbor()}:null,reference_script:null,asset_list:o.amount().multiasset()?.has(unit)?[{policy_id:normalPolicy,asset_name:id,quantity:'1'}]:[]})),assets_minted:[{policy_id:normalPolicy,asset_name:id,quantity:'1'}],plutus_contracts:[{script_hash:normalPolicy,valid_contract:true}]});
height+=7;now=open.state.firstDue+1000;
const runner=createPreprodKeeper({key:keeper.key,period:periodNormal,fetcher,now:()=>now});
assert.equal(runner.chain.terms.policy,normalPolicy);assert.equal(runner.chain.terms.scheme,'dyad-autopay-member-fee-v2');assert.equal(await runner.funded(),true);collateralDepth=5;assert.equal(await runner.funded(),false);collateralDepth=10;
const head=await runner.chain.clock(),latest=(await runner.chain.observe(id,head)).latest;
const prepared=await runner.prepare({vaultId:id},latest,head);
const signed=cst.Transaction.fromCbor(prepared.signedCbor).body(),fee=signed.fee();
assert.equal(signed.inputs().values().length,1);assert.equal(String(signed.inputs().values()[0].transactionId()),latest.utxo.input.txHash);assert.equal(signed.collateral().values().length,1);assert.equal(String(signed.collateral().values()[0].transactionId()),keeper.utxos[0].input.txHash);assert.equal(signed.outputs().length,2);assert.equal(signed.outputs()[0].amount().coin(),2_000_000n);assert.equal(signed.outputs()[1].amount().coin(),9_000_000n-fee);assert.equal(decodeVault(signed.outputs()[1].datum().asInlineData().toCbor(),periodNormal,memberFeeScheme).feeRemaining,String(2_000_000n-fee));
assert.equal(String(fee),prepared.feeLovelace);assert.ok(fee<=1_000_000n);assert.ok(signed.totalCollateral()<=2_000_000n);assert.equal(signed.collateralReturn().toCore().address,keeper.key.address);
assert.equal(await runner.submit(prepared.signedCbor,prepared.txHash),prepared.txHash);assert.deepEqual(submitted,[prepared.signedCbor]);
console.log('generated worker member-fee normal policy PASS: exact one confirmed collateral, real local Plutus charge, fee',String(fee),'paid by vault, merchant receives full 2tADA, mocked submission only');
