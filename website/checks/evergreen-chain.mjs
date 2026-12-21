import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {generateKeyPairSync,sign} from 'node:crypto';
import {evergreenChain} from '../.work/evergreen-chain.mjs';
import {tiers,version,walletIdentity} from '../core/scripts/evergreen-policy.mjs';

const require=createRequire(new URL('../../off-chain/package.json',import.meta.url));
const {cst}=require('@meshsdk/core');
const {Serialization}=require('@cardano-sdk/core');
const {blake2b}=require('@noble/hashes/blake2b');
const cbor=require('cbor');
const merchantPayment='11'.repeat(28),merchantStake='22'.repeat(28),memberStake='33'.repeat(28);
const {privateKey,publicKey}=generateKeyPairSync('ed25519');
const vkey=publicKey.export({type:'spki',format:'der'}).subarray(-32);
const memberPayment=Buffer.from(blake2b(vkey,{dkLen:28})).toString('hex');
const base='00'+memberPayment+memberStake;
const ordinary=cst.serializeAddress({pubKeyHash:memberPayment,stakeCredentialHash:memberStake},0);
const hybrid=cst.serializeAddress({pubKeyHash:memberPayment,stakeCredentialHash:merchantStake},0);
const stake=cst.keyHashToRewardAddress(merchantStake,0);
const now=1760000000;
const oldHash='45'.repeat(32),blockHash='56'.repeat(32),certHash='7a'.repeat(32);
const pool='pool1'+'q'.repeat(51);
const row=(hash,value,address)=>({tx_hash:hash,tx_index:0,value:String(value),address,asset_list:[],is_spent:false});
const funding=row(oldHash,300000000,ordinary);
const cborInput=cbor.encode([[Buffer.from(oldHash,'hex'),0],[Buffer.from(base,'hex'),300000000]]).toString('hex');
let head={block_no:1000,epoch_no:10,abs_slot:500000,block_time:now,hash:blockHash};
let live=[],transactions=new Map(),activeStake='1000000000',activeReadable=true,historyMode='current';
const record=(hash,block,epoch,created)=>({tx_hash:hash,block_height:block,epoch_no:epoch,block_hash:blockHash,tx_timestamp:created,
  inputs:[{...funding,payment_addr:{bech32:ordinary}}],outputs:[],collateral_inputs:[],plutus_contracts:[]});
const protocol={epoch_no:10,min_fee_a:44,min_fee_b:155381,coins_per_utxo_size:4310,max_tx_size:16384,max_val_size:5000,
  max_block_size:90112,max_bh_size:1100,key_deposit:'2000000',pool_deposit:'500000000',min_pool_cost:'170000000',
  decentralisation:0,price_mem:0.0577,price_step:0.0000721,max_tx_ex_mem:14000000,max_tx_ex_steps:10000000000,
  max_block_ex_mem:62000000,max_block_ex_steps:20000000000,collateral_percent:150,max_collateral_inputs:3,
  min_fee_ref_script_cost_per_byte:15};
