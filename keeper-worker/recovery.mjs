import {createCipheriv,createDecipheriv,randomBytes,createHash} from 'node:crypto';
import * as sdk from '@vercel/blob';
import {journalPathPattern,keeperGeneration,normalPolicy} from './policy-scope.mjs';
import {validateJournal} from '../website/keeper/runner.mjs';
const hex64=/^[a-f0-9]{64}$/;
const digest=s=>createHash('sha256').update(s).digest('hex');
const prefix=path=>path.replace(/journal-v1\.json$/,'recovery/v1/');
const validate=(record,path,namespace)=>{
 if(!journalPathPattern.test(path)||record?.version!==1||record.generation!==keeperGeneration||record.policy!==normalPolicy||
    record.mode!==path.split('/')[2]||!Number.isSafeInteger(record.fence)||record.fence<1||
    !/^[a-f0-9]{32}$/.test(namespace??'')||record.namespace!==namespace||!/^[0-9a-f-]{36}$/.test(record.owner??'')||
    !Number.isSafeInteger(record.leaseUntil))throw Error('keeper-recovery-record');
 const journal=validateJournal(record.journal);
 if(!journal.pending||journal.pending.attempts<1||journal.attempted.length<1||BigInt(journal.pending.feeLovelace)>1_000_000n)throw Error('keeper-recovery-record');
 return record;
};
export function recoveryCodec({path,keyHex,namespace}){
 if(!journalPathPattern.test(path)||!hex64.test(keyHex??''))throw Error('keeper-recovery-config');
 const key=Buffer.from(keyHex,'hex');
 const location=record=>prefix(path)+record.fence+'-'+record.journal.pending.attempts+'-'+record.journal.pending.txHash+'.json';
 function seal(record){
   validate(record,path,namespace);
   const name=location(record),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
   cipher.setAAD(Buffer.from(name));
   const data=Buffer.from(JSON.stringify(record));
   if(data.length>65536)throw Error('keeper-recovery-size');
   const ciphertext=Buffer.concat([cipher.update(data),cipher.final()]);
   return {name,bytes:JSON.stringify({v:1,iv:iv.toString('hex'),tag:cipher.getAuthTag().toString('hex'),ciphertext:ciphertext.toString('base64')})};
 }
 function open(name,bytes){
   if(typeof bytes!=='string'||bytes.length>100000||!name.startsWith(prefix(path)))throw Error('keeper-recovery-size');
   const {v,iv,tag,ciphertext}=JSON.parse(bytes);
   if(v!==1||!/^[a-f0-9]{24}$/.test(iv??'')||!/^[a-f0-9]{32}$/.test(tag??'')||typeof ciphertext!=='string')throw Error('keeper-recovery-format');
   const decipher=createDecipheriv('aes-256-gcm',key,Buffer.from(iv,'hex'));
   decipher.setAAD(Buffer.from(name));decipher.setAuthTag(Buffer.from(tag,'hex'));
   const recovered=validate(JSON.parse(Buffer.concat([decipher.update(Buffer.from(ciphertext,'base64')),decipher.final()]).toString()),path,namespace);
   if(location(recovered)!==name)throw Error('keeper-recovery-path');
   return recovered;
 }
 return {seal,open};
}
export function recoveryArchive({path,keyHex,namespace,storeId,oidcToken,provider=sdk}){
 if(!/^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(storeId??'')||!oidcToken)throw Error('keeper-recovery-config');
 const codec=recoveryCodec({path,keyHex,namespace}),connection={access:'private',storeId,oidcToken};
 const timeout=()=>AbortSignal.timeout(6000);
 async function read(name){
   const current=await provider.get(name,{...connection,useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:timeout()});
   if(current===null)return null;
   if(current?.statusCode!==200||!current.stream)throw Error('keeper-recovery-readback');
   const blobUrl=new URL(current.blob?.url??'');
   if(blobUrl.protocol!=='https:'||!blobUrl.hostname.endsWith('.private.blob.vercel-storage.com')||blobUrl.username||blobUrl.password||blobUrl.port||blobUrl.search||blobUrl.hash||blobUrl.pathname!=='/'+name||current.blob?.pathname!==name)throw Error('keeper-recovery-private-store');
   const reader=current.stream.getReader(),chunks=[];let size=0;
   try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>100000)throw Error('keeper-recovery-size');chunks.push(value);}}
   finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   return Buffer.concat(chunks).toString();
 }
 return {
  async save(record){
   const {name,bytes}=codec.seal(record);
   // Immutable; an ambiguous put or collision must abort this send, never overwrite.
   await provider.put(name,bytes,{...connection,allowOverwrite:false,addRandomSuffix:false,contentType:'application/json',abortSignal:timeout()});
   const readback=await read(name);
   if(readback===null||digest(readback)!==digest(bytes))throw Error('keeper-recovery-readback');
   codec.open(name,readback);
   return true;
  },
  async recoverExact(record){
   const {name}=codec.seal(record);
   const bytes=await read(name);
   if(bytes===null)return false;
   const opened=codec.open(name,bytes);
   if(JSON.stringify(opened)!==JSON.stringify(record))throw Error('keeper-recovery-readback');
   return true;
  }
 };
}

