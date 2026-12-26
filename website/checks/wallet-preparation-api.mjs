import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {createPayWalletApi} from '../core/scripts/pay-wallet-api.mjs';
import {createWalletPreparationApi,validPreparationRows,preparationBlocks,preparationFailureTicket} from '../core/scripts/wallet-preparation-api.mjs';
const host='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
let state={},version=0,slot=1000,now=1000,proofStatus='pending',unspent=true,serial=0,assemblyCount=0,v3Busy=false,needsPreparation=true;
const secret=Buffer.alloc(32,7),mac=(p,d)=>createHmac('sha256',secret).update(p+':'+d).digest();
const seal=(p,q)=>{const d=Buffer.from(JSON.stringify(q)).toString('base64url');return d+'.'+mac(p,d).toString('hex');};
const open=(p,t,o)=>{try{const [d,s]=t.split('.'),q=JSON.parse(Buffer.from(d,'base64url'));return s===mac(p,d).toString('hex')&&q.origin===o&&q.expires>now?q:null;}catch{return null;}};
const config={uiEnabled:true,walletPreparationEnabled:false};
const reply=x=>({status:200,...x}),reject=(code,status=400)=>({status,code});
const wallet={networkId:0,changeAddress:'00'+'11'.repeat(28)+'22'.repeat(28)};
const input={wallet,accessPass:'mock-pass',lovelace:'20000000'};
Object.assign(input,preparationFailureTicket({action:'open-quote',input,origin:host,seal,clock:()=>now}));
const ledger={address:x=>x,tip:async()=>({slot}),proof:async()=>{if(!unspent)throw Error('spent');return [];},confirm:async()=>({state:proofStatus})};
const api=createWalletPreparationApi({config,mac,seal,open,allowsPayPortfolio:i=>i.accessPass==='mock-pass'||i.accessPass==='second-session',
 read:async()=>({state,version}),write:async(v,next)=>{if(v!==version)return false;assert(validPreparationRows(next.walletPreparations));version++;state=next;return true;},clock:()=>now,ledger,
 build:async()=>({summary:{network:'preprod',action:'prepare-wallet',txHash:(++serial).toString(16).padStart(64,'0'),validFromSlot:slot,expiresAtSlot:slot+120,changeLovelace:'44829791',inputs:[{txHash:'ab'.repeat(32),outputIndex:0}]},previewRecord:{mock:true}}),
 assemble:async()=>{assemblyCount++;return {signedCbor:'fixture-only'};},verifyAssembly:async()=>{},blocksV3:async()=>v3Busy,recheckFailure:async()=>needsPreparation,reply,reject});
assert.equal((await api('quote',input,host)).code,'wallet-preparation-disabled');
config.walletPreparationEnabled=true;
assert.equal((await api('quote',input,'https://example.com')).status,503);
assert.equal((await api('quote',{...input,accessPass:'bad'},host)).status,403);
assert.equal((await api('quote',{...input,failureTicket:'forged'},host)).status,403);
needsPreparation=false;assert.equal((await api('quote',input,host)).code,'wallet-preparation-not-required');needsPreparation=true;
const q1=await api('quote',input,host),q2=await api('quote',input,host);assert.notEqual(q1.txHash,q2.txHash);
const request=ticket=>({...input,ticket,witness:'test'});
assert.equal((await api('assemble',request(q1.ticket),host)).status,409);
assert.equal(assemblyCount,0);
assert.equal((await api('reserve',{...request(q1.ticket),accessPass:'second-session'},host)).status,409);
assert.equal((await api('reserve',{...request(q1.ticket),wallet:{...wallet,changeAddress:'00'+'33'.repeat(28)+'22'.repeat(28)}},host)).status,409);
const parallel=await Promise.all([api('reserve',request(q1.ticket),host),api('reserve',request(q2.ticket),host)]);
assert.equal(parallel.filter(x=>x.reserved).length,1);
assert.equal(state.walletPreparations.length,1);
const winner=parallel[0].reserved?q1:q2,loser=parallel[0].reserved?q2:q1;
assert.equal((await api('reserve',request(winner.ticket),host)).txHash,winner.txHash);
assert.equal((await api('assemble',request(loser.ticket),host)).status,409);
assert.equal((await api('assemble',request(winner.ticket),host)).txHash,winner.txHash);
unspent=false;assert.equal((await api('assemble',request(winner.ticket),host)).status,503);unspent=true;
slot=winner.expiresAtSlot;assert.equal((await api('assemble',request(winner.ticket),host)).status,503);
assert.equal((await api('status',input,host)).receipt.txHash,winner.txHash);
assert.equal((await api('quote',input,host)).status,409);
proofStatus='expired-unconfirmed';slot+=121;assert.equal((await api('status',input,host)).state,'expired-unconfirmed');const fresh=await api('quote',input,host);assert.equal((await api('reserve',request(fresh.ticket),host)).reserved,true);
assert.equal(state.walletPreparations[0].txHash,fresh.txHash);
assert.equal((await api('assemble',request(winner.ticket),host)).status,409);
console.log('Disabled default, origin/session/owner, parallel CAS winner, idempotency, no unreserved assembly, spent/expired fail closed, exact retirement/replay fixture PASS.');

const v3=createPayWalletApi({walletChain:{terms:{},clock:async()=>({slot}),assemble:async()=>({signedCbor:'fixture'})},
 accounting:{ownerKey:()=> 'fixture'},legacyBlocks:async()=>false,read:async()=>({state,version}),write:async()=>{throw Error('fenced write');},retryDelay:async()=>{},clock:()=>now,seal,open,reply,reject,allowsPayPortfolio:()=>true,config:{uiEnabled:true,writesEnabled:true},preparationFence:(s,owner)=>preparationBlocks(s,mac,owner)});
for(const action of ['open','topup','withdraw','mandate','cancel','prune','close']){
 const result=await v3(action+'-quote',input,host);assert.equal(result.code,'wallet-preparation-pending');
}
v3Busy=true;assert.equal((await api('quote',input,host)).code,'pending-confirmation');
console.log('All seven V3 owner mutation quotes fenced by durable preparation row; reverse V3 pending fence checked.');
