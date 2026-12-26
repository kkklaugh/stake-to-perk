// Future public V3 Preprod recurring worker candidate, intentionally unprovisioned.
// V2 and isolated stage keys, pins, journals and scheduler remain independent.
import {createRequire} from 'node:module';
import {randomUUID} from 'node:crypto';
import {payWalletPolicyFor,chargeSuccessor} from '../.work/off-chain/scripts/pay-wallet-chain.mjs';
import {V3,validPageFor,guardChargeFor,exactWitnessFor,checkChargeAuthorizationFor} from './pay-wallet-v3-keeper.mjs';
const req=createRequire(new URL('../../off-chain/package.json',import.meta.url)),{TxBuilder}=req('@meshsdk/core'),timing=new TxBuilder({network:'preprod',evaluator:null});
const origin='https://stake-to-perk-preprod.vercel.app',generation='v3-public-v1',dailyCap=8,leaseMs=180000,runMs=100000,period=2592000000;
const hex=(n,v)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v),safe=v=>Number.isSafeInteger(v)&&v>=0;
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);
const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v),eq=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const check=(test,code)=>{if(!test)throw Error(code);};
const v2PublicPayment='e67612e3ad4afeaa7bac864cdf169e37fd0ccc7e43a76d84cf44725b';
export function publicV3Config(env=process.env,now=Date.now()){
 const key=env.DYAD_V3_PUBLIC_WORKER_KEEPER_PAYMENT,policy=env.DYAD_V3_PUBLIC_WORKER_POLICY,scriptAddress=env.DYAD_V3_PUBLIC_WORKER_SCRIPT,namespace=env.DYAD_V3_PUBLIC_WORKER_CATALOG_NAMESPACE,journalNamespace=env.DYAD_V3_PUBLIC_WORKER_JOURNAL_NAMESPACE,deployment=env.DYAD_V3_PUBLIC_WORKER_APP_SHA,token=env.DYAD_V3_PUBLIC_WORKER_TOKEN;
 // No default public keeper; derive exact new params, refuse all old identities.
 check(env.VERCEL_ENV==='production'&&env.DYAD_V3_PUBLIC_WORKER_NETWORK==='preprod'&&env.DYAD_V3_PUBLIC_WORKER_ORIGIN===origin&&env.DYAD_V3_PUBLIC_WORKER_GENERATION===generation&&hex(56,key)&&![V3.keeperPayment,v2PublicPayment].includes(key)&&hex(56,policy)&&policy!==V3.policy&&hex(32,namespace)&&hex(32,journalNamespace)&&namespace!==journalNamespace&&hex(40,deployment)&&hex(64,token),'v3-public-scope');
 const derived=payWalletPolicyFor(key);check(derived.policy===policy&&derived.scriptAddress===scriptAddress,'v3-public-policy');
 const enabled=env.DYAD_V3_PUBLIC_WORKER_SUBMIT==='1',until=Number(env.DYAD_V3_PUBLIC_WORKER_UNTIL_MS||0),initialize=env.DYAD_V3_PUBLIC_WORKER_INITIALIZE==='1';
 check(safe(until)&&!(enabled&&initialize)&&(!initialize||env.DYAD_V3_PUBLIC_WORKER_BOOTSTRAP_FRESH_NAMESPACE==='1')&&(!enabled||until>now+300000&&until<=now+366*86400000&&env.DYAD_V3_PUBLIC_WORKER_STORAGE_VERIFIED==='1'&&env.DYAD_V3_PUBLIC_WORKER_BACKUP_VERIFIED==='1'&&env.DYAD_V3_PUBLIC_WORKER_QUOTA_VERIFIED==='1'&&/^[a-f0-9]{64}#[0-9]+$/.test(env.DYAD_V3_PUBLIC_WORKER_COLLATERAL_REF??'')),'v3-public-gate');
 return {scope:{scheme:V3.scheme,network:V3.network,periodMs:period,policy,scriptAddress,keeperPayment:key,origin},namespace,journalNamespace,token,deployment,enabled,initialize,until,collateralRef:env.DYAD_V3_PUBLIC_WORKER_COLLATERAL_REF,journalKey:'dyad-private-keeper/'+generation+'/public/'+journalNamespace+'/journal-v1.json',healthKey:'dyad:keeper:public:'+generation+':health:v1'};
}
export const publicV3Initial=config=>({version:1,generation,policy:config.scope.policy,namespace:config.namespace,journalNamespace:config.journalNamespace,pending:null,attempted:[],cursor:null});
function journal(j,c){
 check(j?.version===1&&j.generation===generation&&j.policy===c.scope.policy&&j.namespace===c.namespace&&j.journalNamespace===c.journalNamespace&&(j.cursor===null||hex(64,j.cursor))&&Array.isArray(j.attempted)&&j.attempted.length<=dailyCap&&j.attempted.every(safe)&&(j.pending===null||j.pending&&typeof j.pending==='object'&&!Array.isArray(j.pending)),'v3-public-journal');
 if(j.pending!==null){const p=j.pending;check(hex(64,p.walletId)&&hex(64,p.openTxHash)&&hex(64,p.hash)&&hex(64,p.sourceVaultRef?.txHash)&&safe(p.sourceVaultRef?.outputIndex)&&hex(32,p.shop)&&decimal(p.nonce)&&hex(64,p.revision)&&uuid(p.baseReadyJournalVersion)&&decimal(p.amount)&&BigInt(p.amount)>0n&&decimal(p.fee)&&BigInt(p.fee)>0n&&BigInt(p.fee)<=1000000n&&safe(p.validUntil)&&['prepared','signed','reserved','archived','sent'].includes(p.phase)&&(p.phase==='prepared'||p.phase==='signed'?p.cbor===null:typeof p.cbor==='string'&&p.cbor.length<=500000&&/^(?:[0-9a-f]{2})+$/.test(p.cbor)),'v3-public-pending');}
 return j;
}
const intentOf=p=>({walletId:p.walletId,txHash:p.hash,sourceVaultRef:p.sourceVaultRef,shop:p.shop,nonce:p.nonce,revision:p.revision,phase:p.phase,baseReadyJournalVersion:p.baseReadyJournalVersion});
// Store's acquire/CAS/publish/release are single-writer fenced, no silent key
// creation. Archive saves immutable encrypted exact pending state + readback.
// No replay/re-sign after ambiguity, even on a subsequent schedule.
export async function recurringV3Tick({config,store,ledger,request,signWitness,submit,verifyDeployment,verifyStorage,verifyBootstrap,now=Date.now}){
 const {scope}=config,{chain}=ledger;
 check(chain.terms.policy===scope.policy&&chain.terms.scriptAddress===scope.scriptAddress&&chain.terms.keeperPayment===scope.keeperPayment&&chain.terms.periodMs===period,'v3-public-policy');
 const started=now(),owner=randomUUID(),deadline=started+runMs;
 if(config.initialize){
  check(!config.enabled&&typeof verifyBootstrap==='function'&&await verifyStorage()===true,'v3-public-bootstrap');
  const evidence=await verifyBootstrap({journalKey:config.journalKey,journalNamespace:config.journalNamespace,policy:scope.policy});
  check(evidence?.freshNeverUsedNamespace===true&&evidence?.independentArchiveInventoryEmpty===true&&evidence?.journalKey===config.journalKey&&evidence?.journalNamespace===config.journalNamespace&&evidence?.policy===scope.policy,'v3-public-bootstrap');
  return await store.initialize(publicV3Initial(config));
 }
 const lease=await store.acquire(owner,leaseMs);if(!lease)return 'leased';
 let held=true,rec;
 const alive=()=>held&&now()<deadline&&lease.until>now()+30000;
 const allowed=()=>config.enabled&&alive()&&now()+300000<config.until;
 const checkLive=async()=>check(allowed()&&await verifyDeployment(config.deployment,scope.origin)===true,'v3-public-permission');
 const read=async()=>{check(alive(),'v3-public-fence');const r=await store.read(lease);check(r?.state&&uuid(r.version),'v3-public-journal-missing');return {...r,state:journal(r.state,config)};};
 const save=async state=>{
  try{check(alive(),'v3-public-fence');rec=await store.cas(lease,rec.version,journal(state,config));check(rec?.state&&uuid(rec.version)&&eq(rec.state,state),'v3-public-fence');}catch(e){held=false;throw e;}
 };
 async function beat(status,{funded=false,storage=false,intent=null}={}){
  check(alive(),'v3-public-fence');
  const permitted=(status==='ready'||status==='processing-known')&&funded&&storage&&allowed();
  const body={version:1,network:'preprod',scheme:scope.scheme,mode:'public',policy:scope.policy,scriptAddress:scope.scriptAddress,keeperPayment:scope.keeperPayment,periodMs:period,namespace:config.namespace,journalNamespace:config.journalNamespace,deploymentSha:config.deployment,status,healthy:permitted,funded,feeBudgetReady:permitted,submitEnabled:permitted,journalReady:storage,backupReady:storage,submitUntil:config.until,observedAt:now(),fence:lease.fence,journalVersion:rec.version,intent:permitted&&status==='processing-known'?intent:null};
  if(!await store.publish(lease,rec.version,body)){held=false;throw Error('v3-public-heartbeat');}
 }
 const discover=async after=>validPageFor(scope,await request('keeper-vaults',{after}),config,after);
 try{
  rec=await read();const pending=rec.state.pending,head=await chain.clock();
  if(pending){
   // No re-sign/rebroadcast from any prior lease. Preserve unknown status until
   // independent exact confirmation/absence after validity horizon.
   await beat('unknown');
   const h=await chain.observe(pending.walletId,head),first=h.entries[0],from=h.entries.find(e=>e.txHash===pending.sourceVaultRef.txHash),done=h.entries.find(e=>e.txHash===pending.hash);
   check(first?.confirmed&&first.txHash===pending.openTxHash&&from?.confirmed,'v3-public-history');
   if(done?.confirmed){
    const m=from.state.mandates.find(x=>x.shop===pending.shop&&x.nonce===pending.nonce);
    check(m?.enabled&&m.revision===pending.revision&&done.coin===from.coin-BigInt(pending.amount)-BigInt(pending.fee)&&eq(done.state,chargeSuccessor(from.state,m,timing.timeAt(pending.validUntil))),'v3-public-confirmation');
    await save({...rec.state,pending:null});return 'confirmed';
   }
   if(done||head.slot<=pending.validUntil+120)return 'awaiting-confirmation';
   await chain.verifyAbsent(pending.hash);check(h.latest?.confirmed,'v3-public-history');
   if(h.latest.txHash===pending.sourceVaultRef.txHash)await chain.verifyUnspent(h.latest);
   await save({...rec.state,pending:null});return 'expired-or-superseded';
  }
  const attempted=rec.state.attempted.filter(t=>t>started-86400000);check(!rec.state.attempted.some(t=>t>started+5000),'v3-public-clock');
  if(!allowed()){await beat('paused');return 'paused';}
  if(attempted.length>=dailyCap){await beat('unhealthy');return 'daily-budget';}
  // Storage readiness must verify actual isolated journal and independent
  // backup capability, not a boolean environment alone.
  const storage=await verifyStorage();if(storage!==true){await beat('unhealthy');return 'storage-unverified';}
  const collateral=await ledger.collateral(config.collateralRef,head);
  const page=await discover(rec.state.cursor);
  await checkLive();await beat('ready',{funded:true,storage:true});
  for(let i=0;i<page.wallets.length;i++){
   const row=page.wallets[i],h=await chain.observe(row.walletId,head),latest=h.latest;
   if(!h.entries[0]?.confirmed||h.entries[0].txHash!==row.openTxHash||!latest?.confirmed||latest.closed||!latest.utxo)continue;
   const mandates=latest.state.mandates.filter(m=>m.enabled&&head.now>=m.nextDue);
   if(!mandates.length)continue;
   await chain.verifyUnspent(latest);await checkLive();
   for(const mandate of mandates){
   let quote;try{quote=await request('charge-quote',{wallet:collateral.wallet,walletId:row.walletId,shop:mandate.shop,nonce:mandate.nonce});}
   catch(e){if(e?.code==='v3-public-skip'&&['wallet-not-due','wallet-insufficient','price-changed','pay-mode-conflict'].includes(e.reason))continue;throw e;}
   const body=guardChargeFor(scope,{quote,latest,mandate,head,collateral});
   check(typeof quote.ticket==='string'&&quote.ticket.length>0&&quote.ticket.length<=206000&&body.validUntil>chain.wallSlot()+50,'v3-public-quote');
   const next={phase:'prepared',baseReadyJournalVersion:rec.version,walletId:row.walletId,openTxHash:row.openTxHash,hash:body.txHash,sourceVaultRef:latest.utxo.input,shop:mandate.shop,nonce:mandate.nonce,revision:mandate.revision,amount:mandate.amount,fee:body.feeLovelace,validUntil:body.validUntil,cbor:null};
   await save({...rec.state,pending:next,attempted:[...attempted,started],cursor:i===page.wallets.length-1?page.next:row.walletId});
   // Status processing-known disables new enrollment/charge quote; only the
   // exact sealed ticket issued at this same healthy fence can continue.
   await beat('processing-known',{funded:true,storage:true,intent:intentOf(next)});
   const authorize=async(phase,proofHead)=>checkChargeAuthorizationFor(scope,await request('charge-check',{ticket:quote.ticket,txHash:quote.txHash,phase}),{quote,mandate,latest,phase,head:proofHead,wallSlot:chain.wallSlot()});
   await checkLive();await authorize('before-sign',head);
   const witness=await signWitness(body.txHash,{quote,latest,mandate,head,collateral,pending:next});
   await save({...rec.state,pending:{...next,phase:'signed'}});
   await beat('processing-known',{funded:true,storage:true,intent:intentOf(rec.state.pending)});
   await checkLive();
   const assembled=await request('assemble',{ticket:quote.ticket,witness});
   check(assembled?.scheme===scope.scheme&&assembled.action==='charge'&&assembled.walletId===row.walletId&&assembled.txHash===body.txHash,'v3-public-assembly');
   guardChargeFor(scope,{quote,latest,mandate,head,collateral,cbor:assembled.signedCbor});
   exactWitnessFor(scope,quote.unsignedCbor,assembled.signedCbor,body.txHash);
   await save({...rec.state,pending:{...next,phase:'reserved',cbor:assembled.signedCbor}});
   await beat('processing-known',{funded:true,storage:true,intent:intentOf(rec.state.pending)});
   check(await store.archive(lease,rec.version,structuredClone(rec.state))===true,'v3-public-archive');
   await save({...rec.state,pending:{...rec.state.pending,phase:'archived'}});
   await beat('processing-known',{funded:true,storage:true,intent:intentOf(rec.state.pending)});
   const fresh=await chain.clock();await Promise.all([chain.verifyUnspent(latest),ledger.collateral(config.collateralRef,fresh)]);await checkLive();
   await authorize('before-submit',fresh);
   check(body.validUntil>Math.max(fresh.slot,chain.wallSlot())+15,'v3-public-ttl');
   // Unknown readiness before network send, no positive health may survive
   // an accepted-but-timeout/worker crash. Exact quote already authorized.
   await beat('unknown');await save({...rec.state,pending:{...rec.state.pending,phase:'sent'}});
   check(allowed()&&body.validUntil>chain.wallSlot()+10,'v3-public-ttl');
   let accepted=false;try{accepted=await submit(assembled.signedCbor,body.txHash,{quote,latest,mandate,head,collateral,pending:rec.state.pending})===body.txHash;}catch{}
   return accepted?'submitted':'submission-uncertain';
   }
  }
  await save({...rec.state,cursor:page.next,attempted});
  await beat('ready',{funded:true,storage:true});
  return 'scanned';
 }catch(e){
  if(held&&rec)try{await beat('unknown');}catch{held=false;}
  throw e;
 }finally{if(held&&rec)try{await store.release(lease,rec.version);}catch{}}
}
