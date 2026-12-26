// Independently reviewed fixed origins; hard-off until real end-to-end
// acceptance. No environment variable or URL parameter can enable this.
import {nativePin as NATIVE_PIN} from './native-wallet-pins.mjs';
export const nativeWalletId='dyad-native';
export const nativeWalletAvailable=()=>NATIVE_PIN.enabled&&globalThis.location?.origin===NATIVE_PIN.parent;
let connection=null;
const id=()=>Array.from(crypto.getRandomValues(new Uint8Array(24)),x=>x.toString(16).padStart(2,'0')).join('');
export function clearNativeConnection(){
 const c=connection;connection=null;
 if(c){window.removeEventListener('message',c.listen);clearInterval(c.timer);for(const p of c.pending.values()){clearTimeout(p.timeout);p.reject(Error('wallet-disconnected'));}c.popup?.close();}
}
export function getNativeWalletProvider(){
 if(!nativeWalletAvailable())return null;
 return {name:'Dyad wallet',async enable(){
  clearNativeConnection();
  const popup=window.open(NATIVE_PIN.signer+'/wallet','_blank','popup,width=500,height=740');
  if(!popup)throw Error('popup-blocked');
  const channel=id(),pending=new Map();
  let readyResolve,readyReject;
  const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
  const c={popup,channel,pending};
  connection=c;
  function send(message){if(connection!==c||popup.closed)throw Error('wallet-disconnected');popup.postMessage({...message,channel},NATIVE_PIN.signer);}
  c.listen=e=>{
   if(connection!==c||e.source!==popup||e.origin!==NATIVE_PIN.signer||e.data?.channel!==channel)return;
   if(e.data.type==='dyad-native-ready'){clearInterval(c.timer);readyResolve();}
   else if(e.data.type==='dyad-native-result'&&pending.has(e.data.id)){
    const p=pending.get(e.data.id);pending.delete(e.data.id);clearTimeout(p.timeout);
    if(e.data.ok===true)p.resolve(e.data.value);else p.reject(Error('wallet-request-denied'));
   }
  };
  window.addEventListener('message',c.listen);
  let attempts=0;c.timer=setInterval(()=>{try{if(++attempts>180)throw Error('wallet-timeout');send({type:'dyad-native-hello'});}catch(e){readyReject(e);clearNativeConnection();}},1000);
  try{await ready;}catch(e){clearNativeConnection();throw e;}
  function call(method,args=[]){
   const req=id();
   if(connection!==c)throw Error('wallet-disconnected');
   return new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{pending.delete(req);reject(Error('wallet-request-timeout'));},120000);
    pending.set(req,{resolve,reject,timeout});
    try{send({type:'dyad-native-request',id:req,method,args});if(method==='signTx'||method==='signData')popup.focus();}
    catch(e){pending.delete(req);clearTimeout(timeout);reject(e);}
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
