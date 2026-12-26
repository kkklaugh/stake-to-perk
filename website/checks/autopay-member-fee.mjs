// Real Mesh local Plutus evaluation of the separately compiled pay member fee policy;
// the ledger index is a deterministic local fixture, not a network submission.
import assert from 'node:assert/strict';
import {createHmac,generateKeyPairSync,sign} from 'node:crypto';
import {blake2b} from '../../off-chain/node_modules/@noble/hashes/esm/blake2b.js';
import {cst,DEFAULT_PROTOCOL_PARAMETERS,DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST,TxBuilder}
  from '../../off-chain/node_modules/@meshsdk/core/dist/index.js';
import {createAutopayChain,decodeVault,periodNormal,periodTest,memberFeeScheme,assertMemberFeeChargeBody}
  from '../.work/off-chain/scripts/autopay-chain.mjs';
import {createAutopayAccounting,createAutopayApi,autopayOwnerKey,validAutopayRows} from '../core/scripts/autopay-api.mjs';
import {assertAutopayWalletIntent,assertAutopayQuoteRisk,assertPinnedAutopayTerms,assertAssembledPreview} from '../public/autopay-assemble-guard.mjs';
const h=v=>Buffer.from(blake2b(v,{dkLen:28})).toString('hex');
const timing=new TxBuilder({network:'preprod',evaluator:null});
const address=id=>cst.serializeAddress({pubKeyHash:id.payment,stakeCredentialHash:id.stake},0);
function wallet(id,coins){
 const {publicKey,privateKey}=generateKeyPairSync('ed25519'),raw=publicKey.export({type:'spki',format:'der'}).subarray(-32);
 const identity={payment:h(raw),stake:id.repeat(28)},changeAddress=address(identity);
 const utxos=coins.map((quantity,outputIndex)=>({input:{txHash:id.repeat(32),outputIndex},output:{address:changeAddress,amount:[{unit:'lovelace',quantity}]}}));
 const snapshot={networkId:0,changeAddress:'00'+identity.payment+identity.stake,utxos:utxos.map(({input,output})=>cst.TransactionUnspentOutput.fromCore([
  {txId:input.txHash,index:input.outputIndex},{address:output.address,value:{coins:BigInt(output.amount[0].quantity)}}]).toCbor())};
 return {identity,snapshot,utxos,witness:hash=>'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(hash,'hex'),privateKey).toString('hex')};
}
const member=wallet('11',['90000000','7000000']),keeper=wallet('22',['5000000']),merchant=wallet('33',['20000000','6000000']),legacyMember=wallet('44',['90000000','7000000']),newMember=wallet('55',['90000000','7000000']);
const reads={utxos:async addresses=>new Map(addresses.map(a=>[a,[member,keeper,merchant,legacyMember,newMember].find(x=>x.utxos[0].output.address===a)?.utxos??[]]))};
const mac=(purpose,data)=>createHmac('sha256',Buffer.alloc(32,15)).update(purpose).update(data).digest();
const protocolSnapshot=async()=>({params:DEFAULT_PROTOCOL_PARAMETERS,costModels:[DEFAULT_V1_COST_MODEL_LIST,DEFAULT_V2_COST_MODEL_LIST,DEFAULT_V3_COST_MODEL_LIST]});
for(const period of [periodTest,periodNormal]){
 let now=timing.timeAt(142499187),height=2000,fail=false;
 const shop={id:'ab'.repeat(16),address:merchant.snapshot.changeAddress,public:true,payOffers:[{id:'sPlus',lovelace:'2000000'}]};
 const tip=async()=>({epoch:333,slot:timing.slotAt(now),height,blockTime:now/1000});
 const history=[];
 const fetcher=async(url,options={})=>{
  if(fail)return Response.json([],{status:503});
  if(url.includes('asset_txs?')){
   const query=new URL(url),policy=query.searchParams.get('_asset_policy'),name=query.searchParams.get('_asset_name');
   return Response.json(history.filter(r=>r.assets_minted.some(x=>x.policy_id===policy&&x.asset_name===name)||
       r.outputs.some(o=>o.asset_list.some(x=>x.policy_id===policy&&x.asset_name===name))).map(r=>({tx_hash:r.tx_hash})).reverse());
  }
  const { _utxo_refs,_tx_hashes }=JSON.parse(options.body);
  if(url.endsWith('utxo_info')){
   const [tx_hash,raw]=_utxo_refs[0].split('#'),tx_index=Number(raw);
   return Response.json([{tx_hash,tx_index,is_spent:history.some(r=>r.inputs.some(i=>i.tx_hash===tx_hash&&i.tx_index===tx_index))}]);
  }
  assert.ok(url.endsWith('tx_info'));
  return Response.json(history.filter(r=>_tx_hashes.includes(r.tx_hash)));
 };
 const live=createAutopayChain({period,version:memberFeeScheme,tip,mac,now:()=>now,fetcher,reads,protocolSnapshot});
 const legacy=createAutopayChain({period,tip,mac,now:()=>now,fetcher,reads,protocolSnapshot});
 const {terms}=live; assertPinnedAutopayTerms(terms); assert.equal(terms.feePayer,'member-vault');
 assert.throws(()=>assertPinnedAutopayTerms({...terms,feeBudgetPerCycleLovelace:'1000001'}));
 const account=createAutopayAccounting({autopay:live,legacyAutopay:legacy,mac});
 const chainRecord={shops:[shop],autopayVaults:[]};
 async function mine(chain,packet,payer){
  const signed=await chain.assemble(packet.preview,payer.witness(packet.preview.txHash));
  assertAssembledPreview(packet.summary.unsignedCbor,signed.signedCbor,signed.txHash);
  const body=cst.Transaction.fromCbor(signed.signedCbor).body(),policy=chain.terms.policy,name=packet.state.vaultId,unit=policy+name;
  const outputs=body.outputs().map((o,i)=>({tx_index:i,payment_addr:{bech32:o.toCore().address},value:String(o.amount().coin()),
    inline_datum:o.datum()?.asInlineData()?{bytes:o.datum().asInlineData().toCbor()}:null,reference_script:null,
    asset_list:o.amount().multiasset()?.has(unit)?[{policy_id:policy,asset_name:name,quantity:String(o.amount().multiasset().get(unit))}]:[]}));
  history.push({tx_hash:signed.txHash,fee:String(body.fee()),block_height:height,absolute_slot:timing.slotAt(now),
    inputs:body.inputs().values().map(i=>({tx_hash:String(i.transactionId()),tx_index:Number(i.index())})),
    outputs,assets_minted:body.mint()?.has(unit)?[{policy_id:policy,asset_name:name,quantity:String(body.mint().get(unit))}]:[],
    plutus_contracts:[{script_hash:policy,valid_contract:true}]});
  return {signed,body,outputs};
 }
 const input={wallet:member.snapshot,offer:shop.payOffers[0],shop,cycles:2,head:await live.clock()};
 const open=await live.quote('open',input);
 assert.equal(open.summary.depositLovelace,'11000000');assert.equal(open.summary.paymentPrincipalLovelace,'4000000');
 assert.equal(open.summary.feeBudgetLovelace,'2000000');assert.equal(open.summary.feeRemainingLovelace,'2000000');
 const id=open.state.vaultId,owner=autopayOwnerKey(mac,member.identity);
 chainRecord.autopayVaults.push({id,shop:shop.id,key:owner,txHash:open.summary.txHash,periodMs:period,scheme:memberFeeScheme,until:open.summary.expiresAtSlot});
 assert(validAutopayRows(chainRecord.autopayVaults));
 assertAutopayWalletRisk(open.summary,member);
 assertAutopayWalletIntent(open.summary,terms,{action:'autopay-open',shop:shop.id,tier:'sPlus',lovelace:'2000000',cycles:2},member.snapshot,address(member.identity));
 assert.throws(()=>assertAutopayWalletIntent({...open.summary,feeBudgetLovelace:'1000000'},terms,{action:'autopay-open',shop:shop.id,tier:'sPlus',lovelace:'2000000',cycles:2},member.snapshot,address(member.identity)));
 await mine(live,open,member);height+=7;
 let proof=await live.observe(id),view=live.display(id,proof);
 assert.equal(view.refundableLovelace,'11000000');assert.equal(view.remainingLovelace,'4000000');assert.equal(view.networkFeePaidLovelace,'0');
 assert.equal(view.eligible,false);assert.equal((await account.revenue(chainRecord,shop.id)).total,'0');
 now=open.state.firstDue+1000;
 proof=await live.observe(id);
 const charge=await live.quote('charge',{wallet:keeper.snapshot,vaultId:id,latest:proof.latest,head:await live.clock()});
 const fee=BigInt(charge.summary.feeLovelace);
 assert(fee>0n&&fee<1000000n);
 const body=cst.Transaction.fromCbor(charge.summary.unsignedCbor).body();
 assert.equal(body.inputs().values().length,1);assert.equal(body.outputs().length,2);
 assert.equal(body.collateral().values().length,1);assertAutopayWalletRisk(charge.summary,keeper);
 assert.equal(body.outputs()[0].amount().coin(),2000000n);
 const successor=decodeVault(body.outputs()[1].datum().asInlineData().toCbor(),period,memberFeeScheme);
 assert.equal(BigInt(successor.feeRemaining),2000000n-fee);
 assert.equal(body.outputs()[1].amount().coin(),9000000n-fee);
 assertMemberFeeChargeBody(body,proof.latest,terms.policy,terms.scriptAddress,period,timing.timeAt(charge.summary.expiresAtSlot));
 assert.throws(()=>assertMemberFeeChargeBody(body,{...proof.latest,state:{...proof.latest.state,feeRemaining:'1000000'}},terms.policy,terms.scriptAddress,period,timing.timeAt(charge.summary.expiresAtSlot)));
 await mine(live,charge,keeper);
 assert.equal((await account.revenue(chainRecord,shop.id)).total,'0');
 height+=7;proof=await live.observe(id);view=live.display(id,proof);
 assert.equal(view.networkFeePaidLovelace,String(fee));assert.equal(view.feeRemainingLovelace,String(2000000n-fee));assert.equal(view.refundableLovelace,String(9000000n-fee));
 assert.equal(view.eligible,true);assert.equal((await account.revenue(chainRecord,shop.id)).total,'2000000');
 const chargeRow=history.at(-1);chargeRow.fee=String(fee+1n);await assert.rejects(()=>account.revenue(chainRecord,shop.id),/vault-fee-evidence/);chargeRow.fee=String(fee);
 fail=true;await assert.rejects(()=>account.access(chainRecord,shop.id,member.identity));fail=false;
 const cancel=await live.quote('cancel',{wallet:member.snapshot,vaultId:id,latest:proof.latest,head:await live.clock()});
 assert.equal(cancel.summary.refundLovelace,String(9000000n-fee));assert.equal(cancel.summary.feeRemainingLovelace,String(2000000n-fee));
 assertAutopayWalletIntent(cancel.summary,terms,{action:'autopay-cancel',vaultId:id,refundLovelace:cancel.summary.refundLovelace},member.snapshot,address(member.identity));
 await mine(live,cancel,member);height+=7;proof=await live.observe(id);view=live.display(id,proof);
 assert.equal(view.state,'cancelled');assert.equal(view.eligible,true);assert.equal(view.refundableLovelace,'0');assert.equal(view.feeRemainingLovelace,'0');assert.equal(view.networkFeePaidLovelace,String(fee));
 assert.equal((await account.revenue(chainRecord,shop.id)).total,'2000000');assert.equal((await account.access(chainRecord,shop.id,member.identity)).length,1);
 now=view.paidUntil+1000;assert.equal((await account.access(chainRecord,shop.id,member.identity)).length,0);
 // API fixture uses real quote and witnessed assembly, CAS reservation, versioned
 // status, and mixed legacy row inspection; no v1 row may be charged by new keeper.
 let stored=chainRecord,rev=0,sequence=0,allowV2Enrollment=true;
 const tickets=new Map(),apiDependencies={
   accounting:account,manualBlocks:()=>false,read:async()=>({state:stored,version:rev}),
   write:async(v,next)=>{if(v!==rev)return false;assert(validAutopayRows(next.autopayVaults));stored=next;rev++;return true;},
   retryDelay:async()=>{},clock:()=>now,mac,allowsPayPortfolio:()=>true,enrollmentAllowed:()=>allowV2Enrollment,
   open:(_purpose,ticket)=>tickets.get(ticket),seal:(_purpose,claims)=>{const key=String(++sequence);tickets.set(key,claims);return key;},
   reply:body=>({http:200,...body}),reject:(code,http=400)=>({http,code})
 };
 const api=createAutopayApi({autopay:live,...apiDependencies});
 const oldApi=createAutopayApi({autopay:legacy,...apiDependencies});
 const legacyInput={wallet:legacyMember.snapshot,shop:shop.id,tier:'sPlus',lovelace:'2000000',cycles:2};
 const oldOpen=await oldApi('open-quote',legacyInput,'https://fixture.test');
 assert.equal(oldOpen.http,200);
 const oldAssemble=await oldApi('assemble',{ticket:oldOpen.ticket,witness:legacyMember.witness(oldOpen.txHash)},'https://fixture.test');
 assert.equal(oldAssemble.http,200);
 assert.equal(oldAssemble.recoveryReceipt.scheme,'dyad-autopay-v1');
 assert.equal(stored.autopayVaults.at(-1).scheme,undefined);
 assert.equal((await api('open-quote',legacyInput,'https://fixture.test')).code,'autopay-open-pending');
 const oldKeeperPage=await api('keeper-vaults',{},'https://fixture.test');
 assert(!oldKeeperPage.vaults.some(v=>v.vaultId===oldOpen.vaultId));
 const oldTicket=tickets.get(oldOpen.ticket);
 const oldBody=cst.Transaction.fromCbor(oldAssemble.signedCbor).body();
 const oldVaultOutput=oldBody.outputs().find(o=>o.toCore().address===legacy.terms.scriptAddress);
 const oldState=decodeVault(oldVaultOutput.datum().asInlineData().toCbor(),period);
 await mine(legacy,{preview:oldTicket.preview,summary:oldOpen,state:oldState},legacyMember);height+=7;
 assert.equal((await api('status',{vaultId:oldOpen.vaultId},'https://fixture.test')).recoveryReceipt.scheme,'dyad-autopay-v1');
 assert.equal((await api('charge-quote',{wallet:keeper.snapshot,vaultId:oldOpen.vaultId},'https://fixture.test')).code,'autopay-not-spendable');
 allowV2Enrollment=false;
 assert.equal((await api('terms',{},'https://fixture.test')).enrollmentOpen,false);
 const oldCancel=await api('cancel-quote',{wallet:legacyMember.snapshot,vaultId:oldOpen.vaultId},'https://fixture.test');
 assert.equal(oldCancel.http,200);assert.equal(oldCancel.scheme,'dyad-autopay-v1');assert.equal(oldCancel.refundLovelace,'9000000');
 const oldCancelAssemble=await api('assemble',{ticket:oldCancel.ticket,witness:legacyMember.witness(oldCancel.txHash)},'https://fixture.test');
 assert.equal(oldCancelAssemble.http,200);
 // A separately scoped actual v2 open/assemble uses no prior reservation.
 allowV2Enrollment=true;
 const freshShop={...shop,id:'cd'.repeat(16)};
 stored={...stored,shops:[shop,freshShop]};
 const newer={...legacyInput,shop:freshShop.id};
 const newOpen=await api('open-quote',newer,'https://fixture.test');
 assert.equal(newOpen.http,200);assert.equal(newOpen.scheme,memberFeeScheme);
 // Same seed as live registered legacy vault cannot be reused even across shops.
 assert.equal((await api('assemble',{ticket:newOpen.ticket,witness:legacyMember.witness(newOpen.txHash)},'https://fixture.test')).code,'autopay-open-pending');
 const freshOpen=await api('open-quote',{...newer,wallet:newMember.snapshot},'https://fixture.test');assert.equal(freshOpen.http,200);
 const freshSigned=await api('assemble',{ticket:freshOpen.ticket,witness:newMember.witness(freshOpen.txHash)},'https://fixture.test');
 assert.equal(freshSigned.http,200);assert.equal(freshSigned.recoveryReceipt.scheme,memberFeeScheme);
 assert.equal(stored.autopayVaults.at(-1).scheme,memberFeeScheme);
 // Once V3 public UI is exposed, existing V2 renewals remain permitted;
 // only new V2 enrollment is closed. Use exact synthetic V2 ledger state.
 const freshTicket=tickets.get(freshOpen.ticket),freshBody=cst.Transaction.fromCbor(freshSigned.signedCbor).body();
 const freshVault=freshBody.outputs().find(o=>o.toCore().address===live.terms.scriptAddress);
 const freshState=decodeVault(freshVault.datum().asInlineData().toCbor(),period,memberFeeScheme);
 await mine(live,{preview:freshTicket.preview,summary:freshOpen,state:freshState},newMember);height+=7;
 allowV2Enrollment=false;
 assert.equal((await api('terms',{},'https://fixture.test')).enrollmentOpen,false);
 assert.equal((await api('open-quote',newer,'https://fixture.test')).code,'autopay-enrollment-paused');
 now=freshState.firstDue+1000;
 const existingRenew=await api('charge-quote',{wallet:keeper.snapshot,vaultId:freshOpen.vaultId},'https://fixture.test');
 assert.equal(existingRenew.http,200);
 const renewSigned=await api('assemble',{ticket:existingRenew.ticket,witness:keeper.witness(existingRenew.txHash)},'https://fixture.test');
 assert.equal(renewSigned.http,200);


 console.log('member-fee real local Plutus',period,terms.policy,'settlement fee',String(fee),'exact merchant credit/refund, collateral only, confirmed access and fail-closed fee evidence OK');
}
function assertAutopayWalletRisk(summary,w){assert.equal(assertAutopayQuoteRisk(summary,address(w.identity),w.snapshot.utxos),true);}
