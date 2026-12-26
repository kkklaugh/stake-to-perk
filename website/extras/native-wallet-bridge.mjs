// Independently reviewed fixed origins; hard-off until real end-to-end
// acceptance. No environment variable or URL parameter can enable this.
// The isolated signer accepts only one in-flight RPC. This controller owns
// the matching FIFO so automatic concurrent V2 reads never race a signature.
import {nativePin as NATIVE_PIN} from './native-wallet-pins.mjs';
export const nativeWalletId='dyad-native';
export const nativeWalletAvailable=()=>NATIVE_PIN.enabled&&globalThis.location?.origin===NATIVE_PIN.parent;
const MAX_REQUESTS=32,REQUEST_TIMEOUT_MS=120000,HELLO_TIMEOUT_MS=180000,CLOSE_CHECK_MS=1000;
let connection=null;
const id=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');
function abortConnection(c,reason='wallet-disconnected'){
 // A stale popup or failed setup must never close a replacement connection.
 if(!c||connection!==c)return;
 connection=null;
 const error=Error(reason);
 window.removeEventListener('message',c.listen);
 window.removeEventListener('pagehide',c.pagehide);
 clearInterval(c.helloTimer);clearInterval(c.closeTimer);clearTimeout(c.helloDeadline);
 if(!c.ready){c.readyReject(error);}
 if(c.active){clearTimeout(c.active.timeout);c.active.reject(error);c.active=null;}
 for(const p of c.queue){clearTimeout(p.timeout);p.reject(error);}
 c.queue.length=0;
 try{if(!c.popup.closed)c.popup.close();}catch{}
}
export function clearNativeConnection(){abortConnection(connection);}
export function focusNativeConnection(){
 const c=connection;if(!c||!c.ready)return false;
 try{if(c.popup.closed)return false;c.popup.focus();return true;}catch{return false;}
}
export function getNativeWalletProvider(){
 if(!nativeWalletAvailable())return null;
 return {name:'Dyad wallet',async enable(){
  clearNativeConnection();
  const popup=window.open(NATIVE_PIN.signer+'/wallet','_blank','popup,width=500,height=740');
  if(!popup)throw Error('popup-blocked');
  const channel=id();
  let readyResolve,readyReject;
  const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const c={popup,channel,queue:[],active:null,ready:false,readyReject};
  connection=c;
  function alive(){try{return !popup.closed;}catch{return false;}}
  function send(message){if(connection!==c||!alive())throw Error('wallet-disconnected');popup.postMessage({...message,channel},NATIVE_PIN.signer);}
  function drain(){
   if(connection!==c||!c.ready||c.active||!c.queue.length)return;
   const p=c.queue.shift();c.active=p;
   // Deadline includes time spent waiting. A timeout or denied request
   // aborts the entire channel: never send the next action if the prior
   // request may still be executing, and never automatically retry.
   if(Date.now()>=p.deadline)return abortConnection(c,'wallet-request-timeout');
   try{
    send({type:'dyad-native-request',id:p.id,method:p.method,args:p.args});
    if(p.method==='signTx'||p.method==='signData')popup.focus();
   }catch{abortConnection(c,'wallet-disconnected');}
  }
  c.listen=e=>{
   if(connection!==c||e.source!==popup||e.origin!==NATIVE_PIN.signer||e.data?.channel!==channel)return;
   if(e.data.type==='dyad-native-ready'){
    if(c.ready)return;
    c.ready=true;clearInterval(c.helloTimer);clearTimeout(c.helloDeadline);readyResolve();drain();
   }else if(e.data.type==='dyad-native-result'&&c.active?.id===e.data.id){
    const p=c.active;
    if(Date.now()>=p.deadline)return abortConnection(c,'wallet-request-timeout');
    if(e.data.ok!==true)return abortConnection(c,e.data.code==='chain-read-unavailable'?'wallet-chain-unavailable':'wallet-request-denied');
    c.active=null;clearTimeout(p.timeout);p.resolve(e.data.value);drain();
   }
  };
  c.pagehide=()=>abortConnection(c);
  window.addEventListener('message',c.listen);
  window.addEventListener('pagehide',c.pagehide,{once:true});
  function hello(){try{send({type:'dyad-native-hello'});}catch{abortConnection(c);}}
  c.helloTimer=setInterval(hello,CLOSE_CHECK_MS);
  c.helloDeadline=setTimeout(()=>abortConnection(c,'wallet-timeout'),HELLO_TIMEOUT_MS);
  c.closeTimer=setInterval(()=>{if(!alive())abortConnection(c);},CLOSE_CHECK_MS);
  hello();
  try{await ready;}catch(e){abortConnection(c);throw e;}
  function call(method,args=[]){
   if(connection!==c||!c.ready||!alive()){abortConnection(c);return Promise.reject(Error('wallet-disconnected'));}
   if(c.queue.length+Number(!!c.active)>=MAX_REQUESTS){
    abortConnection(c,'wallet-request-overflow');return Promise.reject(Error('wallet-request-overflow'));
   }
   // Capture exact arguments at enqueue rather than letting a mutable
   // intent be substituted while queued. Transfer is JSON/structured RPC
   // only; reject unsupported input instead of editing caller data.
   let requestArgs;
   try{requestArgs=structuredClone(args);if(JSON.stringify(requestArgs).length>350000)throw Error('wallet-request-size');}
   catch{abortConnection(c,'wallet-request-invalid');return Promise.reject(Error('wallet-request-invalid'));}
   return new Promise((resolve,reject)=>{
    const p={id:id(),method,args:requestArgs,resolve,reject,deadline:Date.now()+REQUEST_TIMEOUT_MS,timeout:null};
    p.timeout=setTimeout(()=>abortConnection(c,'wallet-request-timeout'),REQUEST_TIMEOUT_MS);
    c.queue.push(p);drain();
   });
  }
  return {
   getNetworkId:()=>call('getNetworkId'),
   getChangeAddress:()=>call('getChangeAddress'),
   getUsedAddresses:()=>call('getUsedAddresses'),
   getUtxos:()=>call('getUtxos'),
   getBalance:()=>call('getBalance'),
   signTx:(cbor,partial=true,options={})=>call('signTx',[cbor,partial,options.intentEnvelope??null]),
   signData:(address,payload)=>call('signData',[address,payload]),
   submitTx:cbor=>call('submitTx',[cbor])
  };
 }};
}
