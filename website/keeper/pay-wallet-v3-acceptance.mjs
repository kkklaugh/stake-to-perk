// Explicit one-shot Windows acceptance adapters. Nothing executes on import.
// Requires independently verified stage commit, protected journal and keys.
import fs from 'node:fs/promises';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createRequire} from 'node:module';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {V3,guardCharge,exactWitness,createReadOnlyV3,stageRequest,runV3Cycle} from './pay-wallet-v3-keeper.mjs';
const require=createRequire(new URL('../../off-chain/package.json',import.meta.url));
const {cst,TxBuilder}=require('@meshsdk/core'),{blake2b}=require('@noble/hashes/blake2b');
const timing=new TxBuilder({network:'preprod',evaluator:null}),hex=(n,v)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const fail=code=>{throw Error(code);};
const ok=(test,code)=>{if(!test)fail(code);};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export function deploymentSnapshot({proof,config,now=Date.now}){
 return async(expected,origin)=>{
  // This proof must be populated by an independent authenticated connector
  // observation immediately before the frozen isolated stage run, never by
  // a public website/client. Every stage API response also pins actual SHA.
  const t=now();
  return expected===config.deployment&&origin===V3.origin&&proof?.origin===V3.origin&&proof?.commitSha===expected&&proof?.projectId==='prj_EYivUZaVUygMTVNrrihY5OFMLzhj'&&
   /^dpl_[A-Za-z0-9]+$/.test(proof?.deploymentId??'')&&proof?.branch==='staging-pay-wallet-v3'&&proof?.state==='READY'&&proof?.target==='preview'&&
   Number.isSafeInteger(proof.observedAt)&&proof.observedAt<=t+5000&&proof.observedAt>t-300000&&proof.frozen===true;
 };
}
function checkContext(config,hash,ctx,phase,now){
 ok(config.armed===true&&now()+10000<config.until&&hex(64,hash)&&ctx?.pending?.phase===phase&&ctx.pending.hash===hash&&ctx.pending.walletId===config.walletId&&ctx.pending.openTxHash===config.openTxHash&&ctx.pending.shop===config.shop&&ctx.pending.nonce===config.nonce&&ctx.collateral?.ref===config.collateralRef&&ctx.quote?.txHash===hash&&ctx.quote.walletId===config.walletId,'v3-acceptance-scope');
}
export function verifyV3PaymentWitness(witness,hash){
 const m=/^a10081825820([a-f0-9]{64})5840([a-f0-9]{128})$/.exec(witness??'');
 if(!m||!hex(64,hash))return false;
 const pub=Buffer.from(m[1],'hex'),sig=Buffer.from(m[2],'hex');
 return Buffer.from(blake2b(pub,{dkLen:28})).toString('hex')===V3.keeperPayment&&verify(null,Buffer.from(hash,'hex'),createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),pub]),format:'der',type:'spki'}),sig);
}
function runPython(exe,script,payload,env){
 return new Promise((resolve,reject)=>{
  const p=spawn(exe,[script],{windowsHide:true,shell:false,stdio:['pipe','pipe','ignore'],env});
  let value='',settled=false;const done=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);error?reject(Error('v3-dpapi-unavailable')):resolve(result);};
  const timer=setTimeout(()=>{p.kill();done(true);},8000);
  p.on('error',()=>done(true));p.stdout.on('data',chunk=>{value+=chunk.toString('ascii');if(value.length>300){p.kill();done(true);}});
  p.on('close',code=>done(code!==0,value));p.stdin.on('error',()=>done(true));p.stdin.end(JSON.stringify(payload));
 });
}
export function createDpapiSigner({config,pythonExe,signerPath,signerSha256,verifiedOwnerOnly=false,now=Date.now}){
 return async(hash,ctx)=>{
  checkContext(config,hash,ctx,'reserved',now);
  // Refuse unsupported platforms and mutable/unreviewed helper source.
  ok(process.platform==='win32'&&verifiedOwnerOnly&&path.isAbsolute(pythonExe)&&path.isAbsolute(signerPath)&&hex(64,signerSha256),'v3-dpapi-config');
  for(const file of [pythonExe,signerPath]){
   const stat=await fs.lstat(file);ok(stat.isFile()&&!stat.isSymbolicLink(),'v3-dpapi-config');
  }
  ok(sha(await fs.readFile(signerPath))===signerSha256,'v3-dpapi-source');
  guardCharge(ctx);ok(ctx.quote.expiresAtSlot>timing.slotAt(now())+35,'v3-dpapi-stale');
  const payload={network:V3.network,origin:V3.origin,policy:V3.policy,keeperPayment:V3.keeperPayment,deployment:config.deployment,walletId:config.walletId,openTxHash:config.openTxHash,shop:config.shop,nonce:config.nonce,hash,until:config.until};
  const env={};for(const k of ['SystemRoot','SYSTEMROOT','WINDIR','PATH','TEMP','TMP','USERPROFILE','LOCALAPPDATA','APPDATA'])if(process.env[k])env[k]=process.env[k];
  // A sandbox may redirect LOCALAPPDATA. Use the real current user's fixed
  // local appdata folder only, after external owner-only verification.
  ok(path.isAbsolute(env.USERPROFILE??''),'v3-dpapi-config');
  env.LOCALAPPDATA=path.join(env.USERPROFILE,'AppData','Local');
  Object.assign(env,{DYAD_V3_KEEPER_EXPLICIT_ISOLATED_TEST:'1',DYAD_V3_KEEPER_DEPLOYMENT_SHA:config.deployment,DYAD_V3_KEEPER_WALLET_ID:config.walletId,DYAD_V3_KEEPER_OPEN_TX:config.openTxHash,DYAD_V3_KEEPER_SHOP:config.shop,DYAD_V3_KEEPER_NONCE:config.nonce,DYAD_V3_KEEPER_EXACT_HASH:hash,DYAD_V3_KEEPER_UNTIL_MS:String(config.until)});
  const result=await runPython(pythonExe,signerPath,payload,env);
  ok(verifyV3PaymentWitness(result,hash),'v3-dpapi-witness');return result;
 };
}
export function createOneShotSubmit({config,verifyDeployment,fetcher=fetch,now=Date.now}){
 let attempted=false;
 return async(cbor,hash,ctx)=>{
  checkContext(config,hash,ctx,'sent',now);
  ok(!attempted&&ctx.pending.cbor===cbor&&ctx.pending.validUntil===ctx.quote.expiresAtSlot&&ctx.pending.fromTx===ctx.latest.txHash,'v3-submit-scope');
  guardCharge({...ctx,cbor});exactWitness(ctx.quote.unsignedCbor,cbor,hash);
  ok(await verifyDeployment(config.deployment,V3.origin)===true,'v3-submit-deployment');
  const tx=cst.Transaction.fromCbor(cbor),body=tx.body(),slot=timing.slotAt(now());
  ok(String(tx.getId())===hash&&body.ttl()>slot+10&&body.validityStartInterval()<=slot+15&&now()+10000<config.until,'v3-submit-expired');
  attempted=true;
  // Only this fixed public Preprod endpoint, no alternate route or retry.
  const r=await fetcher('https://preprod.koios.rest/api/v1/submittx',{method:'POST',headers:{'content-type':'application/cbor'},body:Buffer.from(cbor,'hex'),redirect:'error',cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(8000)});
  if(!r.ok)fail('v3-submission-uncertain');
  const raw=(await r.text()).trim();ok(raw.length<=128,'v3-submission-uncertain');
  let returned;try{returned=JSON.parse(raw);}catch{returned=raw;}
  ok(returned===hash,'v3-submission-uncertain');return hash;
 };
}
export async function runWindowsV3Acceptance({config,stageAccessHeaders,proof,store,independentArchive,pythonExe,signerPath,signerSha256,verifiedOwnerOnly=false,now=Date.now,fetcher=fetch}){
 ok(process.platform==='win32'&&config.armed&&verifiedOwnerOnly&&typeof independentArchive==='function','v3-acceptance-not-armed');
 const verifyDeployment=deploymentSnapshot({proof,config,now});
 ok(await verifyDeployment(config.deployment,V3.origin),'v3-acceptance-deployment');
 const durable={...store,archive:async(token,version,journal)=>{
  // Independent encrypted permanent backup with exact readback; local file is
  // not sufficient against host loss. No sensitive payload gets logged.
  if(await store.archive(token,version,journal)!==true)return false;
  return await independentArchive(structuredClone(journal),{version,namespace:config.namespace})===true;
 }};
 return runV3Cycle({config,store:durable,ledger:createReadOnlyV3({fetcher,now}),request:stageRequest({config,accessHeaders:stageAccessHeaders,fetcher}),verifyDeployment,
  signWitness:createDpapiSigner({config,pythonExe,signerPath,signerSha256,verifiedOwnerOnly,now}),submit:createOneShotSubmit({config,verifyDeployment,fetcher,now}),now});
}
