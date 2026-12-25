import {randomUUID} from 'node:crypto';
import {initialJournal,validateJournal,runCycle,checkPage} from '../website/keeper/runner.mjs';
import {keeperGeneration,normalPolicy,normalPeriodMs,keeperJournalPath,memberFeeScheme,feePayer,feeBudgetPerCycleLovelace} from './policy-scope.mjs';
export {normalPolicy};

const period=normalPeriodMs;
const leaseMs=180_000;
const runMs=100_000;
const normalHost='https://stake-to-perk-preprod.vercel.app';
export function workerConfig(env=process.env,now=Date.now()) {
 const mode=env.DYAD_KEEPER_MODE;
 const origin=env.DYAD_KEEPER_ORIGIN;
 const preview='https://stake-to-perk-preprod-git-staging-normal-uni-ser-vity.vercel.app';
 const adapter=env.DYAD_KEEPER_STORE_ADAPTER;
 const until=Number(env.DYAD_KEEPER_SUBMIT_UNTIL_MS||0),submitEnabled=env.DYAD_KEEPER_SUBMIT==='1',initialize=env.DYAD_KEEPER_INITIALIZE_JOURNAL==='1',verifyStore=env.DYAD_KEEPER_VERIFY_STORE==='1';
 if(env.VERCEL_ENV!=='production'||env.DYAD_KEEPER_NETWORK!=='preprod'||env.DYAD_KEEPER_POLICY_GENERATION!==keeperGeneration||!/^[a-f0-9]{56}$/.test(normalPolicy)||
    (mode==='public'?origin!==normalHost:mode==='staging-normal'?origin!==preview:true)||
    !/^[0-9a-f]{64}$/.test(env.DYAD_KEEPER_TOKEN??'')||
    !/^[a-f0-9]{32}$/.test(env.DYAD_KEEPER_JOURNAL_NAMESPACE??'')||
    !/^[a-f0-9]{32}$/.test(env.DYAD_KEEPER_CATALOG_NAMESPACE??'')||env.DYAD_KEEPER_CATALOG_NAMESPACE===env.DYAD_KEEPER_JOURNAL_NAMESPACE||
    !['redis','blob'].includes(adapter)||(initialize&&submitEnabled)||(initialize&&adapter==='redis'&&!verifyStore)||(verifyStore&&(!initialize||submitEnabled||adapter!=='redis'))||
    (submitEnabled&&(env.DYAD_KEEPER_REDIS_DURABILITY_VERIFIED!=='1'||env.DYAD_KEEPER_RECOVERY_VERIFIED!=='1'||env.DYAD_KEEPER_RECOVERY_PROBE==='1'||!(/^(?:store_)?[A-Za-z0-9_-]{8,80}$/).test(env.DYAD_KEEPER_RECOVERY_STORE_ID??'')||!(/^[a-f0-9]{64}$/).test(env.DYAD_KEEPER_RECOVERY_AES_KEY??'')||[env.DYAD_KEEPER_JOURNAL_AES_KEY,env.DYAD_KEEPER_TOKEN,env.DYAD_KEEPER_HEALTH_TOKEN,env.DYAD_KEEPER_REDIS_REST_TOKEN,env.KV_REST_API_TOKEN,env.KV_REST_API_READ_ONLY_TOKEN].includes(env.DYAD_KEEPER_RECOVERY_AES_KEY)))||
    (adapter==='blob'&&(!/^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(env.DYAD_KEEPER_STORE_ID??'')||submitEnabled))||
    env.BLOB_READ_WRITE_TOKEN||
    [env.DYAD_CATALOG_STORE_ID,env.DYAD_EVERGREEN_PREVIEW_STORE_ID,env.DYAD_GATE_PUBLIC_STORE_ID,env.DYAD_GATE_PREVIEW_STORE_ID].some(id=>id&&[env.DYAD_KEEPER_STORE_ID,env.DYAD_KEEPER_RECOVERY_STORE_ID].some(store=>store&&id.replace(/^store_/,'')===store.replace(/^store_/,'')))||
    !Number.isSafeInteger(until)||(submitEnabled&&(until<=now||until>now+366*86400000)))throw Error('keeper-config');
 return {adapter,mode,origin,submitEnabled,initialize,verifyStore,until,period,namespace:env.DYAD_KEEPER_CATALOG_NAMESPACE,journalNamespace:env.DYAD_KEEPER_JOURNAL_NAMESPACE,token:env.DYAD_KEEPER_TOKEN,storeId:env.DYAD_KEEPER_STORE_ID,path:keeperJournalPath(mode,env.DYAD_KEEPER_JOURNAL_NAMESPACE)};
}
const validate=(v,mode,policy,namespace)=>{
 if(!v||v.version!==1||v.generation!==keeperGeneration||v.mode!==mode||v.policy!==policy||v.namespace!==namespace||!Number.isSafeInteger(v.fence)||v.fence<0||!Number.isSafeInteger(v.leaseUntil)||
    (v.owner!==null&&!/^[0-9a-f-]{36}$/.test(v.owner)))throw Error('keeper-durable-journal');
 validateJournal(v.journal);
 return v;
};
export async function durableTick({store,keeper,config,request,verifyStore,recovery,now=Date.now}) {
 const start=now(),owner=randomUUID(),deadline=start+runMs;
 const {chain,prepare,submit,funded,keeperPayment}=keeper,policy=chain.terms.policy;
 if(config.submitEnabled&&typeof recovery?.save!=='function')throw Error('keeper-recovery-required');
 if(config.submitEnabled&&!/^[0-9a-f]{56}$/.test(keeperPayment??''))throw Error('keeper-payment');
 if(!/^[a-f0-9]{56}$/.test(normalPolicy)||chain.terms.periodMs!==period||chain.terms.testMode!==false||policy!==normalPolicy||chain.terms.scheme!==memberFeeScheme||chain.terms.feePayer!==feePayer||chain.terms.feeBudgetPerCycleLovelace!==feeBudgetPerCycleLovelace)throw Error('keeper-policy');
 const old=await store.read();
 // Explicit first-use bootstrap only. A missing or evicted journal must never reset pending or cap state.
 if(old.state===null){
   if(config.submitEnabled||config.initialize!==true)throw Error('keeper-journal-missing');
   if(config.adapter==='redis'&&config.verifyStore!==true)throw Error('keeper-probe-required');
   if(config.verifyStore&&(typeof verifyStore!=='function'||await verifyStore()!==true))throw Error('keeper-probe');
   const initial={version:1,generation:keeperGeneration,mode:config.mode,policy,namespace:config.namespace,fence:0,owner:null,leaseUntil:0,journal:initialJournal()};
   if(!await store.write(old.version,initial))return 'initialization-conflict';
   return 'initialized'; // no chain calls, submits or heartbeat on bootstrap. Disable initialize before subsequent runs.
 }
 if(config.initialize===true)throw Error('keeper-journal-already-initialized');
 const prior=validate(old.state,config.mode,policy,config.namespace);
 if(prior.owner&&prior.leaseUntil>now())return 'leased';
 const fence=prior.fence+1;
 let record={...prior,fence,owner,leaseUntil:now()+leaseMs};
 if(!await store.write(old.version,record))return 'lease-conflict';
 let held=true;
 const alive=()=>held&&now()<deadline&&record.leaseUntil>now()+30_000;
 const allowed=()=>alive()&&config.submitEnabled&&now()+30_000<config.until;
 async function update(journal,release=false){
   if(!alive()&&!release)throw Error('keeper-fence');
   try {
   const live=await store.read();
   if(!live.state||live.state.owner!==owner||live.state.fence!==fence||live.state.leaseUntil<=now()){held=false;throw Error('keeper-fence');}
   const state={...live.state,journal:validateJournal(journal),owner:release?null:owner,leaseUntil:release?0:live.state.leaseUntil};
   if(!await store.write(live.version,state)){held=false;throw Error('keeper-fence');}
   record=state;
   } catch(error){held=false;throw error;}
 }
 const readDirectory=async after=>{const page=await request('/api/v2/autopay/keeper-vaults',{after});if(page.namespace!==config.namespace)throw Error('keeper-catalog-namespace');return page;};
 const beat=async health=>{
   if(config.mode!=='public'||config.adapter!=='redis'||!/^[0-9a-f]{56}$/.test(keeperPayment??''))return;
   if(!alive())throw Error('keeper-fence');
   const live=await store.read();
   if(!live.state||live.state.owner!==owner||live.state.fence!==fence||live.state.leaseUntil<=now()+30_000)throw Error('keeper-fence');
   if(!await store.publishHealth(live.version,{version:1,network:'preprod',namespace:config.namespace,journalNamespace:config.journalNamespace,policy,periodMs:period,keeperPayment,funded:health.funded,healthy:health.healthy,feeBudgetReady:health.funded&&health.healthy,submitEnabled:allowed()&&health.funded&&health.healthy,submitUntil:config.until,observedAt:now(),fence}))throw Error('keeper-heartbeat');
 };
 try {
   await chain.clock(); // real fresh tip before heartbeat.
   const hasFunds=await funded();
   if(!alive())throw Error('keeper-fence');
   // No successful heartbeat if the authenticated discovery or durable journal is unavailable.
   checkPage(await readDirectory(null),policy,null,period);
   // Invalidate old readiness before any possible new/retry broadcast. If a worker
   // crashes after submission, the last health record must remain negative.
   await beat({funded:false,healthy:false});
   const canSubmit=()=>allowed()&&hasFunds;
   // One cycle per scheduled run, so even pending retry cannot create a second transaction.
   const result=await runCycle({chain,readDirectory,journal:record.journal,save:update,
     prepare,allowSubmit:canSubmit,now,emit:()=>{},
     submit:async(cbor,hash)=>{
       if(!canSubmit())throw Error('keeper-permission');
       // Verify live canonical scope and actual stored pending CBOR, then CAS immediately before send.
       if(!canSubmit()||record.journal.pending?.signedCbor!==cbor||record.journal.pending?.txHash!==hash)throw Error('keeper-fence');
       await update(record.journal);
       if(!canSubmit())throw Error('keeper-fence');
       // Shadow the exact persisted retry state before every possible broadcast.
       if(await recovery.save(structuredClone(record))!==true)throw Error('keeper-recovery-unverified');
       // Revalidate the canonical scope after slow backup I/O, then re-fence.
       checkPage(await readDirectory(null),policy,null,period);
       if(!canSubmit()||record.journal.pending?.signedCbor!==cbor||record.journal.pending?.txHash!==hash)throw Error('keeper-fence');
       await update(record.journal);
       const freshSlot=chain.wallSlot();
       if(!Number.isSafeInteger(freshSlot)||freshSlot<0||!canSubmit()||freshSlot+15>=record.journal.pending.validUntil)throw Error('keeper-fence');
       return await submit(cbor,hash);
     }});
   const freshFunds=await funded();
   const healthy=['scanned','confirmed','superseded'].includes(result)&&record.journal.pending===null&&record.journal.attempted.filter(t=>t>now()-86_400_000).length<8;
   await beat({funded:freshFunds,healthy});
   return result;
 }catch(error){
   try{await beat({funded:false,healthy:false});}catch{}
   throw error;
 }finally{
   if(held)try{await update(record.journal,true);}catch{}
 }
}
