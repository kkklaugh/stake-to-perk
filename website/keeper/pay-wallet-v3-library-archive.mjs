// One-shot tool rendezvous for independently encrypted private Library backup.
// No Library credential, API call, signer, or transaction submit in this file.
// A trusted operator must upload ONLY ciphertext, independently materialize
// returned Library version, verify it, and place exact readback/receipt.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,createHash,createCipheriv,createDecipheriv} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
const hex=(n,s)=>typeof s==='string'&&s.length===n&&/^[a-f0-9]+$/.test(s);
const sha=b=>createHash('sha256').update(b).digest('hex');
const fail=()=>{throw Error('v3-library-archive-unverified');};
async function create(file,bytes){
 const h=await fs.open(file,'wx',0o600);try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}
}
async function read(file,limit){
 const s=await fs.lstat(file);if(!s.isFile()||s.isSymbolicLink()||s.size>limit)fail();return fs.readFile(file);
}
export async function createLibraryV3Archive({directory,keyHex,verifiedOwnerOnly=false,notify,timeoutMs=20000,now=Date.now}){
 if(!verifiedOwnerOnly||!hex(64,keyHex)||!path.isAbsolute(directory)||typeof notify!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1000||timeoutMs>30000)fail();
 const info=await fs.lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||path.resolve(await fs.realpath(directory))!==path.resolve(directory)||process.platform!=='win32'&&(info.mode&0o077))fail();
 const key=Buffer.from(keyHex,'hex');
 return async(journal,{version,namespace})=>{
  if(!hex(32,namespace)||journal?.namespace!==namespace||journal?.pending?.phase!=='signed'||!hex(64,journal.pending.hash)||!Number.isSafeInteger(version)||version<1)fail();
  const id=randomUUID(),name='dyad-v3-encrypted-archive-'+id+'.json',file=path.join(directory,name),readback=path.join(directory,id+'.readback'),receipt=path.join(directory,id+'.receipt');
  const aad=Buffer.from('Dyad V3 Preprod private recovery\n'+id+'\n'+namespace+'\n'+version),iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(aad);
  const raw=Buffer.from(JSON.stringify({version,journal}));if(raw.length>800000)fail();
  const bytes=Buffer.from(JSON.stringify({version:1,id,namespace,journalVersion:version,iv:iv.toString('hex'),tag:null,ciphertext:Buffer.concat([c.update(raw),c.final()]).toString('base64')}));
  const envelope=JSON.parse(bytes);envelope.tag=c.getAuthTag().toString('hex');const sealed=Buffer.from(JSON.stringify(envelope)),digest=sha(sealed);
  await create(file,sealed);if(sha(await read(file,1200000))!==digest)fail();
  const start=now();
  // This notification contains only ciphertext path/hash, no CBOR or key.
  await notify({kind:'v3-private-library-archive',file,readback,receipt,sha256:digest,requestId:id});
  while(now()<start+timeoutMs){
   let ack;try{ack=JSON.parse((await read(receipt,4096)).toString());}catch(e){if(e.code==='ENOENT'){await delay(100);continue;}throw e;}
   if(ack?.requestId!==id||ack.sha256!==digest||!/^libfile_[0-9a-z_-]+$/.test(ack.libraryFileId??'')||typeof ack.versionId!=='string'||!ack.versionId.length||ack.verifiedPrivate!==true||ack.materializedFromLibrary!==true)fail();
   const recovered=await read(readback,1200000);if(sha(recovered)!==digest)fail();
   const o=JSON.parse(recovered),d=createDecipheriv('aes-256-gcm',key,Buffer.from(o.iv,'hex'));d.setAAD(aad);d.setAuthTag(Buffer.from(o.tag,'hex'));
   if(!Buffer.concat([d.update(Buffer.from(o.ciphertext,'base64')),d.final()]).equals(raw)||now()>=start+timeoutMs)fail();
   return true;
  }
  return false;
 };
}
