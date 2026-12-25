import assert from 'node:assert/strict';
import {checkPage,initialJournal,runCycle,validateJournal} from '../keeper/runner.mjs';

const policy='ab'.repeat(28),vaultId='11'.repeat(32),openTxHash='22'.repeat(32),txHash='33'.repeat(32),other='44'.repeat(32);
const row={vaultId,openTxHash,expiresAtSlot:30};
const page={network:'preprod',periodMs:300000,policy,next:null,vaults:[row]};
const merchant={payment:'aa'.repeat(28),stake:'bb'.repeat(28)};
const first={txHash:openTxHash,confirmed:true,utxo:{},state:{paid:0,cycles:2,nextDue:1000,expiresAt:601000,
  amount:'3000000',merchant}};
const replacement={...first,txHash:other,confirmed:false};
const charged={...first,txHash,block:21,payment:true,state:{...first.state,paid:1}};
assert.equal(checkPage(page,policy,null),page);
assert.throws(()=>checkPage({...page,network:'preview'},policy,null),/keeper-directory/);
assert.throws(()=>checkPage({...page,next:vaultId},policy,null),/keeper-directory/);
assert.throws(()=>checkPage(page,policy,vaultId),/keeper-directory/);
assert.throws(()=>validateJournal({...initialJournal(),cursor:'bad'}),/keeper-journal/);

function harness() {
  const state={now:2000,slot:50,journal:initialJournal(),entries:[first],enabled:true,verifyAbsent:true,verifyUnspent:true,quoteFrom:50,quoteUntil:140,wallSlot:null,buildDelay:0};
  const events=[],sends=[];
  const ctx={update:values=>Object.assign(state,values),
    get journal(){return state.journal;},events,sends,
    run:()=>runCycle({
      chain:{terms:{policy},clock:async()=>({slot:state.slot,now:state.now}),wallSlot:()=>state.wallSlot??state.slot,
        verifyAbsent:async()=>{if(!state.verifyAbsent)throw Error('independent-lookup-unknown');},verifyUnspent:async()=>{if(!state.verifyUnspent)throw Error('independent-utxo-unknown');},observe:async()=>({entries:state.entries,latest:state.entries.at(-1)})},
      readDirectory:async()=>page,allowSubmit:()=>state.enabled,now:()=>state.now,
      journal:state.journal,save:async changed=>{state.journal=structuredClone(changed);},
      prepare:async()=>{if(state.buildDelay)state.wallSlot=(state.wallSlot??state.slot)+state.buildDelay;return {validFromSlot:state.quoteFrom,validUntil:state.quoteUntil,txHash,signedCbor:'00',feeLovelace:'500000'};},
      submit:async function (cbor,expected) {
        assert.equal(state.journal.pending.signedCbor,cbor);
        assert.equal(state.journal.pending.txHash,expected);
        sends.push(cbor);
        throw Error('provider-timeout');
      },
      emit:(event,fields)=>events.push({event,...fields})
    })};
  return ctx;
}

const paused=harness();
paused.update({now:999});
assert.equal(await paused.run(),'scanned');
assert.equal(paused.sends.length,0);
paused.update({now:1000,entries:[{...first,state:{...first.state,expiresAt:1100}}]});
assert.equal(await paused.run(),'scanned');
assert.equal(paused.sends.length,0);

const uncertain=harness();
assert.equal(await uncertain.run(),'submission-uncertain');
const restored=harness();
restored.update({journal:structuredClone(uncertain.journal),now:30_000,slot:81});
assert.equal(await restored.run(),'submission-uncertain');
assert.equal(restored.sends[0],uncertain.sends[0]);
restored.update({now:60_000,slot:110,enabled:false});
assert.equal(await restored.run(),'awaiting-confirmation');
assert.equal(restored.sends.length,1);
restored.update({entries:[first,charged]});
assert.equal(await restored.run(),'confirmed');
assert.equal(restored.journal.pending,null);

const competing=harness();
assert.equal(await competing.run(),'submission-uncertain');
competing.update({entries:[first,replacement]});
assert.equal(await competing.run(),'awaiting-confirmation');
competing.update({entries:[first,{...replacement,confirmed:true}]});
assert.equal(await competing.run(),'superseded');
assert.equal(competing.sends.length,1);

const expired=harness();
assert.equal(await expired.run(),'submission-uncertain');
expired.update({slot:259,now:200_000});
assert.equal(await expired.run(),'awaiting-confirmation');
expired.update({slot:260,verifyAbsent:false});
await assert.rejects(()=>expired.run(),/independent-lookup-unknown/);
assert.equal(expired.journal.pending.txHash,txHash);
expired.update({verifyAbsent:true,verifyUnspent:false});
await assert.rejects(()=>expired.run(),/independent-utxo-unknown/);
assert.equal(expired.journal.pending.txHash,txHash);
expired.update({verifyUnspent:true});
assert.equal(await expired.run(),'expired-unconfirmed');
assert.equal(expired.journal.pending,null);
assert.equal(expired.sends.length,1);

const refreshed=harness();
refreshed.update({quoteFrom:100,quoteUntil:220,wallSlot:104});
assert.equal(await refreshed.run(),'submission-uncertain');
assert.equal(refreshed.journal.pending.validUntil,220);
const overlong=harness();overlong.update({quoteFrom:100,quoteUntil:221});
await assert.rejects(()=>overlong.run(),/keeper-quote/);assert.equal(overlong.journal.pending,null);assert.equal(overlong.sends.length,0);
const late=harness();late.update({wallSlot:110});
assert.equal(await late.run(),'quote-stale');assert.equal(late.journal.pending,null);assert.equal(late.journal.attempted.length,0);assert.equal(late.sends.length,0);
const prior=harness();prior.update({quoteFrom:49});await assert.rejects(()=>prior.run(),/keeper-quote/);assert.equal(prior.sends.length,0);
const saturated=harness();
saturated.update({journal:{...initialJournal(),attempted:Array(8).fill(1000)}});
assert.equal(await saturated.run(),'daily-budget');
assert.equal(saturated.sends.length,0);
console.log('Keeper journal: pre-due and deadline guards, restart, identical retry, pause, confirmations, competing spend, expiry and rolling budget.');