const provider=async(url,init)=>{
  assert.match(url,/^https:\/\/preprod\.koios\.rest\/api\/v1\//);
  const path=new URL(url).pathname.split('/').at(-1);
  const input=init?.body?JSON.parse(init.body):null;
  if(path==='tip')return Response.json([head]);
  if(path==='epoch_params')return Response.json([{...protocol,epoch_no:head.epoch_no}]);
  if(path==='address_info'){
    return Response.json(input._addresses.map(address=>{
      const utxo_set=address===ordinary?[funding]:address===hybrid?live:[];
      return {address,script_address:false,balance:String(utxo_set.reduce((sum,u)=>sum+BigInt(u.value),0n)),utxo_set};
    }));
  }
  if(path==='address_utxos')return Response.json(live);
  if(path==='tx_info')return Response.json(input._tx_hashes.map(h=>transactions.get(h)).filter(Boolean));
  if(path==='account_info')return Response.json([{stake_address:stake,status:'registered',delegated_pool:pool}]);
  if(path==='account_updates')return Response.json([{stake_address:stake,updates:[{action_type:'delegation_pool',tx_hash:certHash,absolute_slot:50}]}]);
  if(path==='account_history'){
    assert.deepEqual(input,{_stake_addresses:[stake],_epoch_no:head.epoch_no});
    if(!activeReadable)return new Response(null,{status:503});
    if(historyMode==='empty')return Response.json([]);
    const prior={epoch_no:head.epoch_no-1,pool_id:pool,active_stake:'999999999999'};
    const current={epoch_no:head.epoch_no,pool_id:pool,active_stake:activeStake};
    const history=historyMode==='prior'?[prior]:historyMode==='duplicate'?[current,current]:[prior,current];
    return Response.json([{stake_address:historyMode==='other-account'?'stake_test1other':stake,history}]);
  }
  if(path==='pool_history'){
    assert.equal(new URL(url).searchParams.get('_pool_bech32'),pool);
    return Response.json(Array.from({length:6},(_,i)=>({epoch_no:head.epoch_no-2-i,active_stake:'1000000000',deleg_rewards:i===0?'0':'1000000'})));
  }
  if(path==='epoch_info')return Response.json([{epoch_no:head.epoch_no-1,start_time:now-432100,end_time:now-100}]);
  if(path==='blocks')return Response.json([{epoch_no:head.epoch_no,block_height:950,hash:blockHash}]);
  throw Error('Unexpected chain query '+path);
};
const chain=evergreenChain(provider,()=>now*1000);
const owner={payment:merchantPayment,stake:merchantStake};
const wallet={networkId:0,changeAddress:base,utxos:[cborInput]};
const member=walletIdentity(base);
const asWitness=hash=>cbor.encode(new Map([[0,[[vkey,sign(null,Buffer.from(hash,'hex'),privateKey)]]]])).toString('hex');

const cert=record(certHash,920,8,now-1200);
cert.inputs[0].payment_addr.bech32=cst.serializeAddress({pubKeyHash:merchantPayment,stakeCredentialHash:merchantStake},0);
cert.certificates=[{type:'pool_delegation',info:{stake_address:stake,pool_id_bech32:pool}}];
transactions.set(certHash,cert);
assert.equal(await chain.verifyMerchant(owner),true);
assert.equal(await chain.verifyMerchant({...owner,payment:'66'.repeat(28)}),false);

for (const tier of tiers) {
  const quote=await chain.join(wallet,owner,tier);
  const tx=Serialization.Transaction.fromCbor(quote.unsignedCbor);
  assert.equal(tx.getId(),quote.txHash);
  assert.equal(tx.body().outputs()[quote.outputIndex].address().toBech32(),hybrid);
  assert.equal(String(tx.body().outputs()[quote.outputIndex].amount().coin()),tier.lovelace);
  const signed=await chain.assemble(quote,asWitness(quote.txHash));
  assert.equal(Serialization.Transaction.fromCbor(signed.signedCbor).getId(),quote.txHash);
  // Fixture ledger enrollment is still separate from actual testnet confirmation.
  const out={...row(quote.txHash,tier.lovelace,hybrid),tx_index:quote.outputIndex};
  live=[out];
  const proof=record(quote.txHash,905,8,now-432600);
  proof.metadata={674:{msg:[version,'preprod',merchantPayment,merchantStake,tier.id]}};
  proof.outputs=[{...out,payment_addr:{bech32:hybrid}}];
  transactions.set(quote.txHash,proof);
  const observed=await chain.observe(owner,member);
  assert.equal(observed.activeEpoch,10);
  assert.equal(observed.positions.length,1);
  assert.equal(observed.positions[0].tier,tier.id);
  assert.equal(observed.activeStake,activeStake);
  assert.deepEqual(observed.rewardWindow,{startMs:(now-100)*1000,endMs:(now+431900)*1000,observedMs:now*1000});
  assert.equal(observed.positions[0].confirmed,true);
  const withRates=(await chain.observeMany([owner],member)).get(owner.payment);
  assert.equal(withRates.activePoolRate.sampleCount,6);
  assert.equal(withRates.activePoolRate.annualRate,withRates.currentPoolRate.annualRate);
  for (const mode of ['empty','prior','duplicate','other-account']) {
    historyMode=mode;
    const pending=await chain.observe(owner,member);
    assert.equal(pending.activeEpoch,undefined,mode);
    assert.equal(pending.positions.length,1,mode);
  }
  historyMode='current';
  proof.epoch_no=9;
  assert.equal((await chain.observe(owner,member)).activeEpoch,undefined);
  proof.epoch_no=8;
  activeReadable=false;
  assert.equal((await chain.observe(owner,member)).activeEpoch,undefined);
  activeReadable=true;
  const exit=await chain.exit(wallet,quote.txHash,quote.outputIndex);
  const outbound=Serialization.Transaction.fromCbor(exit.unsignedCbor);
  assert.equal(outbound.body().inputs().values().length,1);
  assert.equal(outbound.body().inputs().values()[0].transactionId(),quote.txHash);
  assert(outbound.body().outputs().every(o=>o.address().toBech32()===ordinary));
  assert.equal((await chain.assemble(exit,asWitness(exit.txHash))).txHash,exit.txHash);
  live=[];
  assert.equal((await chain.observe(owner,member)).positions.length,0);
  await assert.rejects(chain.exit(wallet,quote.txHash,quote.outputIndex),{code:'no-stake'});
}
console.log('Evergreen builder fixtures: three amounts, dual credentials, valid member witness, real-snapshot evidence guard and unilateral exit.');
