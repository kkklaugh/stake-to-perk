import assert from 'node:assert/strict';
import {durableTick,normalPolicy,workerConfig} from './durable.mjs';
const periodMs=2_592_000_000, policy=normalPolicy;
const env={VERCEL_ENV:'production',DYAD_KEEPER_NETWORK:'preprod',DYAD_KEEPER_POLICY_GENERATION:'member-fee-v1',DYAD_KEEPER_MODE:'public',DYAD_KEEPER_ORIGIN:'https://stake-to-perk-preprod.vercel.app',DYAD_KEEPER_TOKEN:'ab'.repeat(32),DYAD_KEEPER_JOURNAL_NAMESPACE:'cd'.repeat(16),DYAD_KEEPER_CATALOG_NAMESPACE:'ef'.repeat(16),DYAD_KEEPER_STORE_ID:'store_keeper123',DYAD_KEEPER_STORE_ADAPTER:'redis',DYAD_KEEPER_RECOVERY_STORE_ID:'store_recovery123',DYAD_KEEPER_RECOVERY_AES_KEY:'ee'.repeat(32),DYAD_KEEPER_RECOVERY_VERIFIED:'1',DYAD_KEEPER_REDIS_DURABILITY_VERIFIED:'1',DYAD_KEEPER_SUBMIT:'1',DYAD_KEEPER_SUBMIT_UNTIL_MS:'10000000'};
const config=workerConfig(env,2000);
assert.match(config.path,/^dyad-private-keeper\/member-fee-v1\/public\/[a-f0-9]{32}\/journal-v1\.json$/);
for(const patch of [{DYAD_KEEPER_NETWORK:'mainnet'},{DYAD_KEEPER_POLICY_GENERATION:'legacy'},{VERCEL_ENV:'preview'},{DYAD_KEEPER_ORIGIN:'https://evil.vercel.app'},{BLOB_READ_WRITE_TOKEN:'bad'},{DYAD_KEEPER_SUBMIT_UNTIL_MS:'1000'},{DYAD_KEEPER_INITIALIZE_JOURNAL:'1'},{DYAD_KEEPER_VERIFY_STORE:'1'},{DYAD_KEEPER_REDIS_DURABILITY_VERIFIED:'0'},{DYAD_KEEPER_RECOVERY_VERIFIED:'0'},{DYAD_KEEPER_RECOVERY_PROBE:'1'}])assert.throws(()=>workerConfig({...env,...patch},2000));
const vaultId='11'.repeat(32),openTxHash='22'.repeat(32),txHash='33'.repeat(32);
const row={vaultId,openTxHash,expiresAtSlot:1000};
const page={network:'preprod',namespace:config.namespace,periodMs,policy,next:null,vaults:[row]};
let time=2000,slot=50,version=0,state=null,sendCount=0,beats=[],seen=[];
let entries=[{txHash:openTxHash,confirmed:true,utxo:{},state:{paid:0,cycles:2,nextDue:1000,expiresAt:periodMs*2,amount:'2000000',feeRemaining:'2000000',merchant:{payment:'aa'.repeat(28),stake:'bb'.repeat(28)}}}];
let failCAS=false;
let fundReads=0,absenceUncertain=false,unspentUncertain=false,absenceChecks=0,unspentChecks=0;
const store={publishHealth:async(v,h)=>{assert.equal(v,version);assert.equal(h.fence,state.fence);assert.ok(state.owner);beats.push(h);return true;},read:async()=>({version,state:structuredClone(state)}),write:async(v,s)=>{if(failCAS||v!==version)return false;state=structuredClone(s);version++;return true;}};
const keeper={keeperPayment:'aa'.repeat(28),chain:{terms:{policy,periodMs,testMode:false,scheme:'dyad-autopay-member-fee-v2',feePayer:'member-vault',feeBudgetPerCycleLovelace:'1000000'},clock:async()=>({slot,now:time}),wallSlot:()=>slot,verifyAbsent:async()=>{absenceChecks++;if(absenceUncertain)throw Error('absence-unverified');},verifyUnspent:async()=>{unspentChecks++;if(unspentUncertain)throw Error('unspent-unverified');},observe:async()=>({entries,latest:entries.at(-1)})},funded:async()=>true,prepare:async()=>({txHash,signedCbor:'abcd',validFromSlot:slot,validUntil:slot+60,feeLovelace:'500000'}),submit:async(c,h)=>{assert.equal(state.journal.pending.signedCbor,c);assert.equal(state.journal.pending.txHash,h);assert.ok(state.owner);assert.equal(beats.at(-1).submitEnabled,false);assert.equal(beats.at(-1).healthy,false);seen.push(c);sendCount++;throw Error('uncertain');}};
const request=async(p,input)=>p.endsWith('keeper-vaults')?page:(beats.push(input),{recorded:true});
const backups=[];const recovery={save:async r=>{backups.push(structuredClone(r));return true;}};
const run=(overrides={})=>durableTick({store,keeper,config,request,recovery,now:()=>time,...overrides});
await assert.rejects(()=>run(),/keeper-journal-missing/);
await assert.rejects(()=>run({config:{...config,submitEnabled:false}}),/keeper-journal-missing/);
assert.equal(version,0);assert.equal(beats.length,0);assert.equal(sendCount,0);
await assert.rejects(()=>run({config:{...config,initialize:true,submitEnabled:false}}),/keeper-probe-required/);
await assert.rejects(()=>run({config:{...config,initialize:true,verifyStore:true,submitEnabled:false},verifyStore:async()=>false}),/keeper-probe/);assert.equal(version,0);
assert.equal(await run({config:{...config,initialize:true,verifyStore:true,submitEnabled:false},verifyStore:async()=>true}),'initialized');
assert.equal(version,1);assert.equal(beats.length,0);assert.equal(sendCount,0);
assert.equal(state.generation,'member-fee-v1');
const currentGeneration=state.generation;delete state.generation;await assert.rejects(()=>run(),/keeper-durable-journal/);assert.equal(sendCount,0);state.generation=currentGeneration;
const legacyPolicy='427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c';await assert.rejects(()=>run({keeper:{...keeper,chain:{...keeper.chain,terms:{...keeper.chain.terms,policy:legacyPolicy}}}}),/keeper-policy/);assert.equal(sendCount,0);
await assert.rejects(()=>run({config:{...config,initialize:true,submitEnabled:false}}),/keeper-journal-already-initialized/);
assert.equal(await run({config:{...config,submitEnabled:false}}),'scanned');assert.equal(sendCount,0);assert.equal(beats.at(-1).submitEnabled,false);
// A previous positive record plus failed invalidation can never reach submit.
beats.push({healthy:true,submitEnabled:true});await assert.rejects(()=>run({store:{...store,publishHealth:async()=>false}}),/keeper-heartbeat/);assert.equal(sendCount,0);
assert.equal(await run(),'submission-uncertain');assert.equal(sendCount,1);assert.equal(state.journal.pending.txHash,txHash);assert.equal(beats.at(-1).healthy,false);
assert.equal(await run({config:{...config,submitEnabled:false}}),'awaiting-confirmation');assert.equal(beats.at(-1).healthy,false);
const leased={...state,owner:'11111111-1111-1111-1111-111111111111',leaseUntil:time+10000};state=leased;
assert.equal(await run(),'leased');assert.equal(sendCount,1);
time+=30000;slot+=30;
assert.equal(await run(),'submission-uncertain');assert.equal(sendCount,2);assert.deepEqual(seen,['abcd','abcd']);assert.equal(backups.length,2);assert.equal(backups[0].journal.pending.attempts,1);assert.equal(backups[1].journal.pending.attempts,2);assert.equal(backups[1].journal.pending.signedCbor,'abcd');
entries.push({txHash,confirmed:true,block:10,payment:true,networkFee:'500000',state:{...entries[0].state,paid:1,nextDue:periodMs,feeRemaining:'1500000'}});
entries.at(-1).networkFee='400000';await assert.rejects(()=>run(),/keeper-member-fee-proof/);assert.equal(state.journal.pending.txHash,txHash);assert.equal(beats.at(-1).healthy,false);entries.at(-1).networkFee='500000';
assert.equal(await run(),'confirmed');assert.equal(state.journal.pending,null);assert.equal(beats.at(-1).submitEnabled,true);assert.equal(beats.at(-1).keeperPayment,keeper.keeperPayment);assert.equal(beats.at(-1).feeBudgetReady,true);
// A wallet drained after a successful scan must not emit a positive heartbeat.
assert.equal(await run({keeper:{...keeper,funded:async()=>++fundReads===1}}),'scanned');
assert.equal(beats.at(-1).funded,false);assert.equal(beats.at(-1).feeBudgetReady,false);assert.equal(beats.at(-1).submitEnabled,false);
// Daily budget fails closed even with a funded wallet.
state.journal.attempted=Array(8).fill(time);assert.equal(await run(),'daily-budget');assert.equal(beats.at(-1).healthy,false);
failCAS=true;assert.equal(await run(),'lease-conflict');assert.equal(sendCount,2);failCAS=false;
await assert.rejects(()=>run({keeper:{...keeper,chain:{...keeper.chain,terms:{...keeper.chain.terms,periodMs:300000}}}}),/keeper-policy/);
console.log('durable monthly keeper tests PASS: pause, lease exclusion, CAS conflict, same signed bytes on restart, confirmation, wrong period');
// CAS returns unknown after a committed pending save. Never attempt a stale finally release.
entries=[entries[0]];time+=100000;slot+=100;state=null;version=0;let writes=0;
assert.equal(await run({config:{...config,initialize:true,verifyStore:true,submitEnabled:false},verifyStore:async()=>true}),'initialized');
const ambiguous={...store,write:async(v,s)=>{const committed=await store.write(v,s);writes++;if(writes===2)throw Error('commit-then-timeout');return committed;}};
const priorSends=sendCount;await assert.rejects(()=>run({request:async()=>({...page,namespace:'ff'.repeat(16)})}),/keeper-catalog-namespace/);assert.equal(sendCount,priorSends);
// reset a clean bootstrap for the ambiguous CAS regression
state=null;version=0;assert.equal(await run({config:{...config,initialize:true,verifyStore:true,submitEnabled:false},verifyStore:async()=>true}),'initialized');
await assert.rejects(()=>run({store:ambiguous}),/commit-then-timeout/);
assert.equal(writes,2);assert.equal(state.journal.pending.txHash,txHash);assert.equal(state.journal.attempted.length,1);assert.ok(state.owner);assert.equal(sendCount,priorSends);
time+=200000;slot+=200;absenceUncertain=true;await assert.rejects(()=>run(),/absence-unverified/);assert.equal(state.journal.pending.txHash,txHash);assert.equal(sendCount,priorSends);assert.equal(beats.at(-1).healthy,false);assert.equal(absenceChecks,1);absenceUncertain=false;unspentUncertain=true;await assert.rejects(()=>run(),/unspent-unverified/);assert.equal(state.journal.pending.txHash,txHash);assert.equal(sendCount,priorSends);unspentUncertain=false;assert.equal(await run(),'expired-unconfirmed');assert.equal(absenceChecks,3);assert.equal(unspentChecks,3);assert.equal(state.journal.pending,null);assert.equal(sendCount,priorSends);
console.log('ambiguous committed CAS preserved pending journal, no stale release or submit');

