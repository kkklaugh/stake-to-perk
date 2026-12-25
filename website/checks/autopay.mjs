import {checkAssembledPreview,checkQuoteRisk,checkWalletIntent,checkRefundIntent} from './autopay-assembly-guard.mjs';
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
import {blake2b} from '../../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,deserializeDatum,TxBuilder}
  from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createPreprodKeeper,keeperKey} from '../keeper/preprod.mjs';
import {createRecovery} from '../keeper/recovery.mjs';
import {initialJournal,runCycle} from '../keeper/runner.mjs';
import {createEvergreen,emptyEvergreen,checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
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
const shop=createHmac('sha256',Buffer.alloc(32,15)).update('dyad-evergreen-v1:shop:').update(merchant.identity.payment).digest('hex').slice(0,32);
const fixtureNow=timing.timeAt(142499187);
const txWitness=(wallet,quote)=>({ticket:quote.ticket,witness:wallet.witness(quote.txHash)});
assert.equal(vaultIdFor({txHash:'55'.repeat(32),outputIndex:0}),'e66d254554f2f914857ce1387ae5d9ffb4be8c72fd43dbc4b8049b9d4c0eb1fb');

for (const period of [periodTest,periodNormal]) {
  let now=fixtureNow,revision=0,state=storeState(shop),fail=false;
  let chainHeight=2000,manualSerial=0,manualProof={status:'awaiting-index'},hideAssetHistory=false;
  const history=[];
  let epoch=333,protocolDelay=0,protocolEpochChange=false,tipLag=0,utxoStateOverride=null;
  const tip=()=>({epoch,slot:timing.slotAt(now-tipLag),height:chainHeight,blockTime:(now-tipLag)/1000});
  const chainFetch=async(url,options={})=>{
    if (fail) return Response.json({}, {status:503});
    if (url.includes('asset_txs?')) {
      const queried=new URL(url),id=queried.searchParams.get('_asset_name'),policy=queried.searchParams.get('_asset_policy');
      if (hideAssetHistory) return Response.json([]);
      const includes=asset=>asset.asset_name===id&&asset.policy_id===policy;
      const direct=history.filter(row=>row.assets_minted.some(includes)||row.outputs.some(out=>out.asset_list.some(includes)));
      return Response.json(direct.map(row=>({tx_hash:row.tx_hash})).reverse());
    }
    if(url.endsWith('/utxo_info')){
      const [ref]=JSON.parse(options.body)._utxo_refs,[tx_hash,raw]=ref.split('#'),tx_index=Number(raw);
      const found=history.find(row=>row.tx_hash===tx_hash)?.outputs?.find(out=>out.tx_index===tx_index);
      if(!found)return Response.json([]);
      const spent=history.some(row=>row.inputs?.some(i=>i.tx_hash===tx_hash&&i.tx_index===tx_index));
      return Response.json([{tx_hash,tx_index,is_spent:utxoStateOverride??spent}]);
    }
    assert.ok(url.endsWith('/tx_info'));
    const hashes=JSON.parse(options.body)._tx_hashes;
    return Response.json(history.filter(row=>hashes.includes(row.tx_hash)));
  };
  const store={read:async()=>({state,version:revision}),write:async(expected,next)=>{
    if(expected!==revision)return false;
    state=checkEvergreenState(next);revision++;return true;
  }};
  let live;
  const protocolSnapshot=async()=>{now+=protocolDelay;if(protocolEpochChange)epoch++;return {params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]};};
  const protocolWire={
    epoch_no:333,min_fee_a:44,min_fee_b:155381,coins_per_utxo_size:4310,max_tx_size:16384,max_val_size:5000,
    max_block_size:98304,max_bh_size:1100,key_deposit:2000000,pool_deposit:500000000,
    decentralisation:0,min_pool_cost:'340000000',price_mem:0.0577,price_step:0.0000721,max_tx_ex_mem:'16500000',
    max_tx_ex_steps:'10000000000',max_block_ex_mem:'80000000',max_block_ex_steps:'40000000000',
    collateral_percent:150,max_collateral_inputs:3,min_fee_ref_script_cost_per_byte:15,
    cost_models:{PlutusV1:DEFAULT_V1_COST_MODEL_LIST,PlutusV2:DEFAULT_V2_COST_MODEL_LIST,PlutusV3:DEFAULT_V3_COST_MODEL_LIST}
  };
  const manualChain={
    tip:async()=>tip(),merchantRevenue:async()=>({principalLovelace:'0'}),
    pay:async(_wallet,_merchant,lovelace)=>({action:'pay',network:'preprod',unsignedCbor:'00',
      txHash:String(++manualSerial).padStart(64,'0'),expiresAtSlot:tip().slot+90,feeLovelace:'170000',
      previewRecord:{fixture:true},lovelace}),
    assemble:async(preview,witness)=>{assert.equal(witness,'manual-fixture');return {txHash:preview.txHash,signedCbor:'00'};},
    payReceipt:async()=>manualProof
  };
  // Deliberately allow both modes in a migration regression fixture only, to prove the CAS interlock independently of the recurring-only endpoint guard.
  let allowEnrollment=true;
  const handler=createEvergreen({enrollmentAllowed:()=>allowEnrollment,secret:Buffer.alloc(32,15),verifyProof:()=>true,chain:manualChain,store,clock:()=>now,allowLegacyManualForMigrationFixture:true,
    keeperAccess:req=>req.headers.get('x-dyad-keeper-token')==='test-only',keeperNamespace:'a'.repeat(32),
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

  // Actual shipped behavior: old unsigned quote can never become an assembled
  // manual payment once recurring mode is enabled. Previously signed pending
  // transactions, however, are still reconciled and grant their paid term.
  let migrationState=storeState(shop),migrationVersion=0;
  const migrationStore={read:async()=>({state:migrationState,version:migrationVersion}),write:async(v,next)=>{
    if(v!==migrationVersion)return false;
    migrationState=checkEvergreenState(next);migrationVersion++;return true;
  }};
  const migrationConfig={secret:Buffer.alloc(32,15),verifyProof:()=>true,chain:manualChain,
    store:migrationStore,clock:()=>now};
  const oldHandler=createEvergreen(migrationConfig);
  const newHandler=createEvergreen({...migrationConfig,autopayFactory:()=>live});
  const migrationCall=async(h,path,payload)=>{
    const res=await h(new Request(origin+'/api/v2/evergreen/'+path,{method:'POST',
      headers:{'content-type':'application/json',origin},body:JSON.stringify(payload)}));
    return {http:res.status,...await res.json()};
  };
  const legacyInput={shop,tier:'sPlus',lovelace:'3000000',wallet:member.snapshot};
  const staleLegacy=await migrationCall(oldHandler,'pay-quote',legacyInput);
  const readyLegacy=await migrationCall(oldHandler,'pay-quote',legacyInput);
  assert.equal((await migrationCall(oldHandler,'pay-assemble',{ticket:readyLegacy.ticket,witness:'manual-fixture'})).http,200);
  assert.equal((await migrationCall(newHandler,'pay-quote',legacyInput)).code,'pay-autopay-required');
  assert.equal((await migrationCall(newHandler,'pay-assemble',{ticket:staleLegacy.ticket,witness:'manual-fixture'})).code,'pay-autopay-required');
  assert.equal((await migrationCall(newHandler,'pay-assemble',{ticket:readyLegacy.ticket,witness:'manual-fixture'})).code,'pay-autopay-required');
  manualProof={status:'confirmed',confirmedAt:now};
  const migrated=await migrationCall(newHandler,'pay-confirm',{...legacyInput,txHash:readyLegacy.txHash});
  assert.equal(migrated.state,'eligible');
  assert.equal(migrated.status,'confirmed');
  assert.equal((await migrationCall(newHandler,'pay-status',legacyInput)).expiresAt,migrated.expiresAt);
  const legacyClaim=await migrationCall(newHandler,'challenge',{operation:'pay-access',address:member.snapshot.changeAddress,shop});
  assert.equal((await migrationCall(newHandler,'prove',{challenge:legacyClaim.challenge,signature:{}})).state,'eligible');
  manualProof={status:'awaiting-index'};
  const publishedTerms=await call('terms');
  assert.equal(publishedTerms.periodMs,period);
  assert.equal((await call('terms')).maxCycles,6);
  assert.equal((await call('terms')).enrollmentOpen,true);
  const input={shop,tier:'sPlus',cycles:2,lovelace:'3000000',wallet:member.snapshot};
  assert.equal((await call('open-quote',{...input,cycles:7})).http,400);
  assert.equal((await call('open-quote',{...input,wallet:merchant.snapshot})).code,'same-role');
  assert.equal((await call('open-quote',{...input,lovelace:'2000000'})).code,'price-changed');

  const manual=(action,payload=input)=>call('pay-'+action,payload,'evergreen');
  const manualAssemble=draft=>manual('assemble',{ticket:draft.ticket,witness:'manual-fixture'});
  const gate=async()=>{
    const challenge=await call('challenge',{operation:'pay-access',address:member.snapshot.changeAddress,shop},'evergreen');
    return call('prove',{challenge:challenge.challenge,signature:{}},'evergreen');
  };
  async function revenue() {
    const challenge=await call('challenge',{operation:'pay-portfolio',address:merchant.snapshot.changeAddress},'evergreen');
    const pass=await call('prove',{challenge:challenge.challenge,signature:{}},'evergreen');
    return call('merchant-revenue',{wallet:merchant.snapshot,accessPass:pass.accessPass},'evergreen');
  }
  // Stale open quote cannot be assembled after a manual reservation wins.
  const staleOpen=await call('open-quote',input);
  allowEnrollment=false;
  assert.equal((await call('terms')).enrollmentOpen,false);
  assert.equal((await call('open-quote',input)).code,'autopay-enrollment-paused');
  assert.equal((await call('assemble',txWitness(member,staleOpen))).code,'autopay-enrollment-paused');
  allowEnrollment=true;
  const manualDraft=await manual('quote');
  assert.equal((await manualAssemble(manualDraft)).http,200);
  assert.equal((await call('assemble',txWitness(member,staleOpen))).code,'pay-mode-conflict');
  assert.equal((await call('open-quote',input)).code,'pay-mode-conflict');
  manualProof={status:'confirmed',confirmedAt:now};
  const manualPaid=await manual('confirm',{...input,txHash:manualDraft.txHash});
  assert.equal(manualPaid.status,'confirmed');
  assert.equal((await call('open-quote',input)).code,'pay-mode-conflict');
  assert.equal((await gate()).state,'eligible');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'3000000');
  now=manualPaid.expiresAt+1000;
  assert.equal((await gate()).state,'inactive');
  // Both quotes can be created, but only one CAS reservation may release a
  // fully assembled transaction; opposite mode rechecks on CAS retry.
  let competingManual=await manual('quote');
  let draft=await call('open-quote',input);
  let [autoRace,manualRace]=await Promise.all([call('assemble',txWitness(member,draft)),manualAssemble(competingManual)]);
  assert.deepEqual([autoRace.http,manualRace.http].sort(),[200,409]);
  assert.equal([autoRace,manualRace].find(x=>x.http===409).code,'pay-mode-conflict');
  if (manualRace.http===200) {
    now+=240000;
    manualProof={status:'expired'};
    assert.equal((await manual('confirm',{...input,txHash:competingManual.txHash})).status,'expired');
    draft=await call('open-quote',input);
    competingManual=await manual('quote');
  }
  assert.equal((await gate()).state,'inactive');
  const baseline=await revenue();
  assert.equal(baseline.revenue.payConfirmedTotal,'3000000');
  assert.equal(baseline.revenue.payConfirmedCount,1);

  assert.equal(draft.http,200,JSON.stringify(draft));
  assert.equal(draft.depositLovelace,'11000000');
  checkQuoteRisk(draft,member,keeper);
  checkWalletIntent(draft,publishedTerms,input,member);
  assert.ok(BigInt(draft.feeLovelace)>0n);
  assert.equal((await call('assemble',txWitness(keeper,draft))).code,'witness-incomplete');
  assert.equal((await call('assemble',txWitness(member,draft),'autopay','https://other.invalid')).http,403);
  const [opened,duplicate]=await Promise.all(Array.from({length:2},()=>call('assemble',txWitness(member,draft))));
  assert.equal(opened.http,200,JSON.stringify(opened));
  assert.equal(duplicate.http,200);
  assert.equal(opened.txHash,duplicate.txHash);
  checkAssembledPreview(draft,opened);
  assert.equal(state.autopayVaults.length,1);
  assert.equal((await manualAssemble(competingManual)).code,'pay-mode-conflict');
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  assert.equal((await gate()).state,'inactive');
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
  assert.equal((await gate()).state,'inactive');
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'3000000');
  assert.equal((await call('charge-quote',{...request,wallet:keeper.snapshot})).code,'autopay-not-due');

  assert.equal(draft.reserveLovelace,'5000000');
  assert.ok(draft.firstDue>now);
  assert.equal((await call('keeper-vaults',{})).http,404);
  assert.equal((await call('keeper-vaults',{},'autopay','https://other.invalid',true)).http,403);
  let charged,collected,cycle,stopKeeper=false;
  let preprodFetcher;
  now=draft.firstDue;
  // Actual Plutus-evaluated transaction construction with slow protocol reads:
  // fresh validity starts AFTER the delay, never at the old observation tip.
  const chargeInput={...request,wallet:keeper.snapshot};
  const initialDue=now;protocolDelay=45_000;
  const delayed=await call('charge-quote',chargeInput);
  assert.equal(delayed.http,200,JSON.stringify(delayed));
  assert.equal(delayed.validFromSlot,timing.slotAt(initialDue+45_000));
  assert.equal(delayed.expiresAtSlot-delayed.validFromSlot,120);
  const delayedBody=cst.Transaction.fromCbor(delayed.unsignedCbor).body();
  assert.equal(delayedBody.validityStartInterval(),delayed.validFromSlot);assert.equal(delayedBody.ttl(),delayed.expiresAtSlot);
  protocolDelay=0;now=initialDue;protocolEpochChange=true;
  assert.equal((await call('charge-quote',chargeInput)).code,'autopay-state-changed');
  epoch=333;protocolEpochChange=false;utxoStateOverride=true;
  assert.equal((await call('charge-quote',chargeInput)).code,'autopay-state-changed');
  utxoStateOverride='false';
  assert.equal((await call('charge-quote',chargeInput)).code,'autopay-state-changed');
  utxoStateOverride=null;now=draft.expiresAt-20_000;
  assert.equal((await call('charge-quote',chargeInput)).code,'autopay-quote-stale');
  // Old verified tip may be within provider tolerance, but a short residual
  // wall-clock validity is not allowed to become a new signed pending tx.
  now=initialDue+100_000;tipLag=90_000;
  assert.equal((await call('charge-quote',chargeInput)).code,'autopay-quote-stale');
  tipLag=0;now=initialDue;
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
    assert.equal(directory.namespace,'a'.repeat(32));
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
    const discovered=await call('keeper-vaults',{},'autopay',origin,true);
    assert.equal(discovered.namespace,'a'.repeat(32));
    assert.equal(discovered.http,200);assert.equal(discovered.periodMs,periodNormal);
    assert.equal(discovered.vaults[0].vaultId,request.vaultId);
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
  assert.equal((await gate()).state,'inactive');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'3000000');
  chainHeight+=6;
  if (cycle) assert.equal(await cycle(true),'confirmed');
  const valid=await call('status',request);
  assert.equal(valid.state,'active',JSON.stringify(valid));
  assert.equal(valid.eligible,true);
  assert.equal(valid.paidCycles,1);
  const receiptGate=await gate();
  assert.equal(receiptGate.state,'eligible');
  assert.equal(receiptGate.expiresAt,valid.paidUntil);
  assert.equal((await call('pay-access-check',{accessPass:receiptGate.accessPass},'evergreen')).state,'eligible');
  const merchantRevenue=await revenue();
  assert.equal(merchantRevenue.revenue.payConfirmedTotal,'6000000');
  assert.equal(merchantRevenue.revenue.payConfirmedCount,2);
  assert.equal(merchantRevenue.revenue.payActiveMembers,1);
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  const separateShop='ab'.repeat(16);
  state.shops.push({id:separateShop,address:keeper.snapshot.changeAddress,public:true,name:'Other Merchant',offers:[],
    payOffers:[{id:'sPlus',perks:'Perk',lovelace:'3000000'}]});
  // The lock is scoped to member+merchant and does not block another shop.
  assert.equal((await manual('quote',{...input,shop:separateShop})).http,200);
  assert.equal((await call('open-quote',{...input,shop:separateShop})).http,200);
  state.shops.pop();
  // Corrupt the indexed merchant recipient: no access or revenue can be
  // granted just because a vault counter says it advanced.
  const merchantOut=history.at(-1).outputs.find(out=>out.payment_addr.bech32===address(merchant.identity));
  const realAddress=merchantOut.payment_addr.bech32;
  merchantOut.payment_addr.bech32=address(keeper.identity);
  assert.equal((await gate()).http,503);
  assert.equal((await revenue()).http,503);
  merchantOut.payment_addr.bech32=realAddress;
  const originalVariant=state.autopayVaults[0].periodMs;
  state.autopayVaults[0].periodMs=period===periodTest?periodNormal:periodTest;
  assert.equal((await manual('quote')).http,503);
  assert.equal((await call('open-quote',input)).http,503);
  assert.equal((await gate()).http,503);
  assert.equal((await revenue()).http,503);
  state.autopayVaults[0].periodMs=originalVariant;
  // Unavailable/disabled observer must not unlock a parallel manual charge.
  const disabled=createEvergreen({secret:Buffer.alloc(32,15),verifyProof:()=>true,chain:manualChain,store,clock:()=>now});
  const disabledResponse=await disabled(new Request(origin+'/api/v2/evergreen/pay-quote',{
    method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(input)
  }));
  assert.equal(disabledResponse.status,503);
  // If the asset index lies about absence, the independent opening tx read
  // prevents the reservation being released after its validity margin.
  hideAssetHistory=true;
  assert.ok(tip().slot>draft.expiresAtSlot+120 || now<=draft.firstDue+120000);
  const realNow=now;now=Math.max(now,timing.timeAt(draft.expiresAtSlot+121));
  assert.equal((await manual('quote')).http,503);
  now=realNow;hideAssetHistory=false;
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

  allowEnrollment=false;
  assert.equal((await call('status',request)).http,200);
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
  checkQuoteRisk(refund,member,keeper);
  checkRefundIntent(refund,publishedTerms,member);
  checkAssembledPreview(refund,returned);
  const cancellation=miner(refund,returned,remaining);
  assert.ok(cancellation.some(out=>out.payment_addr.bech32===address(member.identity) && out.value==='8000000'));
  chainHeight+=6;
  const closed=await call('status',request);
  assert.equal(closed.state,'cancelled',JSON.stringify(closed));
  assert.equal(closed.eligible,true);
  assert.equal(closed.refundableLovelace,'0');
  assert.equal((await gate()).state,'eligible');
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  assert.equal((await call('open-quote',input)).code,'autopay-enrollment-paused');
  allowEnrollment=true;
  assert.equal((await call('open-quote',input)).code,'autopay-open-pending');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'6000000');
  now=valid.paidUntil;
  assert.equal((await call('status',request)).eligible,false);
  assert.equal((await gate()).state,'inactive');
  assert.equal((await revenue()).revenue.payActiveMembers,0);
  assert.equal((await manual('quote')).http,200);
  // Re-enroll using a new seed. Closed row's verified payment must survive
  // archival; the new deposit/reserve must not count as revenue.
  member.utxos[0].input.txHash=(String(period===periodTest?'77':'88')).repeat(32);
  member.snapshot.utxos=member.utxos.map(({input,output})=>
    cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},
      {address:output.address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor());
  const reopened=await call('open-quote',input);
  assert.equal(reopened.http,200,JSON.stringify(reopened));
  assert.notEqual(reopened.vaultId,draft.vaultId);
  assert.equal((await call('assemble',txWitness(member,reopened))).http,200);
  assert.equal(state.autopayVaults.length,1);
  assert.equal(state.autopayRevenue.entries[0].lovelace,'3000000');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'6000000');
  assert.equal((await revenue()).revenue.payConfirmedCount,2);
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  fail=true;
  assert.equal((await call('status',{vaultId:reopened.vaultId})).http,503);
  assert.equal((await gate()).http,503);
  assert.equal((await revenue()).http,503);
  assert.notEqual((await manual('quote')).http,200);
  // No funds are sent for the latest open; only after its validity margin and
  // a successful empty opening transaction check can manual Pay resume.
  fail=false;
  now=timing.timeAt(reopened.expiresAtSlot+120);
  assert.equal((await call('open-quote',input)).code,'autopay-open-pending');
  now=timing.timeAt(reopened.expiresAtSlot+121);
  // Asset index can be empty while the old opening tx was indexed; never reclaim it.
  history.push({tx_hash:reopened.txHash,assets_minted:[],outputs:[]});
  assert.equal((await call('open-quote',input)).http,503);
  history.pop();
  assert.equal((await call('status',{vaultId:reopened.vaultId})).state,'opening-expired');
  assert.equal((await manual('quote')).http,200);
  assert.equal((await gate()).state,'inactive');
  assert.equal((await revenue()).revenue.payConfirmedTotal,'6000000');
  const retryDraft=await call('open-quote',input);
  assert.equal(retryDraft.http,200,JSON.stringify(retryDraft));
  assert.equal(retryDraft.vaultId,reopened.vaultId);
  assert.notEqual(retryDraft.txHash,reopened.txHash);
  assert.equal((await call('assemble',txWitness(member,reopened))).code,'preview-expired');
  const [reclaimA,reclaimB]=await Promise.all([call('assemble',txWitness(member,retryDraft)),call('assemble',txWitness(member,retryDraft))]);
  assert.equal(reclaimA.http,200,JSON.stringify(reclaimA));
  assert.equal(reclaimB.http,200,JSON.stringify(reclaimB));
  assert.equal(reclaimA.txHash,reclaimB.txHash);
  assert.equal(state.autopayVaults.length,1);
  assert.equal(state.autopayVaults[0].txHash,retryDraft.txHash);
  assert.equal(state.autopayRevenue.entries[0].lovelace,'3000000');
  assert.equal((await manual('quote')).code,'pay-mode-conflict');
  console.log('Autopay API and offline Plutus evaluation + expired same-seed safe reclaim passed for '+period+' ms.');
}
