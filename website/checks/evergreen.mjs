import assert from 'node:assert/strict';
import {canonicalWriteETag} from '../core/scripts/blob-cas.mjs';
assert.equal(canonicalWriteETag('W/"abc"','"abc"'),'"abc"');
assert.equal(canonicalWriteETag('"abc"','"def"'),null);
assert.equal(canonicalWriteETag('"abc"','W/"abc"'),null);
assert.equal(canonicalWriteETag('"abc"','"abc"'),'"abc"');
import {createEvergreen,checkEvergreenState,emptyEvergreen} from '../core/scripts/evergreen-core.mjs';
import {evaluateEligibility,tiers,version} from '../core/scripts/evergreen-policy.mjs';

const owner='00'+'11'.repeat(28)+'22'.repeat(28);
const member='00'+'33'.repeat(28)+'44'.repeat(28);
const otherOwner='00'+'55'.repeat(28)+'66'.repeat(28);
const origin='https://fixture.invalid';
const offer=tiers.map(({id})=>({id,perks:id+' test perks'}));
let slot=500;
const tip=()=>({epoch:10,slot,height:100});
const position=(tier,epoch=8)=>({tier:tier.id,lovelace:tier.lovelace,live:true,confirmed:true,epoch,txHash:'09'.repeat(32),outputIndex:0});
let history=emptyEvergreen(),revision=null,clock=50000,transientConflicts=0;
const successfulVersions=[];
let txStatus={activeEpoch:null,activeStake:null,positions:[]},otherStatus=structuredClone(txStatus),delegationVerified=true,currentlyDelegated=true,stakeQueryFailures=0;
const store={
  async read(){return {state:structuredClone(history),version:revision};},
  async write(version,state){
    if(transientConflicts>0){transientConflicts--;return false;}
    if(version!==revision)return false;
    history=checkEvergreenState(structuredClone(state));
    successfulVersions.push(version);
    revision=(revision??0)+1;
    return true;
  }
};
const txId='89'.repeat(32);
const holder=async(address,message)=>({address,message:message.toString('hex')});
const chain={tip,merchantRevenue:async owner=>{assert.equal(owner.payment,'11'.repeat(28));assert.equal(owner.stake,'22'.repeat(28));return {memberCount:3,principalLovelace:'150000000',accountAvailableLovelace:'70743390'};},registered:async()=>{if(stakeQueryFailures>0){stakeQueryFailures--;throw Error("temporary provider outage");}return currentlyDelegated;},verifyMerchant:async()=>delegationVerified,observe:async()=>structuredClone(txStatus),
  hasPosition:async(o)=>Boolean((o.payment==='55'.repeat(28)?otherStatus:txStatus).positions.length),
  observeMany:async(owners)=>new Map(owners.map(o=>[o.payment,structuredClone(o.payment==='55'.repeat(28)?otherStatus:txStatus)])),
  join:async(_w,_o,tier)=>({action:'join',network:'preprod',txHash:tiers.findIndex(item=>item.id===tier.id).toString().repeat(64),expiresAtSlot:slot+1,unsignedCbor:'00',
    principalLovelace:tier.lovelace,previewRecord:{fixture:true}}),
  exit:async(_w,hash,out)=>({action:'exit',network:'preprod',txHash:hash,expiresAtSlot:slot+1,unsignedCbor:'00',
    previewRecord:{out}}),
  assemble:async(preview,witness)=>{
    assert.equal(witness,'synthetic-witness');
    return {txHash:preview.txHash,signedCbor:'00'};
  }};
const handler=createEvergreen({store,chain,secret:Buffer.alloc(32,1),clock:()=>clock,
  verifyProof:(signature,address,message)=>signature?.address===address && signature.message===message.toString('hex')});
const http=(path='',body,header=origin)=>handler(new Request(origin+'/api/v2/evergreen'+path,body
  ? {method:'POST',headers:{origin:header,'content-type':'application/json'},body:JSON.stringify(body)}:{}));
