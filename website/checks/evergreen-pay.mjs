import assert from 'node:assert/strict';
import {createEvergreen,emptyEvergreen,checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
import {evaluateEligibility} from '../core/scripts/evergreen-policy.mjs';
import {payMerchantRevenue,payTermMs} from '../core/scripts/evergreen-pay.mjs';

const owner='00'+'12'.repeat(28)+'34'.repeat(28);
const member='00'+'56'.repeat(28)+'78'.repeat(28);
const other='00'+'ab'.repeat(28)+'cd'.repeat(28);
const second='00'+'de'.repeat(28)+'ef'.repeat(28);
const origin='https://fixture.invalid';
const settings={name:'Dyad',offers:[{id:'sPlus',perks:'Stake',lovelace:'13000000',enabled:true}],
  payOffers:[{id:'sPlus',perks:'Pay',lovelace:'3500000',enabled:true},{id:'sPro',perks:'Draft',lovelace:'4000000',enabled:false}]};
let state=emptyEvergreen(),revision=0,now=1760000000000,slot=1000,serial=0,chainProof={status:'awaiting-index'};
const store={
  async read(){return {state:structuredClone(state),version:revision};},
  async write(v,next){if(v!==revision)return false;state=checkEvergreenState(structuredClone(next));revision++;return true;}
};
const hash=()=>String(++serial).padStart(64,'0');
const preview=(action,meta)=>({action,network:'preprod',unsignedCbor:'00',txHash:hash(),expiresAtSlot:slot+120,
  feeLovelace:'170000',previewRecord:{fixture:true},...meta});
const chain={
  tip:async()=>({slot,epoch:10,height:800}),
  verifyMerchant:async()=>true,
  registered:async()=>true,
  hasPosition:async()=>false,
  observe:async()=>({positions:[]}),
  merchantRevenue:async()=>({principalLovelace:'50000000'}),
  observeMany:async owners=>{
    assert.deepEqual(owners.map(o=>o.payment),[owner.slice(2,58)]);
    return new Map();
  },
  join:async(_w,_owner,tier)=>preview('join',{principalLovelace:tier.lovelace}),
  pay:async(_w,merchant,lovelace,invoice)=>{
    assert([owner.slice(2,58),second.slice(2,58)].includes(merchant.payment));
    assert.equal(invoice[0],'dyad-pay-v1');
    return preview('pay',{lovelace,recipientAddress:'merchant-test-address'});
  },
  assemble:async(p,witness)=>{assert.equal(witness,'fixture-witness');return {txHash:p.txHash,signedCbor:'00'};},
  payReceipt:async(expected,subject)=>{
    assert(expected.txHash);
    assert.equal(subject.payment,member.slice(2,58));
    return chainProof;
  }
};
const handle=createEvergreen({store,secret:Buffer.alloc(32,3),chain,clock:()=>now,
  verifyProof:(signature,address,message)=>signature?.address===address&&signature?.msg===message.toString('hex')});
const call=async(path,body,requestOrigin=origin)=>{
  const r=await handle(new Request(origin+'/api/v2/evergreen'+path,body?
    {method:'POST',headers:{'content-type':'application/json',origin:requestOrigin},body:JSON.stringify(body)}:{}));
  return {...await r.json(),http:r.status};
};
const wallet=(changeAddress=member)=>({networkId:0,changeAddress,utxos:[]});
async function challenge(operation,address,fields={}) {
  return call('/challenge',{operation,address,...fields});
}
async function prove(c,address){return call('/prove',{challenge:c.challenge,signature:{address,msg:c.message}});}
async function portfolio(address=member) {
  const claim=await challenge('pay-portfolio',address);
  const pass=await prove(claim,address);
  assert.equal(pass.http,200);
  assert.equal((await prove(claim,address)).code,'used');
  return pass.accessPass;
}
assert.equal((await prove(await challenge('register',owner,{name:'Dyad'}),owner)).http,200);
const initial=await challenge('publish',owner,settings);
const description=Buffer.from(initial.message,'hex').toString();
assert.match(description,/13000000 lovelace/);
assert.match(description,/3500000 lovelace/);
assert.match(description,/disabled/);
assert.equal((await prove(initial,other)).http,403);
const publish=await prove(initial,owner);
assert.equal(publish.http,200);
assert.equal(publish.profile.payOffers[1].enabled,false);
const [listed]=(await call('')).listings;
assert.equal(listed.offers[0].lovelace,'13000000');
assert.equal(listed.payOffers.length,1);
const shop=listed.id;
const request={shop,tier:'sPlus',lovelace:'3500000',wallet:wallet()};
assert.equal((await call('/pay-quote',request,'https://other.invalid')).http,403);
assert.equal((await call('/pay-quote',{...request,tier:'sPro',lovelace:'4000000'})).code,'not-listed');
assert.equal((await call('/pay-quote',{...request,lovelace:'3500001'})).code,'price-changed');
assert.equal((await call('/pay-quote',{...request,wallet:wallet(owner)})).code,'same-role');

const stake={action:'join',shop,tier:'sPlus',lovelace:'13000000',wallet:wallet()};
assert.equal((await call('/quote',{...stake,lovelace:'10000000'})).code,'price-changed');
const stakeDraft=await call('/quote',stake);
assert.equal(stakeDraft.principalLovelace,'13000000');
let [a,b]=await Promise.all([call('/pay-quote',request),call('/pay-quote',request)]);
assert.notEqual(a.txHash,b.txHash);
const assemble=ticket=>call('/pay-assemble',{ticket,witness:'fixture-witness'});
const first=await Promise.all([assemble(a.ticket),assemble(b.ticket)]);
assert.deepEqual(first.map(x=>x.http).sort(),[200,409]);
if(first[1].http===200)[a,b]=[b,a];
assert.equal((await assemble(a.ticket)).txHash,a.txHash);
assert.equal((await call('/pay-status',request)).pendingTxHash,a.txHash);
const accessPass=await portfolio();
const beforeRead=revision;
assert.equal((await call('/pay-positions',{wallet:wallet()})).http,403);
assert.equal((await call('/pay-positions',{wallet:wallet(other),accessPass})).http,403);
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass},'https://other.invalid')).http,403);
assert.deepEqual((await call('/pay-positions',{wallet:wallet(),accessPass})).memberships,[{
  shop,merchantName:'Dyad',state:'pending',tier:'sPlus',lovelace:'3500000',expiresAt:null,lastExpiredAt:null,
  pendingTxHash:a.txHash,pendingTier:'sPlus',pendingLovelace:'3500000',public:true
}]);
assert.equal(revision,beforeRead);
assert.deepEqual((await call('/pay-positions',{wallet:wallet(other),accessPass:await portfolio(other)})).memberships,[]);
assert.equal((await call('/pay-confirm',{...request,txHash:a.txHash,wallet:wallet(other)})).http,404);
assert.equal((await call('/pay-confirm',{...request,txHash:a.txHash})).status,'awaiting-index');
assert.equal((await prove(await challenge('pay-access',member,{shop}),member)).state,'inactive');