// Provider delay after preparing a signed quote cannot persist stale bytes.
const beforeStale=state.journal.attempted.length;const prepareStale=async()=>{const lower=slot;slot+=90;time+=90000;return {txHash,signedCbor:'abcd',validFromSlot:lower,validUntil:lower+120,feeLovelace:'500000'};};
assert.equal(await run({keeper:{...keeper,prepare:prepareStale}}),'quote-stale');assert.equal(state.journal.pending,null);assert.equal(state.journal.attempted.length,beforeStale);assert.equal(beats.at(-1).healthy,false);assert.equal(sendCount,priorSends);
// Simulate deletion/eviction after a live run: no reinitialization, no heartbeat, no send.
state=null;const previousBeatCount=beats.length;const previousVersion=version;
await assert.rejects(()=>run(),/keeper-journal-missing/);
assert.equal(sendCount,priorSends);assert.equal(beats.length,previousBeatCount);assert.equal(version,previousVersion);
console.log('explicit bootstrap only; deleted journal fails closed without a write, send or heartbeat');
assert.equal(await run({config:{...config,initialize:true,verifyStore:true,submitEnabled:false},verifyStore:async()=>true}),'initialized');
await assert.rejects(()=>run({recovery:undefined}),/keeper-recovery-required/);
assert.equal(await run({recovery:{save:async()=>{throw Error('archive-unavailable');}}}),'submission-uncertain');
assert.equal(sendCount,priorSends);assert.equal(state.journal.pending.txHash,txHash);assert.equal(beats.at(-1).healthy,false);
console.log('archive outage retains exact pending, prevents network broadcast and clears readiness');

let directoryChanged=false;time+=30000;slot+=30;
assert.equal(await run({recovery:{save:async()=>{directoryChanged=true;return true;}},request:async()=>directoryChanged?{...page,namespace:'ff'.repeat(16)}:page}),'submission-uncertain');
assert.equal(sendCount,priorSends);assert.equal(state.journal.pending.txHash,txHash);
console.log('directory scope change after archive readback prevents broadcast');
