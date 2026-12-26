// Same-tab native nofund connection. Only opaque non-bearer state + PKCE
// challenge + public expiry enter URL fragment. Verifier/ticket/accessPass
// remain the parent origin; no identity, secret, signature or token in URL.
// Canonical public origin only. The signed parent terms are the runtime gate.
const PIN=Object.freeze({enabled:true,parent:'https://stake-to-perk-preprod.vercel.app',signer:'https://dyad-native-wallet-preprod.vercel.app'});
export const nativePublicWalletId='dyad-native-public-read';
const protocol='dyad-native-read-handoff-v1',key='dyad.native.public.read.handoff.v1',ownerKey='dyad.native.public.read.last-owner.v1',maxTTL=600000;
// The CSP-pinned first head script has already stripped the fragment.
const returnedCode=globalThis.__DYAD_NATIVE_HANDOFF_RETURN__;try{delete globalThis.__DYAD_NATIVE_HANDOFF_RETURN__;}catch{}
const sig=x=>typeof x==='string'&&/^[a-f0-9]{128}$/.test(x);
const api='/api/v2/evergreen/native-handoff-',hex=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x),addr=x=>typeof x==='string'&&/^00[a-f0-9]{112}$/.test(x),int=x=>Number.isSafeInteger(x)&&x>=0;
const shape=(x,k)=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===k.length&&k.every(n=>Object.hasOwn(x,n));
const signature=x=>shape(x,['signature','key'])&&typeof x.signature==='string'&&/^(?:[a-f0-9]{2}){1,4096}$/.test(x.signature)&&typeof x.key==='string'&&/^(?:[a-f0-9]{2}){1,1024}$/.test(x.key);
const viewSet=new Set(['catalog','subscriptions','merchant','settings','technology']);
const need=x=>{if(!x)throw Error('native-handoff-invalid');};
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('');
const digest=async x=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(x))),b=>b.toString(16).padStart(2,'0')).join('');
export function createNativeHandoffClient({request,location=globalThis.location,storage,fetcher=fetch,clock=Date.now,pin=PIN,navigate=url=>location.assign(url)}={}){
 try{storage=storage??globalThis.sessionStorage;}catch{storage=null;}
 const exactOrigin=()=>pin.enabled===true&&location?.origin===pin.parent;
 let running=false,generation=0,callbackCode=returnedCode;
 function removePending(){try{storage.removeItem(key);}catch{}}
 function clear(){generation++;removePending();callbackCode=null;}
 function previousOwner(){try{const x=storage.getItem(ownerKey);return addr(x)?x:null;}catch{return null;}}
 function pending(){try{return typeof callbackCode==='string'||storage.getItem(key)!==null;}catch{return typeof callbackCode==='string';}}
 async function available(){if(!exactOrigin())return false;try{const x=await request(api+'terms');return x?.protocol===protocol&&x.readOnly===true;}catch{return false;}}
 async function begin(view='catalog',{switchWallet=false}={}){
  if(!exactOrigin()||running)throw Error('native-handoff-invalid');running=true;
  try{
   clear();const g=generation,expectedOwner=switchWallet?null:previousOwner(),mode=switchWallet?'switch':'connect',verifier=random(),challenge=await digest(verifier),start=await request(api+'start',{challenge,expectedOwner,mode});
   need(g===generation);
   need(start?.protocol===protocol&&hex(start.state)&&start.challenge===challenge&&int(start.expiresAt)&&start.mode===mode&&sig(start.startAuth)&&typeof start.ticket==='string'&&start.ticket.length<=4096&&/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(start.ticket));
   // Fixed authoritative server TTL gives the browser an advisory offset.
   // The server still independently checks expiry; local lag never extends it.
   const clockOffset=start.expiresAt-maxTTL-clock();need(Number.isSafeInteger(clockOffset)&&Math.abs(clockOffset)<=300000);
   const record={state:start.state,challenge,expiresAt:start.expiresAt,ticket:start.ticket,verifier,expectedOwner,mode,clockOffset,view:viewSet.has(view)?view:'catalog'};
   storage.setItem(key,JSON.stringify(record));need(storage.getItem(key)===JSON.stringify(record)&&g===generation);
   // Fixed path; fragment stripped signer-side before Google navigation.
   // No returnURL override, credentials, token, address or raw proof.
   navigate(pin.signer+'/wallet#dyad-native-public-flow='+record.state+'&challenge='+challenge+'&expiresAt='+record.expiresAt+'&auth='+start.startAuth+'&mode='+mode);
  }catch(e){clear();throw e;}finally{running=false;}
 }
 async function resume(){
  if(!exactOrigin()||location.pathname!=='/v2'||running)return null;
  let raw;try{raw=storage.getItem(key);}catch{throw Error('native-handoff-storage');}
  if(!raw){callbackCode=null;return null;}running=true;
  // At-most-one attempt in this tab; response loss requires fresh explicit
  // login. Server CAS is independent across tab clones/reload.
  const code=callbackCode,g=generation;callbackCode=null;removePending();
  try{
   // Returning without an exact signer-issued one-time code is never a login.
   need(hex(code));
   const p=JSON.parse(raw);need(shape(p,['state','challenge','expiresAt','ticket','verifier','expectedOwner','mode','clockOffset','view'])&&['connect','switch'].includes(p.mode)&&Number.isSafeInteger(p.clockOffset)&&Math.abs(p.clockOffset)<=300000&&(p.expectedOwner===null||addr(p.expectedOwner))&&hex(p.state)&&hex(p.challenge)&&hex(p.verifier)&&int(p.expiresAt)&&p.expiresAt>clock()+p.clockOffset&&p.expiresAt<=clock()+p.clockOffset+maxTTL+1000&&viewSet.has(p.view)&&await digest(p.verifier)===p.challenge);
   const response=await fetcher(pin.signer+'/api/native-wallet/handoff/public/redeem',{method:'POST',mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000),headers:{'content-type':'application/json'},body:JSON.stringify({state:p.state,verifier:p.verifier,code})});
   need(response.ok&&/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??''));
   const text=await response.text();need(text.length<=20000);const x=JSON.parse(text);
   need(shape(x,['state','challenge','address','expiresAt','sessionBinding','credentialBinding','proof','issuerSignature','attestedAt'])&&x.state===p.state&&x.challenge===p.challenge&&x.expiresAt===p.expiresAt&&addr(x.address)&&(p.expectedOwner===null||x.address===p.expectedOwner)&&hex(x.sessionBinding)&&hex(x.credentialBinding)&&int(x.attestedAt)&&sig(x.issuerSignature)&&signature(x.proof)&&p.expiresAt>clock()+p.clockOffset&&g===generation);
   const result=await request(api+'redeem',{state:p.state,verifier:p.verifier,ticket:p.ticket,code,address:x.address,expiresAt:p.expiresAt,sessionBinding:x.sessionBinding,credentialBinding:x.credentialBinding,proof:x.proof,issuerSignature:x.issuerSignature,attestedAt:x.attestedAt});
   need(result.address===x.address&&result.readOnly===true&&typeof result.accessPass==='string'&&result.accessPass.length<=4096&&int(result.accessPassExpiresAt)&&result.accessPassExpiresAt>clock()+p.clockOffset&&result.accessPassExpiresAt<=clock()+p.clockOffset+1800000+5000);
   if(g!==generation){void request('/api/v2/evergreen/pay-portfolio-revoke',{wallet:{networkId:0,changeAddress:x.address},accessPass:result.accessPass}).catch(()=>{});throw Error('native-handoff-cancelled');}
   try{storage.setItem(ownerKey,x.address);}catch{void request('/api/v2/evergreen/pay-portfolio-revoke',{wallet:{networkId:0,changeAddress:x.address},accessPass:result.accessPass}).catch(()=>{});throw Error('native-handoff-storage');}
   return {address:x.address,accessPass:result.accessPass,accessPassExpiresAt:result.accessPassExpiresAt-p.clockOffset,view:p.view};
  }finally{running=false;}
 }
 function revoke(identity){
  if(!identity||!addr(identity.address)||typeof identity.accessPass!=='string')return;
  return request('/api/v2/evergreen/pay-portfolio-revoke',{wallet:{networkId:0,changeAddress:identity.address},accessPass:identity.accessPass}).catch(()=>{});
 }
 function provider(identity){
  const {address,accessPass,accessPassExpiresAt}=identity;need(addr(address)&&typeof accessPass==='string'&&int(accessPassExpiresAt)&&accessPassExpiresAt>clock());
  let current=null,pendingSnapshot=null;
  const assertLive=()=>{if(clock()+5000>=accessPassExpiresAt)throw Error('native-handoff-expired');};
  const read=async()=>{
   assertLive();if(current&&clock()-current.at<15000)return current.value;
   if(!pendingSnapshot)pendingSnapshot=(async()=>{
    try{const x=await request(api+'snapshot',{wallet:{networkId:0,changeAddress:address},accessPass});
     assertLive();need(x?.network==='preprod'&&x.verifiedPreprod===true&&x.address===address&&typeof x.balanceCbor==='string'&&/^[a-f0-9]{2,18}$/.test(x.balanceCbor)&&Array.isArray(x.utxos)&&x.utxos.length<=32&&x.utxos.every(u=>typeof u==='string'&&u.length<=500&&/^(?:[a-f0-9]{2})+$/.test(u)));
     current={at:clock(),value:x};return x;
    }catch{throw Error('wallet-chain-unavailable');}finally{pendingSnapshot=null;}
   })();return pendingSnapshot;
  };
  const denied=()=>Promise.reject(Error('native-handoff-read-only'));
  return {name:'Dyad wallet · read-only',async enable(){assertLive();return {nativeHandoffReadOnly:true,getNetworkId:async()=>{assertLive();return 0;},getChangeAddress:async()=>{assertLive();return address;},getUsedAddresses:async()=>{assertLive();return [address];},getUtxos:async()=>(await read()).utxos,getBalance:async()=>(await read()).balanceCbor,signData:denied,signTx:denied,submitTx:denied};}};
 }
 return {available,begin,resume,pending,clear,provider,previousOwner,revoke};
}