chainProof={status:'unverified'};
assert.equal((await call('/pay-confirm',{...request,txHash:a.txHash})).code,'pay-unverified');
chainProof={status:'confirmed',confirmedAt:now};
const paid=await Promise.all(Array.from({length:2},()=>call('/pay-confirm',{...request,txHash:a.txHash})));
assert(paid.every(x=>x.status==='confirmed'&&x.expiresAt===now+payTermMs));
assert.equal(state.payments.length,1);
const access=await prove(await challenge('pay-access',member,{shop}),member);
assert.equal(access.tier,'sPlus');
assert.equal((await call('/pay-access-check',{accessPass:access.accessPass})).state,'eligible');
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass:access.accessPass})).http,403);
assert.equal((await call('/access-check',{accessPass:access.accessPass})).http,403);
assert.equal((await call('/position',request)).state,'inactive');
const funds=(lovelace,custom)=>({tier:'sPlus',lovelace,custom,live:true,epoch:8,confirmed:true});
const snapshot={offers:settings.offers,activeEpoch:10,activeStake:'50000000'};
assert.equal(evaluateEligibility({...snapshot,positions:[funds('10000000',false)]}).tier,null);
assert.equal(evaluateEligibility({...snapshot,positions:[funds('13000000',true)]}).tier,'sPlus');
assert.equal(evaluateEligibility({...snapshot,offers:[{...settings.offers[0],enabled:false}],
  positions:[funds('13000000',true)]}).tier,null);

const priceChanged=await prove(await challenge('publish',owner,{
  ...settings,offers:[{...settings.offers[0],lovelace:'14000000'}]
}),owner);
assert.equal(priceChanged.http,200);
assert.equal((await call('/assemble',{ticket:stakeDraft.ticket,witness:'fixture-witness'})).code,'price-changed');
const pendingPrice=await call('/pay-quote',request);
assert.equal((await prove(await challenge('publish',owner,{name:'Dyad',payOffers:[{...settings.payOffers[0],lovelace:'3600000'}]}),owner)).http,200);
assert.equal((await assemble(pendingPrice.ticket)).code,'price-changed');
assert.equal((await call('')).listings[0].offers[0].lovelace,'14000000');

