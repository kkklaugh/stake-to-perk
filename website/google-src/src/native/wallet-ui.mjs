// Dedicated signer origin only, no third-party scripts.
import {nativeWalletProvider} from './session.mjs';
import {nativePreprodChain} from './chain.mjs';
import {nativePolicy} from './policy.mjs';
import {createNativeStpPolicy} from './stp-policy.mjs';
import {createNativeStpReads} from './stp-reads.mjs';
import {nativeRpc} from './wallet-rpc.mjs';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signProof,bech32} from './vault.mjs';
const $=id=>document.getElementById(id);
const show=(id,yes)=>{$(id).hidden=!yes;};
const status=s=>{$('status').textContent=s;};
const sections=['login','new','restore','protect','unlock','ready'];
let identity=null,handle=null,envelope=null,version=0,busy=false,pendingUnlock=null,reviewCancel=null,previouslyUnlocked=false;
const clearSecrets=()=>{for(const id of ['phrase','confirm','restore-phrase','pass','pass2','unlock-pass'])$(id).value='';};
function lockUi(){version++;reviewCancel?.();handle=null;pendingUnlock=null;clearSecrets();$('backup-file').value='';$('address').textContent='';show('ready',false);}
function lock(){controller.lock();}
function expired(){lockUi();if(identity?.bound){render('unlock');status('Wallet locked. Return to Dyad and reconnect to continue using it.');}else{render('login');status('Wallet locked. Continue to restore or create the wallet.');}}
function render(...visible){for(const id of sections)show(id,visible.includes(id));}
const api=async(path,data)=>{
 const result=await fetch('/api/native-wallet/'+path,{...(data===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)}),credentials:'same-origin',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)});
 if(result.status===401)return null;
 if(!result.ok)throw Error('request-denied');
 return result.json();
};
function review(details,approved){
 const dialog=$('review');if(dialog.open)return Promise.resolve(false);
 $('review-details').textContent=typeof details==='string'?details:JSON.stringify(details,null,2);
 return new Promise(resolve=>{
  const finish=accept=>{reviewCancel=null;dialog.removeEventListener('cancel',cancel);$('review-confirm').onclick=$('review-reject').onclick=null;if(dialog.open)dialog.close();$('review-details').textContent='';resolve(accept?approved:false);};
  const cancel=e=>{e?.preventDefault();finish(false);};reviewCancel=()=>finish(false);
  dialog.addEventListener('cancel',cancel,{once:true});$('review-confirm').onclick=()=>finish(true);$('review-reject').onclick=()=>finish(false);dialog.showModal();
 });
}
const controller=nativeWalletProvider({onLock:expired,
 identity:{current:()=>api('session'),unlockInput:async()=>{if(!pendingUnlock)throw Error('explicit-unlock-required');const x=pendingUnlock;pendingUnlock=null;return x;}},
 chain:nativePreprodChain(),
 policy:nativePolicy({stp:createNativeStpPolicy(createNativeStpReads())}),
 review:{transaction:({verified,address,hash})=>review(verified.display,{approved:true,address,hash}),message:({payload})=>review(new TextDecoder().decode(Uint8Array.from(payload.match(/../g),x=>parseInt(x,16))),true)},
 journal:{read:async address=>(await api('journal/read',{address})).pending,
 reserve:async record=>(await api('journal/reserve',record)).ok,
 markAttempt:async(address,hash)=>(await api('journal/attempt',{address,hash})).ok}
});
nativeRpc({getApi:()=>identity?.signingEnabled===true?handle:null,lock});
const storageKey=s=>'dyad-native-v1:'+s;
function readBackup(s){try{return JSON.parse(localStorage.getItem(storageKey(s)));}catch{return null;}}
function saveBackup(s,v){localStorage.setItem(storageKey(s),JSON.stringify(v));}
async function ensureCurrent(v,old){
 const current=await api('session');
 if(v!==version||!current||current.subject!==old.subject||current.sessionId!==old.sessionId)throw Error('identity-changed');
 return current;
}
async function start(){
 lock();const v=version;
 try{
  identity=await api('session');
  if(v!==version||document.hidden)return;
  show('logout',!!identity);
  if(!identity){render('login');show('google',!window.opener);show('standalone-login',!!window.opener);show('retry-login',!!window.opener);status(window.opener?'Sign in in a separate secure tab, then return here and continue.':'Sign in to create or restore your own wallet.');return;}
  if(!identity.bound){
   render('new','protect');$('phrase').value=generateRecovery();
   status('New account · complete a verified recovery backup before receiving funds.');
  }else{
   envelope=readBackup(identity.subject);
   if(envelope?.address===identity.address){render('unlock');status('Your wallet is bound to this account; unlock it.');}
   else{render('restore','protect');status('Restore the exact wallet bound to this account.');}
  }
 }catch{render('login');status('Wallet identity unavailable. Retry when the service is restored.');}
}
function run(fn){if(busy)return;busy=true;for(const x of document.querySelectorAll('button'))x.disabled=true;void fn().catch(()=>{for(const id of ['pass','pass2','unlock-pass'])$(id).value='';status('Could not verify this action. Check the recovery words/passphrase and retry, or sign out and reconnect.');}).finally(()=>{busy=false;for(const x of document.querySelectorAll('button'))x.disabled=false;});}
$('retry-login').onclick=()=>run(start);
$('google').onclick=()=>run(async()=>{if(window.opener)throw Error('standalone-sign-in-required');const r=await api('oauth/start',{});const u=new URL(r.url);if(u.origin!=='https://accounts.google.com')throw Error('oauth-origin');location.assign(u.href);});
$('save').onclick=()=>run(async()=>{
 const old=identity,v=version;
 if(!old)throw Error('identity');
 const current=await ensureCurrent(v,old);
 // Use explicit restoration for an existing binding. An unbound identity
 // changed by another tab refuses this new-wallet attempt.
 if(current.bound!==old.bound||current.address!==old.address)throw Error('account-binding-changed');
 const phrase=old.bound?$('restore-phrase').value.trim():$('phrase').value;
 const verified=old.bound?$('restore-phrase').value.trim():$('confirm').value.trim();
 const password=$('pass').value;
 if(password!==$('pass2').value)throw Error('password-mismatch');
 const address=await recoveryAddress(phrase);
 if(v!==version)throw Error('identity-changed');
 envelope=await sealRecovery({subject:old.subject,phrase,confirmedPhrase:verified,password,expectedAddress:old.bound?old.address:null});
 const provisional=await unlockRecovery({envelope,subject:old.subject,password,expectedAddress:address});
 try{
  const before=await ensureCurrent(v,old);
  if(before.bound&&before.address!==address)throw Error('wrong-account-wallet');
  const challenge=await api('binding/challenge',{address});
  await ensureCurrent(v,old);
  const proof=signProof(provisional,address,challenge.payload);
  const binding=await api('binding/verify',{address,nonce:challenge.nonce,proof});
  if(binding.address!==address)throw Error('binding-failed');
  const after=await ensureCurrent(v,old);
  if(!after.bound||after.address!==address)throw Error('binding-failed');
  saveBackup(old.subject,envelope);identity=after;clearSecrets();
  // No private key remains in memory after enrollment, re-unlock explicitly.
  render('unlock');status('Recovery verified and wallet bound. Unlock to use it.');
 }finally{provisional.close();}
});
$('unlock-button').onclick=()=>run(async()=>{
 const old=identity,v=version;if(!old?.bound)throw Error('unbound');
 const password=$('unlock-pass').value;$('unlock-pass').value='';
 pendingUnlock={envelope,password};
 const unlocked=await controller.provider.enable();
 try{const current=await ensureCurrent(v,old);if(!current.bound||current.address!==old.address)throw Error('binding');handle=unlocked;identity=current;saveBackup(old.subject,envelope);}
 catch(e){controller.lock();throw e;}finally{pendingUnlock=null;}
 $('address').textContent=bech32(old.address);$('funding-note').textContent=identity.signingEnabled===true?'Receive test ADA at this address only.':'Identity and recovery acceptance only. Do not fund this wallet yet.';render('ready');status(identity.signingEnabled!==true?'Recovery verified. Signing is disabled for this acceptance stage.':window.opener&&!previouslyUnlocked?'Recovery verified. Receive test-network funds only.':'Recovery verified. Return to Dyad and reconnect to use this wallet.');previouslyUnlocked=true;
});
$('backup-file').onchange=()=>run(async()=>{const file=$('backup-file').files?.[0];if(!file||file.size>4096||!identity?.bound)throw Error('invalid-backup');const candidate=JSON.parse(await file.text());if(candidate.subject!==identity.subject||candidate.address!==identity.address)throw Error('wrong-account-wallet');envelope=candidate;$('backup-file').value='';status('Encrypted backup loaded. Enter its independent passphrase to verify it.');});
$('recover-button').onclick=()=>{lock();render('restore','protect');status('You must restore the exact bound wallet.');};
$('lock').onclick=()=>{lock();render('unlock');status('Wallet locked. Return to Dyad and reconnect to use it.');};
$('logout').onclick=()=>run(async()=>{lock();await api('logout',{});identity=envelope=null;await start();});
$('export').onclick=()=>run(async()=>{
 if(!handle||!identity?.bound||!envelope)throw Error('locked');
 await ensureCurrent(version,identity);
 const url=URL.createObjectURL(new Blob([JSON.stringify(envelope)],{type:'application/json'}));
 try{const a=document.createElement('a');a.href=url;a.download='dyad-wallet-encrypted-backup.json';a.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
});
addEventListener('pagehide',lock);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){reviewCancel?.();if(!handle){lock();}else{clearSecrets();$('backup-file').value='';}}
 else if(!handle&&!busy)void start();
});
void start();