const challenge=async(operation,address,other={})=>{
  const result=await http('/challenge',{operation,address,...other});
  assert.equal(result.status,200);
  return result.json();
};
const proof=(c,address)=>http('/prove',{challenge:c.challenge,signature:{address,message:c.message}});
const wallet=changeAddress=>({networkId:0,changeAddress,utxos:[]});

assert.deepEqual((await (await http()).json()).listings,[]);
assert.equal((await http('/challenge',{operation:'publish',address:owner,name:'Dyad',offers:[{id:'sBronze',perks:'invalid'}]})).status,400);
assert.equal((await http('/challenge',{operation:'profile',address:owner},'https://other.invalid')).status,403);
const premature=await challenge('publish',owner,{name:'Dyad',offers:offer});
assert.equal((await (await proof(premature,owner)).json()).code,'merchant-unregistered');
const registration=await challenge('register',owner,{name:'Dyad'});
assert.equal((await proof(registration,member)).status,403);
delegationVerified=false;
assert.equal((await (await proof(registration,owner)).json()).code,'merchant-proof');
delegationVerified=true;
const registered=await proof(registration,owner);
assert.equal(registered.status,200);
assert.deepEqual((await registered.json()).profile.offers,[]);
assert.deepEqual((await (await http()).json()).listings,[]);
assert.equal((await (await proof(await challenge('register',owner,{name:'Other'}),owner)).json()).code,'already-registered');
assert.equal((await (await proof(await challenge('publish',owner,{name:'Other',offers:offer}),owner)).json()).code,'merchant-name-locked');
assert.equal((await (await proof(await challenge('profile',owner),owner)).json()).profile.name,'Dyad');
const publishing=await challenge('publish',owner,{name:'Dyad',offers:offer});
assert.equal((await proof(publishing,member)).status,403);
currentlyDelegated=false;
assert.equal((await (await proof(publishing,owner)).json()).code,'stake-registration');
currentlyDelegated=true;
// An already bound merchant must not need to retrieve old delegation transactions again.
delegationVerified=false;
stakeQueryFailures=2;
assert.equal((await (await proof(publishing,owner)).json()).code,'stake-query-unavailable');
stakeQueryFailures=1;
transientConflicts=3;
const simultaneous=await Promise.all([proof(publishing,owner),proof(publishing,owner)]);
delegationVerified=true;
assert.deepEqual(simultaneous.map(r=>r.status).sort(),[200,409]);
assert.deepEqual(successfulVersions,[null,1,2]);
assert.equal((await (await proof(publishing,owner)).json()).code,'used');
const {listings}=await (await http()).json();
assert.equal(listings.length,1);
assert.doesNotMatch(JSON.stringify(listings),/11111111|22222222|invite|publication|expires/);
const [{id:shop,offers}]=listings;
assert.equal((await (await http('/public-profile',{wallet:wallet(member)})).json()).profile,null);
assert.equal((await (await http('/public-profile',{wallet:wallet(owner)})).json()).profile.id,shop);
assert.equal((await (await http('/public-profile',{wallet:wallet('00'+'11'.repeat(28)+'aa'.repeat(28))})).json()).profile,null);
assert.equal((await http('/merchant-revenue',{wallet:wallet(member)})).status,404);
assert.equal((await http('/merchant-revenue',{wallet:wallet('00'+'11'.repeat(28)+'aa'.repeat(28))})).status,404);
assert.equal((await http('/merchant-revenue',{wallet:wallet(owner)},'https://other.invalid')).status,403);
const revenue=await (await http('/merchant-revenue',{wallet:wallet(owner)})).json();
assert.equal(revenue.revenue.memberCount,3);
assert.doesNotMatch(JSON.stringify(revenue),/11111111|22222222/);
assert.deepEqual(offers.map(x=>[x.lovelace,x.mainnetAda]),[['10000000',1000],['50000000',5000],['200000000',20000]]);
for (const tier of tiers) {
  const quote=await (await http('/quote',{action:'join',shop,tier:tier.id,wallet:wallet(member)})).json();
  assert.equal(quote.principalLovelace,tier.lovelace);
  assert.equal((await http('/assemble',{ticket:quote.ticket,witness:'synthetic-witness'})).status,200);
  assert.equal((await (await http('/quote',{action:'join',shop,tier:'sPro',wallet:wallet(member)})).json()).code,'join-pending');
  slot+=122;
}
const q1=await (await http('/quote',{action:'join',shop,tier:'sPlus',wallet:wallet(member)})).json();
const q2=await (await http('/quote',{action:'join',shop,tier:'sPro',wallet:wallet(member)})).json();
const racing=await Promise.all([q1,q2].map(q=>http('/assemble',{ticket:q.ticket,witness:'synthetic-witness'})));
assert.deepEqual(racing.map(r=>r.status).sort(),[200,409]);
slot+=122;
assert.equal((await (await http('/quote',{action:'join',shop,tier:'sPlus',wallet:wallet(owner)})).json()).code,'same-role');
assert.equal((await (await http('/quote',{action:'join',shop,tier:'sPlus',wallet:wallet('00'+'aa'.repeat(28)+'22'.repeat(28))})).json()).code,'same-role');

