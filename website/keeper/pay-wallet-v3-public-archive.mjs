// Future public V3 private immutable backup provider. No credentials/default
// store, no provider provisioning; inject reviewed OIDC SDK functions.
import {createCipheriv,createDecipheriv,createHash,randomBytes} from 'node:crypto';
const pathRe=/^dyad-private-keeper\/v3-public-v1\/public\/[0-9a-f]{32}\/journal-v1[.]json$/;
const hex=(n,s)=>typeof s==='string'&&s.length===n&&/^[0-9a-f]+$/.test(s),sha=b=>createHash('sha256').update(b).digest('hex');
const fail=()=>{throw Error('v3-public-archive');};
export function publicV3PrivateArchive({provider,storeId,oidcToken,backupKeyHex,journalKey,forbiddenStoreIds}){
 if(typeof provider?.put!=='function'||typeof provider?.get!=='function'||!/^store_[A-Za-z0-9_-]{8,80}$/.test(storeId??'')||!Array.isArray(forbiddenStoreIds)||new Set(forbiddenStoreIds.map(id=>typeof id==='string'?id.replace(/^store_/,''):null)).size<3||forbiddenStoreIds.some(id=>!/^store_[A-Za-z0-9_-]{8,80}$/.test(id??''))||forbiddenStoreIds.some(id=>id&&id.replace(/^store_/,'')===storeId.replace(/^store_/,''))||!oidcToken||!hex(64,backupKeyHex)||!pathRe.test(journalKey??''))fail();
 const key=Buffer.from(backupKeyHex,'hex'),connection={access:'private',storeId,oidcToken},deadline=()=>AbortSignal.timeout(6000);
 const open=(name,bytes)=>{
  const o=JSON.parse(bytes);if(o.v!==1||!hex(24,o.iv)||!hex(32,o.tag)||typeof o.data!=='string')fail();
  const d=createDecipheriv('aes-256-gcm',key,Buffer.from(o.iv,'hex'));d.setAAD(Buffer.from(name));d.setAuthTag(Buffer.from(o.tag,'hex'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(o.data,'base64')),d.final()]).toString());
 };
 return async({version,state,scope,fence})=>{
  if(scope!==journalKey||!Number.isSafeInteger(fence)||fence<1||typeof version!=='string'||state?.pending?.phase!=='reserved'||!hex(64,state.pending.hash)||state.journalNamespace!==journalKey.split('/')[3])fail();
  const name=journalKey.replace(/journal-v1[.]json$/,'archive/v1/'+fence+'-'+state.pending.hash+'.json'),raw=Buffer.from(JSON.stringify({version,state,scope,fence}));
  if(raw.length>800000)fail();
  const iv=randomBytes(12),c=createCipheriv('aes-256-gcm',key,iv);c.setAAD(Buffer.from(name));const data=Buffer.concat([c.update(raw),c.final()]);
  const bytes=JSON.stringify({v:1,iv:iv.toString('hex'),tag:c.getAuthTag().toString('hex'),data:data.toString('base64')});
  await provider.put(name,bytes,{...connection,allowOverwrite:false,addRandomSuffix:false,contentType:'application/json',abortSignal:deadline()});
  const r=await provider.get(name,{...connection,useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:deadline()});
  if(r?.statusCode!==200||!r.stream)fail();
  const u=new URL(r.blob?.url??'');if(u.protocol!=='https:'||!u.hostname.endsWith('.private.blob.vercel-storage.com')||u.username||u.password||u.port||u.search||u.hash||u.pathname!=='/'+name||r.blob.pathname!==name)fail();
  const chunks=[];let size=0;const reader=r.stream.getReader();
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1200000)fail();chunks.push(value);}}finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
  const recovered=Buffer.concat(chunks).toString();
  if(sha(recovered)!==sha(bytes)||JSON.stringify(open(name,recovered))!==raw.toString())fail();
  return true;
 };
}