const updated={...request,lovelace:'3600000'};
now+=86400000;slot+=200;
const renewal=await call('/pay-quote',updated);
await assemble(renewal.ticket);
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass})).http,403);
const renewPass=await portfolio();
const [renewing]=(await call('/pay-positions',{wallet:wallet(),accessPass:renewPass})).memberships;
assert.equal(renewing.state,'eligible');
assert.equal(renewing.lovelace,'3500000');
assert.equal(renewing.pendingLovelace,'3600000');
assert.equal(renewing.pendingTxHash,renewal.txHash);
chainProof={status:'confirmed',confirmedAt:now};
assert.equal((await call('/pay-confirm',{...updated,txHash:renewal.txHash})).expiresAt,paid[0].expiresAt+payTermMs);
const closing=await call('/pay-quote',updated);
await assemble(closing.ticket);
chainProof={status:'expired'};
assert.equal((await call('/pay-confirm',{...updated,txHash:closing.txHash})).status,'expired');
assert.equal((await call('/pay-status',updated)).pendingTxHash,null);

assert.equal((await prove(await challenge('unlist',owner),owner)).http,200);
assert.equal((await call('/pay-quote',updated)).code,'not-listed');
assert.equal((await call('/pay-status',updated)).state,'eligible');
const ownerPass=await portfolio(owner);
assert.equal((await call('/merchant-revenue',{wallet:wallet(owner),accessPass:renewPass})).http,403);
assert.deepEqual((await call('/merchant-revenue',{wallet:wallet(owner)})).revenue,{principalLovelace:'50000000'});
assert.deepEqual((await call('/merchant-revenue',{wallet:wallet(owner),accessPass:ownerPass})).revenue,{
  principalLovelace:'50000000',payConfirmedTotal:'7100000',payConfirmedCount:2,payActiveMembers:1,payRevenueCoverage:'all-recorded'
});
assert.equal((await prove(await challenge('register',second,{name:'Only Pay'}),second)).http,200);
assert.equal((await prove(await challenge('publish',second,{name:'Only Pay',payOffers:settings.payOffers}),second)).http,200);
const shop2=(await call('')).listings[0].id;
const secondShop={...request,shop:shop2};
const secondQuote=await call('/pay-quote',secondShop);
assert.equal((await assemble(secondQuote.ticket)).http,200);
const both=(await call('/pay-positions',{wallet:wallet(),accessPass:renewPass})).memberships;
assert.deepEqual(both.map(row=>[row.shop,row.state,row.public]).sort(),[[shop,'eligible',false],[shop2,'pending',true]].sort());
assert.equal((await call('/positions',{wallet:wallet()})).http,200);
assert.equal(payMerchantRevenue({...state,payRevenue:undefined},shop,now).payRevenueCoverage,'retained-plus-new');
now=paid[0].expiresAt+payTermMs+1;
assert.equal((await call('/pay-status',updated)).state,'inactive');
const afterExpiry=(await call('/pay-positions',{wallet:wallet(),accessPass:await portfolio()})).memberships;
assert.equal(afterExpiry.find(row=>row.shop===shop).state,'expired');
assert.equal(afterExpiry.find(row=>row.shop===shop2).state,'pending');
now+=payTermMs+1;
const onlyPending=(await call('/pay-positions',{wallet:wallet(),accessPass:await portfolio()})).memberships;
assert.deepEqual(onlyPending.map(row=>row.shop),[shop2]);
assert.deepEqual(payMerchantRevenue({...state,payments:[]},shop,now),{
  payConfirmedTotal:'7100000',payConfirmedCount:2,payActiveMembers:0,payRevenueCoverage:'all-recorded'
});
console.log('Pay routes: authenticated publish, amount changes, matching wallet, concurrent reservations and confirmations, renewal, expiry and stake isolation.');

const sessionStart=now;
const portfolioTTL=8*60*60*1000;
const login=await prove(await challenge('pay-portfolio',member),member);
assert.equal(login.accessPassExpiresAt,sessionStart+portfolioTTL);
now=sessionStart+portfolioTTL-1;
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass:login.accessPass})).http,200);
now++;
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass:login.accessPass})).http,403);
const revocable=await portfolio();
const separate=await portfolio();
assert.equal((await call('/pay-portfolio-revoke',{wallet:wallet(other),accessPass:revocable})).http,403);
assert.equal((await call('/pay-portfolio-revoke',{wallet:wallet(),accessPass:revocable},'https://other.invalid')).http,403);
assert.equal((await call('/pay-portfolio-revoke',{wallet:wallet(),accessPass:revocable})).revoked,true);
assert.equal((await call('/pay-portfolio-revoke',{wallet:wallet(),accessPass:revocable})).revoked,true);
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass:revocable})).http,403);
assert.equal((await call('/pay-positions',{wallet:wallet(),accessPass:separate})).http,200);
assert.equal((await call('/pay-access-check',{accessPass:separate})).http,403);
assert.notEqual((await call('/pay-assemble',{ticket:separate,witness:'fixture-witness'})).http,200);
console.log('Pay portfolio: fixed 8-hour session, wallet and origin binding, scoped and independent revocation.');