const status=async()=>await (await http('/position',{shop,wallet:wallet(member)})).json();
const [plus,pro,ultra]=tiers;
txStatus={activeEpoch:9,activeStake:'1000000000',positions:[position(plus),position(ultra)]};
assert.equal((await status()).state,'pending');
assert.equal((await status()).positions[0].reason,'pendingSnapshot');
assert.equal((await (await http('/quote',{action:'join',shop,tier:'sPro',wallet:wallet(member)})).json()).code,'already-subscribed');
assert.equal((await (await http('/positions',{wallet:wallet(member)})).json()).groups[0].merchantName,'Dyad');
assert.equal((await (await http('/positions',{wallet:wallet(owner)})).json()).groups.length,0);
txStatus={...txStatus,activeEpoch:10,activeStake:'9000000'};
assert.equal((await status()).state,'pending');
assert.equal((await status()).positions[0].reason,'pendingEvidence');
txStatus={...txStatus,activeStake:'1000000000',positions:[position(plus),position(pro),position(ultra,9)]};
assert.deepEqual([ (await status()).tier, (await status()).pendingTier ],['sPro','sUltra']);
txStatus.activePoolRate={annualRate:.02,sampleCount:6,fromEpoch:3,toEpoch:8};
txStatus.currentPoolRate={annualRate:.035,sampleCount:6,fromEpoch:3,toEpoch:8};
txStatus.rewardWindow={startMs:1000,endMs:432001000,observedMs:2000};
const rewards=(await (await http('/positions',{wallet:wallet(member)})).json()).groups[0].positions;
assert.equal(rewards[1].rewardRate.annualRate,.02);
assert.equal(rewards[1].rewardActive,true);
assert.equal(rewards[2].rewardRate.annualRate,.035);
assert.equal(rewards[2].rewardWindow,null);
assert.equal(rewards[2].rewardActive,false);
assert.equal(evaluateEligibility({offers:offer,activeEpoch:11,activeStake:'9000000000',
  positions:[{...position(ultra),lovelace:'199999999'}]}).tier,null);
assert.equal(evaluateEligibility({offers:offer,activeEpoch:11,activeStake:'9000000000',
  positions:[{...position(ultra),live:false}]}).state,'inactive');

const access=await challenge('access',member,{shop});
assert.equal((await proof(access,owner)).status,403);
assert.equal((await (await proof(access,member)).json()).tier,'sPro');
txStatus={...txStatus,positions:[]};
assert.equal((await status()).state,'inactive');
assert.equal((await (await proof(await challenge('access',member,{shop}),member)).json()).tier,null);
txStatus={...txStatus,positions:[position(ultra,10)]};
assert.equal((await status()).state,'pending');

