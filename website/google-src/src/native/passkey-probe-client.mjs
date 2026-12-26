// LOCAL VIRTUAL-AUTHENTICATOR TEST ONLY. No real wallet, no server API,
// no persistent PRF/credential storage or upload. Only boolean result.
import {registrationOptions,assertionOptions,registrationWire,assertionWire,base64url} from './passkey-client.mjs';
const random=n=>crypto.getRandomValues(new Uint8Array(n));
const hex=x=>Array.from(x,v=>v.toString(16).padStart(2,'0')).join('');
const equal=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i]);
const out=x=>{window.probeResult=x;document.getElementById('result').textContent=JSON.stringify(x);};
const extract=c=>{const raw=c.getClientExtensionResults()?.prf?.results?.first;if(!raw||raw.byteLength!==32)return null;const v=new Uint8Array(raw),copy=v.slice();v.fill(0);return copy;};
document.getElementById('run').onclick=async()=>{
 let p1,p2,p3,plain;
 try{
  const rpId=location.hostname,subject=base64url(random(32)),salt=hex(random(32)),challenge=()=>base64url(random(32));
  const options=registrationOptions({prfSalt:salt,options:{challenge:challenge(),rp:{id:rpId,name:'Dyad test-only capability probe'},user:{id:subject,name:'synthetic probe',displayName:'Synthetic probe'},pubKeyCredParams:[{type:'public-key',alg:-7}],authenticatorSelection:{residentKey:'required',userVerification:'required'},attestation:'none',timeout:90000}},rpId);
  const c=await navigator.credentials.create({publicKey:options});
  const reg=registrationWire(c);
  const enabled=c.getClientExtensionResults()?.prf?.enabled===true;
  extract(c)?.fill(0);
  if(!enabled){out({created:true,prfSupported:false,encrypted:false});return;}
  const get=async(salt)=>navigator.credentials.get({publicKey:assertionOptions({credentialId:c.id,prfSalt:salt,options:{challenge:challenge(),rpId,userVerification:'required',allowCredentials:[{id:c.id,type:'public-key'}],timeout:90000}},rpId)});
  const a=await get(salt),wire=assertionWire(a);
  p1=extract(a);p2=extract(await get(salt));p3=extract(await get(hex(random(32))));
  if(!p1||!p2||!p3){out({created:true,prfSupported:false,encrypted:false});return;}
  const saltK=random(32),iv=random(12),data=random(32);
  const k=async p=>crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:saltK,info:new TextEncoder().encode('Dyad local probe only')},await crypto.subtle.importKey('raw',p,'HKDF',false,['deriveKey']),{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},await k(p1),data);
  plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv},await k(p2),cipher));
  const encrypted=equal(data,plain);data.fill(0);
  out({created:true,prfSupported:true,sameSaltStable:equal(p1,p2),differentSaltDistinct:!equal(p1,p3),encrypted,sanitizedWire:!Object.keys(reg.clientExtensionResults).length&&!Object.keys(wire.clientExtensionResults).length});
 }catch(e){out({created:false,prfSupported:false,encrypted:false,error:e?.name??'Error'});}
 finally{p1?.fill(0);p2?.fill(0);p3?.fill(0);plain?.fill(0);}
};
