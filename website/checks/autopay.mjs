import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {blake2b} from '../../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,deserializeDatum,TxBuilder}
  from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createPreprodKeeper,keeperKey} from '../keeper/preprod.mjs';
import {createRecovery} from '../keeper/recovery.mjs';
import {initialJournal,runCycle} from '../keeper/runner.mjs';
import {createEvergreen,emptyEvergreen} from '../core/scripts/evergreen-core.mjs';
import {createAutopayChain,periodNormal,periodTest,vaultIdFor} from '../.work/off-chain/scripts/autopay-chain.mjs';

const origin='https://autopay-fixture.invalid';
const timing=new TxBuilder({network:'preprod',evaluator:null});
const address=({payment,stake})=>cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:stake},0);
const hash=value=>Buffer.from(blake2b(value,{dkLen:28})).toString('hex');

function syntheticWallet(seed,dedicated=false) {
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
  const payment=hash(raw);
  const identity={payment,stake:dedicated?payment:seed.repeat(28)};
  const changeAddress=address(identity);
  const utxos=[['44','90000000'],['55','7000000']].map(([input,coin],outputIndex)=>({
    input:{txHash:(seed+input).repeat(16),outputIndex},
    output:{address:changeAddress,amount:[{unit:'lovelace',quantity:coin}]}
  }));
  const snapshot={
    networkId:0,changeAddress:'00'+identity.payment+identity.stake,
    utxos:utxos.map(({input,output})=>
      cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},
        {address:output.address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor())
  };
  const witness=txHash=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(txHash,'hex'),privateKey).toString('hex');
  return {identity,snapshot,utxos,witness,...(dedicated?{key:keeperKey(privateKey.export({format:'pem',type:'pkcs8'}))}:{})};
}

const member=syntheticWallet('11');
const keeper=syntheticWallet('22',true);
const merchant=syntheticWallet('33');
const reads={
  utxos:async addresses=>new Map(addresses.map(a=>[a,[member,keeper,merchant].find(w=>w.utxos[0].output.address===a).utxos]))
};
const storeState=merchantId=>({...emptyEvergreen(),shops:[{
  id:merchantId,address:merchant.snapshot.changeAddress,public:true,name:'Dyad Test',offers:[],
  payOffers:[{id:'sPlus',perks:'Perk',lovelace:'3000000'}]
}]});
const shop='bc'.repeat(16);
const fixtureNow=timing.timeAt(142499187);
const txWitness=(wallet,quote)=>({ticket:quote.ticket,witness:wallet.witness(quote.txHash)});
assert.equal(vaultIdFor({txHash:'55'.repeat(32),outputIndex:0}),'e66d254554f2f914857ce1387ae5d9ffb4be8c72fd43dbc4b8049b9d4c0eb1fb');