// Fixed synthetic fixture (not a transaction or signature), isolated in a
// unique explicit scratch namespace. Never use the live journal namespace.
export function recoveryProbe(env,{oidcToken,provider=sdk}){
 const probeNamespace=env.DYAD_KEEPER_RECOVERY_PROBE_NAMESPACE;
 if(env.VERCEL_ENV!=='production'||env.DYAD_KEEPER_NETWORK!=='preprod'||env.DYAD_KEEPER_MODE!=='public'||env.DYAD_KEEPER_POLICY_GENERATION!==keeperGeneration||env.DYAD_KEEPER_STORE_ADAPTER!=='redis'||env.DYAD_KEEPER_SUBMIT!=='0'||env.DYAD_KEEPER_INITIALIZE_JOURNAL==='1'||env.DYAD_KEEPER_VERIFY_STORE==='1'||env.DYAD_KEEPER_RECOVERY_PROBE!=='1'||!/^[a-f0-9]{32}$/.test(probeNamespace??'')||[env.DYAD_KEEPER_JOURNAL_NAMESPACE,env.DYAD_KEEPER_CATALOG_NAMESPACE].includes(probeNamespace)||
   [env.DYAD_KEEPER_JOURNAL_AES_KEY,env.DYAD_KEEPER_HEALTH_TOKEN,env.DYAD_KEEPER_TOKEN].includes(env.DYAD_KEEPER_RECOVERY_AES_KEY))throw Error('keeper-recovery-probe-scope');
 const path='dyad-private-keeper/'+keeperGeneration+'/public/'+probeNamespace+'/journal-v1.json';
 const record={version:1,generation:keeperGeneration,mode:'public',policy:normalPolicy,namespace:probeNamespace,fence:1,owner:'00000000-0000-0000-0000-000000000000',leaseUntil:1,journal:{version:1,cursor:null,attempted:[1],pending:{vaultId:'00'.repeat(32),openTxHash:'01'.repeat(32),fromTx:'02'.repeat(32),txHash:'03'.repeat(32),signedCbor:'00',validUntil:1,retryAt:1,attempts:1,feeLovelace:'1'}}};
 const archive=recoveryArchive({path,keyHex:env.DYAD_KEEPER_RECOVERY_AES_KEY,namespace:probeNamespace,storeId:env.DYAD_KEEPER_RECOVERY_STORE_ID,oidcToken,provider});
 return {
  async run(){if(await archive.recoverExact(record))return true;return archive.save(record);},
  async read(){return archive.recoverExact(record);}
 };
}
