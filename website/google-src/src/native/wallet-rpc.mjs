import {nativePin} from './pins.mjs';
const requestId=/^[a-f0-9]{48}$/;
const allowed=new Set(['getNetworkId','getChangeAddress','getUsedAddresses','getUtxos','getBalance','signTx','signData','submitTx']);
export function nativeRpc({getApi,lock,onPhase=()=>{},pin=nativePin,target=window}){
 if(!pin.enabled||target.location.origin!==pin.signer)return ()=>{};
 const opener=target.opener;
 if(!opener)return ()=>{};
 let channel=null,active=null,flight=false;const seen=new Set();
 function send(data){opener.postMessage({...data,channel},pin.parent);}
 async function listen(event){
  if(event.source!==opener||event.origin!==pin.parent)return;
  const d=event.data;
  if(!d||typeof d!=='object'||!requestId.test(d.channel))return;
  if(d.type==='dyad-native-hello'){
   const api=getApi();
   if(!api)return;
   if(channel!==null&&channel!==d.channel)return;
   const first=channel===null;channel=d.channel;active=api;send({type:'dyad-native-ready'});if(first)onPhase('connected');return;
  }
  if(d.type!=='dyad-native-request'||d.channel!==channel||!requestId.test(d.id)||!allowed.has(d.method)||!Array.isArray(d.args))return;
  if(seen.has(d.id)||seen.size>=256||flight||active!==getApi()){send({type:'dyad-native-result',id:d.id,ok:false});return;}
  seen.add(d.id);flight=true;
  try{
   const args=d.args;if(JSON.stringify(args).length>350000)throw Error('rpc-size');
   if(['getNetworkId','getChangeAddress','getUsedAddresses','getUtxos','getBalance'].includes(d.method)&&args.length!==0||
    d.method==='signData'&&(args.length!==2||typeof args[0]!=='string'||typeof args[1]!=='string')||
    d.method==='submitTx'&&(args.length!==1||typeof args[0]!=='string')||
    d.method==='signTx'&&(args.length!==3||typeof args[0]!=='string'||args[1]!==true||!args[2]))throw Error('invalid-rpc');
   if(d.method==='getUtxos')onPhase('chain-check');
   if(d.method==='signData')onPhase('message-review');
   const value=await active[d.method](...args);
   if(active!==getApi())throw Error('wallet-changed');
   send({type:'dyad-native-result',id:d.id,ok:true,value});
   if(d.method==='getUtxos')onPhase('chain-ready');
   if(d.method==='signData')onPhase('message-ready');
  }catch(e){const code=['native-chain-read-unavailable','unverified-preprod','wallet-preparation-ledger','koios-unavailable','koios-response','koios-tip'].includes(e?.message)?'chain-read-unavailable':undefined;send({type:'dyad-native-result',id:d.id,ok:false,...(code?{code}:{})});}finally{flight=false;}
 }
 target.addEventListener('message',listen);
 return ()=>{target.removeEventListener('message',listen);lock();};
}