for (const period of [periodTest,periodNormal]) {
  let now=fixtureNow,revision=0,state=storeState(shop),fail=false;
  let chainHeight=2000;
  const history=[];
  const tip=()=>({epoch:333,slot:timing.slotAt(now),height:chainHeight,blockTime:now/1000});
  const chainFetch=async(url,options={})=>{
    if (fail) return Response.json({}, {status:503});
    if (url.includes('asset_txs?')) return Response.json(history.map(row=>({tx_hash:row.tx_hash})).reverse());
    assert.ok(url.endsWith('/tx_info'));
    const hashes=JSON.parse(options.body)._tx_hashes;
    return Response.json(history.filter(row=>hashes.includes(row.tx_hash)));
  };
  const store={read:async()=>({state,version:revision}),write:async(expected,next)=>{
    if(expected!==revision)return false;
    state=next;revision++;return true;
  }};
  let live;
  const protocolSnapshot=async()=>({params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]});
  const protocolWire={
    epoch_no:333,min_fee_a:44,min_fee_b:155381,coins_per_utxo_size:4310,max_tx_size:16384,max_val_size:5000,
    max_block_size:98304,max_bh_size:1100,key_deposit:2000000,pool_deposit:500000000,
    decentralisation:0,min_pool_cost:'340000000',price_mem:0.0577,price_step:0.0000721,max_tx_ex_mem:'16500000',
    max_tx_ex_steps:'10000000000',max_block_ex_mem:'80000000',max_block_ex_steps:'40000000000',
    collateral_percent:150,max_collateral_inputs:3,min_fee_ref_script_cost_per_byte:15,
    cost_models:{PlutusV1:DEFAULT_V1_COST_MODEL_LIST,PlutusV2:DEFAULT_V2_COST_MODEL_LIST,PlutusV3:DEFAULT_V3_COST_MODEL_LIST}
  };
  const handler=createEvergreen({secret:Buffer.alloc(32,15),verifyProof:()=>true,chain:{},store,clock:()=>now,
    keeperAccess:req=>req.headers.get('x-dyad-keeper-token')==='test-only',
    autopayFactory:mac=>(live=createAutopayChain({period,tip,mac,reads,protocolSnapshot,now:()=>now,fetcher:chainFetch}))});
  async function call(path,payload,group='autopay',requestOrigin=origin,auth=false) {
    const res=await handler(new Request(origin+'/api/v2/'+group+'/'+path,payload?
      {method:'POST',headers:{'content-type':'application/json',origin:requestOrigin,...(auth?{'x-dyad-keeper-token':'test-only'}:{})},body:JSON.stringify(payload)}:{}));
    return {http:res.status,...await res.json()};
  }

  const miner=(quote,signed,previous=null)=>{
    const body=cst.Transaction.fromCbor(signed.signedCbor).body();
    const unit=live.terms.policy+quote.vaultId;
    const out=body.outputs().map((o,i)=>{
      const value=o.amount();
      const asset=value.multiasset()?.get(unit);
      return {tx_hash:signed.txHash,tx_index:i,payment_addr:{bech32:o.toCore().address},value:String(value.coin()),
        inline_datum:o.datum()?.asInlineData()?{bytes:null,value:JSON.parse(JSON.stringify(deserializeDatum(o.datum().asInlineData().toCbor()),(_key,value)=>typeof value==='bigint'?Number(value):value))}:null,
        reference_script:null,asset_list:asset?[{policy_id:live.terms.policy,asset_name:quote.vaultId,quantity:String(asset)}]:[]};
    });
    const transaction={tx_hash:signed.txHash,block_height:chainHeight,absolute_slot:tip().slot,
      inputs:previous?[previous]:member.utxos.map(({input})=>({tx_hash:input.txHash,tx_index:input.outputIndex})),outputs:out,
      plutus_contracts:[{script_hash:live.terms.policy,valid_contract:true}],
      assets_minted:quote.action==='open'||quote.action==='cancel'?[{policy_id:live.terms.policy,asset_name:quote.vaultId,
        quantity:quote.action==='open'?'1':'-1'}]:[]};
    history.push(transaction);
    return out;
  };

  assert.equal((await call('terms')).periodMs,period);
  assert.equal((await call('terms')).maxCycles,6);
  const input={shop,tier:'sPlus',cycles:2,lovelace:'3000000',wallet:member.snapshot};
  assert.equal((await call('open-quote',{...input,cycles:7})).http,400);
  assert.equal((await call('open-quote',{...input,wallet:merchant.snapshot})).code,'same-role');
  assert.equal((await call('open-quote',{...input,lovelace:'2000000'})).code,'price-changed');

  const draft=await call('open-quote',input);
  assert.equal(draft.http,200,JSON.stringify(draft));
  assert.equal(draft.depositLovelace,'11000000');
  assert.ok(BigInt(draft.feeLovelace)>0n);
  assert.equal((await call('assemble',txWitness(keeper,draft))).code,'witness-incomplete');
  assert.equal((await call('assemble',txWitness(member,draft),'autopay','https://other.invalid')).http,403);
  const [opened,duplicate]=await Promise.all(Array.from({length:2},()=>call('assemble',txWitness(member,draft))));
  assert.equal(opened.http,200,JSON.stringify(opened));
  assert.equal(duplicate.http,200);
  assert.equal(opened.txHash,duplicate.txHash);
  assert.equal(state.autopayVaults.length,1);
  const request={vaultId:draft.vaultId};
  assert.equal((await call('status',request)).state,'awaiting-index');
  const outputs=miner(draft,opened);
  const vaultOutput=outputs.find(out=>out.asset_list.length);
  assert.ok(vaultOutput);
  assert.equal(vaultOutput.value,'11000000');
  assert.equal((await call('status',request)).state,'pending-confirmation');
  chainHeight+=6;
  const funded=await call('status',request);
  assert.equal(funded.state,'funded',JSON.stringify(funded));
  assert.equal(funded.eligible,false);
  assert.equal((await call('charge-quote',{...request,wallet:keeper.snapshot})).code,'autopay-not-due');

  assert.equal(draft.reserveLovelace,'5000000');
  assert.ok(draft.firstDue>now);
  assert.equal((await call('keeper-vaults',{})).http,404);
  assert.equal((await call('keeper-vaults',{},'autopay','https://other.invalid',true)).http,403);
  let charged,collected,cycle,stopKeeper=false;
  let preprodFetcher;
  now=draft.firstDue;
  if (period===periodTest) {
    let journal=initialJournal(),submissions=[],events=[];
    preprodFetcher=async(url,options)=>{
      assert.equal(new URL(url).origin,'https://preprod.koios.rest');
      if (url.endsWith('/tip')) {
        const head=tip();
        return Response.json([{abs_slot:head.slot,block_no:head.height,epoch_no:333,block_time:head.blockTime}]);
      }
      if (url.includes('/epoch_params?')) return Response.json([protocolWire]);
      if (url.endsWith('/address_info')) {
        const [queried]=JSON.parse(options.body)._addresses;
        const payer=[member,keeper].find(wallet=>wallet.utxos[0].output.address===queried);
        assert.ok(payer);
        return Response.json([{address:queried,balance:'97000000',script_address:false,
          utxo_set:payer.utxos.map(({input,output})=>({tx_hash:input.txHash,tx_index:input.outputIndex,value:output.amount[0].quantity,asset_list:[]}))}]);
      }
      if (url.endsWith('/submittx')) {
        const hex=options.body.toString('hex');
        assert.equal(options.headers['content-type'],'application/cbor');
        const tx=cst.Transaction.fromCbor(hex);
        const txHash=tx.getId();
        assert.equal(hex,journal.pending.signedCbor);
        assert.equal(txHash,journal.pending.txHash);
        assert.ok(tx.body().totalCollateral()>0n);
        assert.equal(tx.body().collateralReturn().toCore().address,keeper.key.address);
        submissions.push(hex);
        if (submissions.length===1) throw Error('simulated timeout');
        return Response.json(txHash);
      }
      return chainFetch(url,options);
    };
    const runner=createPreprodKeeper({key:keeper.key,now:()=>now,fetcher:preprodFetcher});
    cycle=enabled=>runCycle({...runner,allowSubmit:()=>enabled&&!stopKeeper,now:()=>now,journal,
      readDirectory:after=>call('keeper-vaults',{after},'autopay',origin,true),
      save:async updated=>{journal=structuredClone(updated);},emit:(event,data)=>events.push({event,...data})});
    const directory=await call('keeper-vaults',{},'autopay',origin,true);
    assert.deepEqual(directory.vaults,[{vaultId:request.vaultId,openTxHash:opened.txHash,expiresAtSlot:draft.expiresAtSlot}]);
    assert.equal((await cycle(false)),'scanned');
    assert.equal(submissions.length,0);
    assert.equal(events.at(-1).event,'due');
    assert.equal((await cycle(true)),'submission-uncertain');
    assert.equal((await cycle(true)),'awaiting-confirmation');
    now+=30_000;
    assert.equal((await cycle(true)),'submitted');
    assert.equal(submissions.length,2);
    assert.equal(submissions[0],submissions[1]);
    charged={vaultId:request.vaultId,action:'charge'};
    collected={txHash:journal.pending.txHash,signedCbor:submissions[1],http:200};
  } else {
    assert.equal((await call('keeper-vaults',{},'autopay',origin,true)).http,404);
    charged=await call('charge-quote',{...request,wallet:keeper.snapshot});
    assert.equal(charged.http,200,JSON.stringify(charged));
    collected=await call('assemble',txWitness(keeper,charged));
    assert.equal(collected.http,200,JSON.stringify(collected));
  }
  const paid=miner(charged,collected,vaultOutput);
  if (cycle) assert.equal(await cycle(true),'awaiting-confirmation');
  assert.ok(paid.some(out=>out.payment_addr.bech32===address(merchant.identity) && out.value==='3000000'));
  const remaining=paid.find(out=>out.asset_list.length);
  assert.equal(remaining.value,'8000000');
  assert.equal((await call('status',request)).eligible,false);
  chainHeight+=6;
  if (cycle) assert.equal(await cycle(true),'confirmed');
  const valid=await call('status',request);
  assert.equal(valid.state,'active',JSON.stringify(valid));
  assert.equal(valid.eligible,true);
  assert.equal(valid.paidCycles,1);
  assert.equal((await call('cancel-quote',{...request,wallet:keeper.snapshot})).code,'autopay-holder');
  if (!cycle) assert.equal((await call('assemble',txWitness(keeper,charged))).code,'autopay-state-changed');

  const challenge=await call('challenge',{operation:'pay-portfolio',address:member.snapshot.changeAddress},'evergreen');
  const pass=await call('prove',{challenge:challenge.challenge,signature:{}},'evergreen');
  const portfolio=await call('positions',{wallet:member.snapshot,accessPass:pass.accessPass});
  assert.equal(portfolio.positions[0].merchantName,'Dyad Test');
  const [view]=portfolio.positions;
  assert.equal(view.vaultId,request.vaultId);
  assert.equal(view.reserveLovelace,'5000000');
  assert.equal(view.refundableLovelace,'8000000');
  assert.equal(view.remainingLovelace,'3000000');
  assert.equal(view.remainingCycles,1);
  assert.equal(view.lovelace,'3000000');
  assert.equal(view.nextDue,valid.paidUntil);
  assert.equal(view.eligible,true);
  assert.equal((await call('positions',{wallet:keeper.snapshot,accessPass:pass.accessPass})).http,403);

  let refund,returned;
  if (preprodFetcher) {
    stopKeeper=true;
    assert.deepEqual(view.recoveryReceipt,opened.recoveryReceipt);
    assert.deepEqual(Object.keys(opened.recoveryReceipt).sort(),
      ['network','openTxHash','periodMs','policy','scheme','scriptAddress','vaultId','version']);
    // Establish a new recovery instance with no app session, reservation lookup or directory access.
    const source=JSON.parse(JSON.stringify(opened.recoveryReceipt));
    const recovery=createRecovery(source,{fetcher:preprodFetcher,now:()=>now});
    assert.throws(()=>createRecovery({...source,network:'mainnet'}),/recovery-receipt/);
    assert.throws(()=>createRecovery({...source,periodMs:periodNormal}),/recovery-policy/);
    await assert.rejects(()=>recovery.quote(keeper.snapshot),/recovery-holder/);
    const packet=await recovery.quote(member.snapshot);
    refund=packet.summary;
    assert.equal(refund.refundLovelace,'8000000');
    assert.equal(refund.reserveLovelace,'5000000');
    assert.ok(BigInt(refund.feeLovelace)>0n);
    await assert.rejects(()=>recovery.assemble(packet,keeper.witness(refund.txHash)),/sign every required input/);
    returned=await recovery.assemble(JSON.parse(JSON.stringify(packet)),member.witness(refund.txHash));
  } else {
    refund=await call('cancel-quote',{...request,wallet:member.snapshot});
    assert.equal(refund.http,200,JSON.stringify(refund));
    assert.equal(refund.refundLovelace,'8000000');
    returned=await call('assemble',txWitness(member,refund));
    assert.equal(returned.http,200,JSON.stringify(returned));
  }
  const cancellation=miner(refund,returned,remaining);
  assert.ok(cancellation.some(out=>out.payment_addr.bech32===address(member.identity) && out.value==='8000000'));
  chainHeight+=6;
  const closed=await call('status',request);
  assert.equal(closed.state,'cancelled',JSON.stringify(closed));
  assert.equal(closed.eligible,true);
  assert.equal(closed.refundableLovelace,'0');
  now=valid.paidUntil;
  assert.equal((await call('status',request)).eligible,false);
  fail=true;
  assert.equal((await call('status',request)).http,503);
  console.log('Autopay API and offline Plutus evaluation passed for '+period+' ms.');
}
