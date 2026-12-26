// Local one-shot acceptance journal. No silent restore, no expiry/lease stealing.
// Operator supplies a pre-created owner-only non-symlink directory and two
// independently protected AES keys; never create/share keys in repository.
import fs from 'node:fs/promises';
import path from 'node:path';
import {randomBytes,randomUUID,createCipheriv,createDecipheriv,createHash} from 'node:crypto';
const valid=(n,v)=>typeof v==='string'&&v.length===n&&/^[a-f0-9]+$/.test(v);
const hash=b=>createHash('sha256').update(b).digest('hex');
const fail=code=>{throw Error(code);};
async function exactFile(p){
 const s=await fs.lstat(p);if(!s.isFile()||s.isSymbolicLink()||s.size>1200000)fail('v3-local-file');return fs.readFile(p);
}
async function writeOnce(p,bytes){
 const handle=await fs.open(p,'wx',0o600);
 try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
 const read=await exactFile(p);if(hash(read)!==hash(bytes))fail('v3-local-readback');
}
function codec(keyHex,namespace){
 const key=Buffer.from(keyHex,'hex');
 return {encrypt(value,name){const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(namespace+'\n'+name));const data=Buffer.from(JSON.stringify(value));if(data.length>800000)fail('v3-local-size');const enc=Buffer.concat([c.update(data),c.final()]);return Buffer.from(JSON.stringify({version:1,iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex'),data:enc.toString('base64')}));},
 decrypt(bytes,name){const o=JSON.parse(bytes);if(o.version!==1||!valid(24,o.iv)||!valid(32,o.tag)||typeof o.data!=='string')fail('v3-local-envelope');const d=createDecipheriv('aes-256-gcm',key,Buffer.from(o.iv,'hex'));d.setAAD(Buffer.from(namespace+'\n'+name));d.setAuthTag(Buffer.from(o.tag,'hex'));return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]));}};
}
export async function openLocalV3Journal({directory,namespace,journalKeyHex,archiveKeyHex,verifiedOwnerOnly=false}){
 if(!verifiedOwnerOnly||!path.isAbsolute(directory)||!valid(32,namespace)||!valid(64,journalKeyHex)||!valid(64,archiveKeyHex)||journalKeyHex===archiveKeyHex)fail('v3-local-config');
 const info=await fs.lstat(directory);if(!info.isDirectory()||info.isSymbolicLink()||path.resolve(await fs.realpath(directory))!==path.resolve(directory)||process.platform!=='win32'&&(info.mode&0o077)!==0)fail('v3-local-permissions');
 const lock=path.join(directory,'v3.lock'),jCodec=codec(journalKeyHex,namespace),aCodec=codec(archiveKeyHex,namespace);
 const filename=n=>'journal-'+String(n).padStart(8,'0')+'.enc';
 async function owned(token){if(typeof token!=='string'||(await exactFile(lock)).toString()!==token)fail('v3-local-lock');}
 async function state(){
  const files=await fs.readdir(directory),names=files.filter(n=>/^journal-[0-9]{8}\.enc$/.test(n)).sort();
  if(!names.length)fail('v3-journal-missing');
  if(names.some((n,i)=>n!==filename(i)))fail('v3-local-journal-gap');
  // Read every encrypted append-only version: detect corruption/gaps.
  let last;const history=[];
  for(let i=0;i<names.length;i++){const name=names[i];last=jCodec.decrypt(await exactFile(path.join(directory,name)),name);if(last.version!==i||!last.journal)fail('v3-local-journal-version');history.push(last);}
  // Detect a lost/truncated journal tail when a durable archive survives.
  for(const name of files.filter(n=>n.startsWith('archive-'))){
   const m=/^archive-([0-9]{8})-([0-9a-f]{64})\.enc$/.exec(name);
   if(!m)fail('v3-local-archive-format');
   const index=Number(m[1]),saved=aCodec.decrypt(await exactFile(path.join(directory,name)),name);
   if(index>=history.length||saved.version!==index||saved.journal?.pending?.hash!==m[2]||JSON.stringify(saved)!==JSON.stringify(history[index]))fail('v3-local-archive-journal-conflict');
  }
  return last;
 }
 return {
  async acquire(){const token=randomUUID();try{await writeOnce(lock,Buffer.from(token));return token;}catch(e){if(e.code==='EEXIST')return null;throw e;}},
  async release(token){await owned(token);await fs.unlink(lock);},
  // Explicit new namespace bootstrap, not reachable from runV3Cycle.
  async initialize(token,journal,paused){await owned(token);if(paused!==true||journal?.namespace!==namespace||journal?.pending!==null||journal?.used!==false||(await fs.readdir(directory)).some(n=>/^journal-|^archive-/.test(n)))fail('v3-local-bootstrap');const name=filename(0);await writeOnce(path.join(directory,name),jCodec.encrypt({version:0,journal},name));return state();},
  async read(token){await owned(token);return state();},
  async cas(token,version,journal){await owned(token);const old=await state();if(old.version!==version)fail('v3-local-cas');const name=filename(version+1);await writeOnce(path.join(directory,name),jCodec.encrypt({version:version+1,journal},name));await owned(token);return state();},
  async archive(token,version,journal){await owned(token);const old=await state();if(old.version!==version||JSON.stringify(old.journal)!==JSON.stringify(journal)||journal.pending?.phase!=='signed'||!valid(64,journal.pending.hash))fail('v3-local-archive');const name='archive-'+String(version).padStart(8,'0')+'-'+journal.pending.hash+'.enc';const bytes=aCodec.encrypt({version,journal},name);await writeOnce(path.join(directory,name),bytes);const r=aCodec.decrypt(await exactFile(path.join(directory,name)),name);if(JSON.stringify(r)!==JSON.stringify({version,journal}))fail('v3-local-archive');await owned(token);return true;}
 };
}
