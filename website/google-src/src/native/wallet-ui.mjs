// Dedicated signer origin only, no third-party scripts.
import {nativeWalletProvider} from './session.mjs';
import {nativePreprodChain} from './chain.mjs';
import {createNativeChainFetcher} from './chain-fetcher.mjs';
import {createWalletPreparationLedger} from '../../../core/scripts/wallet-preparation-ledger.mjs';
import {nativePolicy} from './policy.mjs';
import {createNativeStpPolicy} from './stp-policy.mjs';
import {createNativeStpReads} from './stp-reads.mjs';
import {nativeRpc} from './wallet-rpc.mjs';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signProof,bech32,generateRecoveryEntropy,recoveryEntropy,recoveryPhrase,openLegacyRecoveryEntropy} from './vault.mjs';
import {createPasskeyClient} from './passkey-client.mjs';
import {isCredentialId,isHex,isAddress} from './passkey-protocol.mjs';
const $=id=>document.getElementById(id);
const show=(id,yes)=>{$(id).hidden=!yes;};
const status=s=>{$('status').textContent=s;};
const sections=['login','new','restore','protect','unlock','ready','passkey-create','passkey-migrate','passkey-use','passkey-confirm','passkey-revoke'];
let identity=null,handle=null,envelope=null,version=0,busy=false,pendingUnlock=null,reviewCancel=null,previouslyUnlocked=false;
let passkeys=[],passkeyClient=null,registration=null,passkeyAbort=null,authViaPasskey=false,recoveryTimer=null,passkeyDirectory=null,devicePromptOpen=false,passkeyTimer=null,deferredStatus=null;
function hideRecovery(){clearTimeout(recoveryTimer);recoveryTimer=null;$('recovery-display').value='';show('advanced-export',false);}
const clearSecrets=()=>{for(const id of ['phrase','confirm','restore-phrase','pass','pass2','unlock-pass','legacy-pass','legacy-phrase'])$(id).value='';hideRecovery();};
function disposeRegistration(){registration?.prepared?.dispose();registration=null;$('confirm-passkey').textContent='Confirm passkey';}
function lockUi(){version++;reviewCancel?.();passkeyAbort?.abort();passkeyAbort=null;clearTimeout(passkeyTimer);passkeyTimer=null;devicePromptOpen=false;show('cancel-device-prompt',false);disposeRegistration();authViaPasskey=false;handle=null;pendingUnlock?.prf?.fill(0);pendingUnlock=null;clearSecrets();$('backup-file').value='';$('legacy-file').value='';$('address').textContent='';show('ready',false);}
function lock(){controller.lock();}
function expired(){lockUi();if(identity?.passkeysEnabled===true){showPasskeyLanding();status('Wallet locked. Unlock with your registered passkey.');}
else if(identity?.bound){render('unlock');status('Wallet locked. Return to Dyad and reconnect to continue using it.');}else{render('login');status('Wallet locked. Continue to restore or create the wallet.');}}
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
const chainFetcher=createNativeChainFetcher({authorization:()=>({address:identity?.address,credentialId:identity?.passkeyVerifiedCredentialId,verificationVersion:identity?.passkeyVerificationVersion})});
const controller=nativeWalletProvider({onLock:expired,
 identity:{current:()=>api('session'),unlockInput:async()=>{if(!pendingUnlock)throw Error('explicit-unlock-required');const x=pendingUnlock;pendingUnlock=null;return x;}},
 chain:nativePreprodChain(chainFetcher),
 policy:nativePolicy({fetcher:chainFetcher,stp:createNativeStpPolicy({...createNativeStpReads({fetcher:chainFetcher}),ledger:createWalletPreparationLedger(chainFetcher)})}),
 review:{transaction:({verified,address,hash})=>review(verified.display,{approved:true,address,hash}),message:({payload})=>review(new TextDecoder().decode(Uint8Array.from(payload.match(/../g),x=>parseInt(x,16))),true)},
 journal:{read:async address=>(await api('journal/read',{address})).pending,
 reserve:async record=>(await api('journal/reserve',record)).ok,
 markAttempt:async(address,hash,managedProof={})=>(await api('journal/attempt',{address,hash,...managedProof})).ok}
});
nativeRpc({getApi:()=>identity?.signingEnabled===true&&(identity.passkeysEnabled!==true||authViaPasskey&&identity.passkeyRecoveryManagementEnabled===true&&identity.passkeyRecoveryReady===true&&identity.passkeySessionVerified===true)?handle:null,lock,onPhase:phase=>{
 const text={connected:'Connected to Dyad. Keep this wallet tab open while Preprod data is checked.', 'chain-check':'Checking Cardano Preprod data. Keep this wallet tab open.', 'chain-ready':'Preprod data checked. Return to the original Dyad tab to start read-only identity verification.', 'message-review':'Review the requested message below. This is not a transaction.', 'message-ready':'Message signature returned. Return to the original Dyad tab to finish identity verification.'};
 if(text[phase])status(text[phase]);
}});
const storageKey=s=>'dyad-native-v1:'+s;
function readBackup(s){try{return JSON.parse(localStorage.getItem(storageKey(s)));}catch{return null;}}
function saveBackup(s,v){localStorage.setItem(storageKey(s),JSON.stringify(v));}
async function ensureCurrent(v,old){
 const current=await api('session');
 if(v!==version||!current||current.subject!==old.subject||current.sessionId!==old.sessionId)throw Error('identity-changed');
 return current;
}
async function readPasskeys(old){
 const list=await api('passkeys');
 if(list?.enabled!==true||!Array.isArray(list.credentials)||list.credentials.length>5||list.credentials.some(x=>!isCredentialId(x.id)||!isHex(x.prfSalt,64)||!isAddress(x.address)||x.address!==old.address)||new Set(list.credentials.map(x=>x.id)).size!==list.credentials.length||!old.bound&&list.credentials.length)throw Error('passkey-directory-unavailable');
 if(old.passkeyRecoveryManagementEnabled===true){
  if(typeof list.recoveryReady!=='boolean'||!isHex(list.stateVersion,64)||list.credentials.some(x=>typeof x.recoveryVerified!=='boolean')||list.recoveryReady!==(list.credentials.filter(x=>x.recoveryVerified).length>=2))throw Error('passkey-directory-unavailable');
 }
 passkeyDirectory=list;passkeys=list.credentials;return list;
}
const credentialLabel=(c,i)=>'Passkey '+(i+1)+(typeof c.recoveryVerified==='boolean'?(c.recoveryVerified?' · recovery verified':' · recovery not yet verified'):'');
function showPasskeyLanding(){
 if(!identity)return render('login');
 if(!identity.bound)return render('passkey-create');
 if(!passkeys.length)return render('passkey-migrate');
 const select=$('passkey-select'),old=select.value;select.replaceChildren();
 passkeys.forEach((c,i)=>{const o=document.createElement('option');o.value=c.id;o.textContent=credentialLabel(c,i);select.append(o);});
 if(passkeys.some(x=>x.id===old))select.value=old;
 show('credential-selection',passkeys.length>1);render('passkey-use');
}
function selectedCredential(){
 const id=$('passkey-select').value;
 if(!passkeys.some(c=>c.id===id))throw Error('passkey-not-registered');return id;
}
function passkeyGuard(v,old){
 const signal=passkeyAbort?.signal;
 return async()=>{
  // Some platform prompts temporarily hide Safari. Let the native prompt
  // complete, then allow a short bounded interval for foreground return,
  // without decrypting/creating a wallet or sending proof while hidden.
  if(document.hidden){
   status('Return to this wallet page to continue device verification.');
   await new Promise(resolve=>{let timer;const finish=()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',visible);signal?.removeEventListener('abort',finish);resolve();};const visible=()=>{if(!document.hidden)finish();};timer=setTimeout(finish,5000);document.addEventListener('visibilitychange',visible);signal?.addEventListener('abort',finish,{once:true});if(!document.hidden||signal?.aborted)finish();});
  }
  signal?.throwIfAborted();
  if(document.hidden)throw Error('passkey-focus-required');
  const x=await ensureCurrent(v,old);
  if(!x.passkeysEnabled)throw Error('passkey-paused');
  if(document.hidden)throw Error('passkey-focus-required');
  return x;
 };
}
function beginPasskeyOperation(){
 passkeyAbort?.abort();clearTimeout(passkeyTimer);
 passkeyAbort=new AbortController();const pending=passkeyAbort;
 passkeyTimer=setTimeout(()=>pending.abort(new DOMException('Device verification timed out','TimeoutError')),95000);
 show('cancel-device-prompt',true);$('cancel-device-prompt').disabled=false;
 status('Waiting for your passkey provider. Complete its prompt, or cancel if it does not respond.');
 return pending.signal;
}
$('cancel-device-prompt').onclick=()=>{passkeyAbort?.abort(new DOMException('Device verification cancelled','AbortError'));status('Cancelling device verification…');};
function showReady(old,viaPasskey){
 authViaPasskey=viaPasskey;$('address').textContent=bech32(old.address);
 const management=identity.passkeyRecoveryManagementEnabled===true,ready=management&&identity.passkeyRecoveryReady===true;
 $('funding-note').textContent=identity.transactionsEnabled===true&&identity.signingEnabled===true&&(!identity.passkeysEnabled||ready&&identity.passkeySessionVerified===true)?'Receive test ADA at this address only.':'Connection and recovery acceptance only. Do not fund this wallet yet.';
 show('export',!!envelope&&envelope.address===old.address);show('add-passkey',viaPasskey);show('passkey-advanced',viaPasskey);
 show('passkey-management',viaPasskey&&management);
 if(management){
  const count=passkeys.filter(c=>c.recoveryVerified).length;
  $('recovery-readiness').textContent=ready?count+' distinct passkeys have restored this wallet. Verify provider independence before funding.':count+' recovery-verified passkey'+(count===1?'':'s')+'. A second verified recovery is required before transaction access.';
  show('verify-backup',passkeys.length>1);show('manage-passkeys',passkeys.length>1&&count>=1);
 }
 render('ready');status(identity.signingEnabled!==true||identity.passkeysEnabled===true&&(!ready||identity.passkeySessionVerified!==true)?'Recovery verified. Signing is disabled for this acceptance stage.':window.opener?'Recovery verified. Keep this window open while Dyad connects; review the read-only membership proof if requested.':'Recovery verified. Connect through Dyad when ready.');previouslyUnlocked=true;
}
async function start(){
 lock();const v=version;
 try{
  identity=await api('session');passkeys=[];passkeyDirectory=null;passkeyClient=null;envelope=null;
  if(v!==version||document.hidden)return;
  show('logout',!!identity);
  if(!identity){render('login');show('google',!window.opener);show('standalone-login',!!window.opener);show('retry-login',!!window.opener);status(window.opener?'Sign in in a separate secure tab, then return here and continue.':'Sign in to create or restore your own wallet.');return;}
  if(identity.passkeysEnabled===true){
   passkeys=[];passkeyClient=createPasskeyClient({request:api,onCeremony:open=>{devicePromptOpen=open;}});
   await readPasskeys(identity);
   if(v!==version)return;
   envelope=identity.bound?readBackup(identity.subject):null;
   showPasskeyLanding();
   status(identity.bound?(passkeys.length?'Unlock your existing wallet with its registered passkey.':'Verify your existing wallet once to add a passkey.'):'Your wallet will be created privately on this device and protected by a passkey.');
   if(!passkeyClient.capable())status('This browser cannot use passkeys. Try a supported browser/device; no wallet was created.');
   return;
  }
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
function passkeyError(e){
 const code=e?.message;
 if(code==='passkey-prf-unsupported')return 'This provider did not return secure wallet encryption data. Try a supported passkey provider on this device. No wallet was replaced.';
 if(code==='existing-wallet-backup-required')return 'This device does not have your original wallet backup. Import the encrypted backup and enter its passphrase, or enter the original 24 recovery words. A password alone cannot restore a wallet.';
 if(code==='invalid-recovery'||code==='wrong-account-wallet'||code==='legacy-wallet-proof-failed')return 'The original backup, recovery words or passphrase did not unlock the wallet already bound to this account. Check them privately. Your existing wallet was not changed.';
 if(code==='passkey-focus-required')return 'Return to the wallet page after Face ID or your device prompt, then retry. No wallet was changed.';
 if(['NotAllowedError','AbortError','TimeoutError'].includes(e?.name))return 'Device verification did not complete. Cancel any remaining provider prompt, return here, and try another supported provider or a direct phone browser. No wallet was replaced.';
 return 'Could not verify this passkey or wallet. Reconnect and check the existing wallet before retrying.';
}
function run(fn){if(busy)return;busy=true;for(const x of document.querySelectorAll('button'))x.disabled=true;void fn().catch(async e=>{clearSecrets();if(identity?.passkeysEnabled===true){disposeRegistration();const message=passkeyError(e);if(!document.hidden){await start();status(message);}else{lock();deferredStatus=message;}}else status('Could not verify this action. Check the recovery words/passphrase and retry, or sign out and reconnect.');}).finally(()=>{passkeyAbort=null;clearTimeout(passkeyTimer);passkeyTimer=null;devicePromptOpen=false;show('cancel-device-prompt',false);busy=false;for(const x of document.querySelectorAll('button'))x.disabled=false;});}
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
 showReady(old,false);
});
$('backup-file').onchange=()=>run(async()=>{const file=$('backup-file').files?.[0];if(!file||file.size>4096||!identity?.bound)throw Error('invalid-backup');const candidate=JSON.parse(await file.text());if(candidate.subject!==identity.subject||candidate.address!==identity.address)throw Error('wrong-account-wallet');envelope=candidate;$('backup-file').value='';status('Encrypted backup loaded. Enter its independent passphrase to verify it.');});
$('recover-button').onclick=()=>{lock();render('restore','protect');status('You must restore the exact bound wallet.');};
$('lock').onclick=()=>{lock();if(identity?.passkeysEnabled===true)showPasskeyLanding();else render('unlock');status('Wallet locked. Return to Dyad and reconnect to use it.');};
$('logout').onclick=()=>run(async()=>{lock();await api('logout',{});identity=envelope=passkeyClient=null;passkeys=[];await start();});
$('export').onclick=()=>run(async()=>{
 if(!handle||!identity?.bound||!envelope)throw Error('locked');
 await ensureCurrent(version,identity);
 const url=URL.createObjectURL(new Blob([JSON.stringify(envelope)],{type:'application/json'}));
 try{const a=document.createElement('a');a.href=url;a.download='dyad-wallet-encrypted-backup.json';a.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
});

async function startPasskey(mode){
 if(!identity?.passkeysEnabled||!passkeyClient)throw Error('passkey-paused');
 const old=identity,v=version;
 if(mode==='new'&&old.bound||mode!=='new'&&!old.bound||mode==='additional'&&!passkeys.length)throw Error('identity-changed');
 const oldId=mode==='additional'?selectedCredential():null;
 const signal=beginPasskeyOperation(),current=passkeyGuard(v,old);
 const flow=await passkeyClient.startRegistration({identity:old,current,signal});
 await current();
 registration={mode,flow,old,oldId,version:v,prepared:null};$('confirm-passkey').textContent='Confirm passkey';
 show('legacy-confirm',mode==='legacy');show('legacy-pass-label',!!envelope&&envelope.address===old.address);
 $('passkey-confirm-note').textContent=mode==='additional'?'Confirm the new backup passkey first. You will then verify the existing passkey in a separate action.':mode==='legacy'?'Enter the original backup first, then confirm this new passkey.':'Confirm the passkey to create and protect your wallet.';
 render('passkey-confirm');status('Complete one more device verification to finish.');
}
$('create-passkey').onclick=()=>run(()=>startPasskey('new'));
$('migrate-passkey').onclick=()=>run(()=>startPasskey('legacy'));
$('recover-passkey').onclick=()=>run(()=>startPasskey('legacy'));
$('backup-passkey').onclick=()=>run(()=>startPasskey('additional'));
$('add-passkey').onclick=()=>run(async()=>{lock();await startPasskey('additional');});
$('cancel-passkey').onclick=()=>run(start);
$('legacy-file').onchange=()=>run(async()=>{const file=$('legacy-file').files?.[0];if(!file||file.size>4096||!identity?.bound)throw Error('invalid-backup');const x=JSON.parse(await file.text());if(x.subject!==identity.subject||x.address!==identity.address)throw Error('wrong-account-wallet');envelope=x;$('legacy-file').value='';show('legacy-pass-label',true);status('Existing encrypted backup loaded. Enter its passphrase once.');});
$('confirm-passkey').onclick=()=>run(async()=>{
 const reg=registration;if(!reg||reg.version!==version)throw Error('registration-expired');
 const {old,flow,mode,oldId}=reg;
 let words='',password='',legacyBackup=null;
 if(mode==='legacy'){
  words=$('legacy-phrase').value.trim();password=$('legacy-pass').value;legacyBackup=envelope;
  // Keep the provisional enrollment available while asking for a missing
  // backup: no additional device prompt or server call is needed yet.
  if(!words&&(!legacyBackup||!password)){status(passkeyError(Error('existing-wallet-backup-required')));return;}
  // Capture once in this bounded local operation, never in storage. Clear
  // DOM immediately. Native OS dialogs can temporarily hide the page.
  clearSecrets();
 }
 const signal=beginPasskeyOperation(),current=passkeyGuard(reg.version,old);
 try{
  if(mode==='additional'&&!reg.prepared){
   const prepared=await passkeyClient.prepareRegistration({flow,identity:old,current,signal});
   try{await current();if(registration!==reg)throw Error('registration-expired');reg.prepared=prepared;}
   catch(e){prepared.dispose();throw e;}
   $('passkey-confirm-note').textContent='Now use the original passkey to verify the existing wallet. No wallet key has been restored yet.';
   $('confirm-passkey').textContent='Verify existing passkey';status('New backup passkey verified. Continue with the original passkey.');
   return;
  }
  async function entropyProvider(){
   if(mode==='new')return generateRecoveryEntropy();
   if(mode==='additional')return passkeyClient.unlockEntropy({id:oldId,identity:old,current,signal});
   try{
    if(words)return recoveryEntropy(words);
    return await openLegacyRecoveryEntropy({envelope:legacyBackup,subject:old.subject,password,expectedAddress:old.address});
   }catch{throw Error('legacy-wallet-proof-failed');}
  }
  const result=await passkeyClient.finishRegistration({flow,identity:old,current,entropyProvider,signal,prepared:reg.prepared});
  await current();disposeRegistration();clearSecrets();
  // Force fresh server read and actual passkey restore for later access;
  // no address is changed and the old encrypted backup is never overwritten.
  await start();
  status(mode==='additional'?'Backup passkey added. Verify recovery on another device before funding.':'Passkey wallet created or upgraded. Unlock with your passkey; verify recovery on another device before funding.');
 }finally{words='';password='';legacyBackup=null;}
});
$('unlock-passkey').onclick=()=>run(async()=>{
 const old=identity,v=version,id=selectedCredential(),signal=beginPasskeyOperation(),current=passkeyGuard(v,old);
 let supplied;
 try{
  supplied=await passkeyClient.unlock({id,identity:old,current,signal});
  await current();pendingUnlock={...supplied,passkey:true};
  const unlocked=await controller.provider.enable();
  const after=await current();if(!after.bound||after.address!==old.address)throw Error('wrong-account-wallet');
  identity=after;handle=unlocked;if(after.passkeyRecoveryManagementEnabled===true){await readPasskeys(after);await current();}showReady(old,true);
 }catch(e){controller.lock();throw e;}finally{pendingUnlock=null;supplied?.prf.fill(0);}
});
$('show-recovery').onclick=()=>run(async()=>{
 const old=identity,v=version,id=selectedCredential(),signal=beginPasskeyOperation(),current=passkeyGuard(v,old);
 if(!handle||!authViaPasskey)throw Error('locked');
 let entropy;
 try{entropy=await passkeyClient.unlockEntropy({id,identity:old,current,signal});await current();hideRecovery();$('recovery-display').value=recoveryPhrase(entropy);show('advanced-export',true);recoveryTimer=setTimeout(hideRecovery,60000);status('Recovery words are private. They will be hidden automatically.');}
 finally{entropy?.fill(0);}
});
$('hide-recovery').onclick=hideRecovery;
$('verify-backup').onclick=()=>{lock();showPasskeyLanding();status('Choose another passkey and unlock it. Test on a different device/provider when possible.');};
function fillRevocationSelects(){
 const target=$('revoke-target'),authorizer=$('revoke-authorizer');
 for(const x of [target,authorizer]){x.replaceChildren();const blank=document.createElement('option');blank.value='';blank.textContent='Choose passkey';x.append(blank);}
 passkeys.forEach((c,i)=>{for(const select of [target,authorizer]){if(select===authorizer&&!c.recoveryVerified)continue;const option=document.createElement('option');option.value=c.id;option.textContent=credentialLabel(c,i);select.append(option);}});
}
$('manage-passkeys').onclick=()=>run(async()=>{
 if(!handle||!authViaPasskey||identity?.passkeyRecoveryManagementEnabled!==true)throw Error('locked');
 const old=identity,v=version;await readPasskeys(old);await ensureCurrent(v,old);
 if(passkeys.length<2||!passkeys.some(c=>c.recoveryVerified))throw Error('recovery-route-required');
 // Do not leave an application signer handle open while revoking credentials.
 lock();fillRevocationSelects();render('passkey-revoke');status('Choose a passkey to revoke and a verified passkey that you will retain.');
});
$('cancel-revoke').onclick=()=>run(start);
$('confirm-revoke').onclick=()=>run(async()=>{
 const old=identity,v=version,targetId=$('revoke-target').value,authorizerId=$('revoke-authorizer').value,stateVersion=passkeyDirectory?.stateVersion;
 if(old?.passkeyRecoveryManagementEnabled!==true||!targetId||targetId===authorizerId||!passkeys.some(c=>c.id===targetId)||!passkeys.some(c=>c.id===authorizerId&&c.recoveryVerified)||!isHex(stateVersion,64))throw Error('recovery-route-required');
 const signal=beginPasskeyOperation(),current=passkeyGuard(v,old);
 await passkeyClient.revoke({identity:old,current,targetId,authorizerId,stateVersion,signal});
 lock();identity=null;handle=null;passkeys=[];passkeyDirectory=null;passkeyClient=null;
 await start();status('Passkey revoked. All wallet sessions were closed. Sign in with Google and verify a retained passkey.');
});

addEventListener('pagehide',lock);
document.addEventListener('visibilitychange',()=>{
 if(document.hidden){reviewCancel?.();if(devicePromptOpen){clearSecrets();}else if(passkeyAbort&&!passkeyAbort.signal.aborted){lock();}else if(!handle){lock();}else{clearSecrets();$('backup-file').value='';}}
 else if(!handle&&!busy)void start().then(()=>{if(deferredStatus){status(deferredStatus);deferredStatus=null;}});
});
void start();