await proof(await challenge('register',otherOwner,{name:'Second shop'}),otherOwner);
await proof(await challenge('publish',otherOwner,{name:'Second shop',offers:offer}),otherOwner);
otherStatus={activeEpoch:9,activeStake:'1000000000',positions:[position(pro)]};
assert.deepEqual((await (await http('/positions',{wallet:wallet(member)})).json()).groups.map(g=>g.merchantName).sort(),['Dyad','Second shop']);
// Activation settings are signed by the merchant; existing quotes cannot be
// assembled under changed terms, and access passes fail closed after exit.
const paid=await challenge('publish',owner,{name:'Dyad',offers:offer,activationFee:true});
assert.match(Buffer.from(paid.message,'hex').toString(),/Activation fee: enabled/);
assert.equal((await (await proof(paid,owner)).json()).profile.activationFee,true);
assert.equal((await (await http()).json()).listings.find(x=>x.id===shop).activationFee,true);
txStatus={activeEpoch:10,activeStake:'0',positions:[{...position(pro,10),instantVerified:true,transactionConfirmed:true,activationLovelace:'0'}]};
const immediate=await status();
assert.equal(immediate.state,'eligible');
assert.equal(immediate.positions[0].rewardActive,false);
const pass=await (await proof(await challenge('access',member,{shop}),member)).json();
assert.equal(pass.tier,'sPro');
assert(pass.accessPass);
assert.equal((await (await http('/access-check',{accessPass:pass.accessPass})).json()).tier,'sPro');
txStatus={...txStatus,positions:[]};
assert.equal((await (await http('/access-check',{accessPass:pass.accessPass})).json()).state,'inactive');
txStatus={...txStatus,positions:[position(ultra,10)]};
assert.equal((await status()).state,'pending');
const unlist=await challenge('unlist',owner);
assert.equal((await proof(unlist,owner)).status,200);
assert.equal((await (await http()).json()).listings.length,1);
assert.deepEqual((await (await http('/positions',{wallet:wallet(member)})).json()).groups.map(g=>g.merchantName).sort(),['Dyad','Second shop']);
assert.equal((await (await proof(await challenge('register',owner,{name:'Other'}),owner)).json()).code,'already-registered');
assert.equal((await (await proof(await challenge('publish',owner,{name:'Other',offers:offer}),owner)).json()).code,'merchant-name-locked');
// Clearing tiers must not strand original or unversioned legacy Stake positions.
assert.equal((await proof(await challenge('publish',owner,{name:'Dyad',offers:[]}),owner)).status,200);
const oldShop=history.shops.find(s=>s.id===shop);
assert.equal(oldShop.hadStake,true);
delete oldShop.hadStake;
const foundAfterClear=await (await http('/positions',{wallet:wallet(member)})).json();
assert.equal(foundAfterClear.groups.find(row=>row.shop===shop).positions.length,1);
assert.equal(foundAfterClear.groups.find(row=>row.shop===shop).state,'inactive');
assert.equal((await http('/quote',{action:'join',shop,tier:'sPlus',wallet:wallet(member)})).status,409);
const exit=await http('/quote',{action:'exit',txHash:txId,outputIndex:0,wallet:wallet(member)});
assert.equal(exit.status,200);
assert.equal((await http('/assemble',{ticket:(await exit.json()).ticket,witness:'synthetic-witness'})).status,200);
const expired=await challenge('profile',owner);
clock+=90001;
assert.equal((await proof(expired,owner)).status,403);
assert.equal(history.version,version);
assert.equal(history.shops.length,2);
assert.equal(successfulVersions.filter(v=>v===null).length,1);
assert(successfulVersions.slice(1).every(Number.isSafeInteger));
console.log('Evergreen API fixtures: all tiers, proof, catalog, unlist, exit, actual snapshot gate inputs, downgrade/rejoin and replay passed.');
