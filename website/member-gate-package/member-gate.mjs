import {mergeWitness} from '/parity/merge-witness.mjs';

const el = id => document.getElementById(id);
const official = ['https://stake-to-perk-preprod.vercel.app','https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site'];
const strings = {
  home:['返回首頁','Back to home'],
  title:['訂閱並解鎖會員內容','Subscribe and unlock member content'],
  plan:['方案','Plan'], wallet:['錢包','Wallet'], subscribe:['訂閱','Subscribe'], chain:['收錄','On-chain'], access:['解鎖','Unlock'],
  progress:['體驗進度','Experience progress'], done:['已完成','Complete'], walletSelect:['選擇錢包','Choose a wallet'],
  checkPlan:['核對方案','Check plan'],
  planHelp:['用創作者的邀請連結核對方案與最低訂閱額。','Check the plan and its minimum amount using the creator’s invitation.'],
  invite:['創作者邀請連結','Creator invitation'],
  unavailableGate:['目前可核對方案，會員門禁暫時無法使用。','The plan can be checked. Membership access is temporarily unavailable.'],
  nativePlan:['開啟原版 Preprod 訂閱','Open the Preprod experience'],
  connect:['連接會員錢包','Connect member wallet'],
  walletHelp:['用自己的 Cardano Preprod 錢包。已有本機訂閱回執的錢包可接著驗證。','Use your Cardano Preprod wallet. You can continue with a subscription receipt saved in this browser.'],
  amountTitle:['設定訂閱金額','Choose subscription amount'],
  amountLabel:['訂閱金額（tADA）','Subscription amount (tADA)'],
  amountHelp:['訂閱將金額移到雙憑證地址，你的錢包保留本金的付款權。','Subscribing moves the amount to a dual-credential address. Your wallet retains the payment right.'],
  preview:['預覽交易','Preview transaction'],
  reviewTitle:['核對並簽署交易','Review and sign transaction'],
  reviewHelp:['這筆會送上 Preprod。請在錢包內核對金額與手續費。','This transaction goes to Preprod. Check the amount and fee in your wallet.'],
  send:['簽署並送出訂閱','Sign and submit subscription'],
  waitTitle:['等待 Preprod 收錄','Wait for Preprod inclusion'],
  waitHelp:['收錄後才會進到訊息簽署。請保留這筆回執。','Continue to message signing after inclusion. Keep this receipt.'],
  checkChain:['查詢鏈上狀態','Check chain status'],
  receipt:['查看交易回執','View transaction receipt'],
  checkQualification:['改用訊息檢查資格或到期狀態','Check eligibility or expiry by signing a message'],
  lockedTitle:['會員內容已鎖定','Member content is locked'],
  verify:['簽署訊息，驗證資格','Sign a message to verify'],
  restart:['開始新的訂閱','Start a new subscription'],
  manage:['管理或退出訂閱','Manage or exit subscription'],
  exitHelp:['退出需在錢包確認交易。鏈上收錄後，回來核對資格，會員內容會鎖回。','Confirm the exit transaction in your wallet. Return and check access again after inclusion.'],
  back:['上一步','Back'],
  changeWallet:['返回錢包選擇','Back to wallet selection'],
  note:['僅使用 Preprod 測試幣。訂閱或退出有測試網手續費，會員資格的訊息驗證免費。','Use Preprod test ADA. Joining or exiting has a testnet fee. Message signing is free.'],
  practice:['開啟免錢包模擬','Open the wallet-free simulation'],
  locked:['尚未解鎖','Locked'], pending:['等待鏈上確認','Pending confirmation'], verifying:['驗證中','Verifying'],
  unlocked:['驗證通過','Verified'], revoked:['已鎖回','Access locked again'], error:['未能驗證','Verification failed'],
  unlockedTitle:['會員內容已解鎖','Member content unlocked'],
  checkPlanNow:['正在核對方案…','Checking plan…'],
  planOpen:['方案已驗證。最低金額 {0}。','Plan verified. Minimum {0}.'],
  planClosed:['此方案已停止接受新訂閱。最低金額 {0}。','This plan is closed to new subscriptions. Minimum {0}.'],
  planPrefilled:['創作者邀請已預填。按「核對方案」即可查詢鏈上狀態。','Invitation prefilled. Choose “Check plan” to verify it on-chain.'],
  pickWallet:['請選擇自己的 Preprod 會員錢包。','Choose your Preprod member wallet.'],
  noWallet:['請在有 CIP-30 Preprod 錢包的瀏覽器開啟此頁。','Open this page in a browser with a CIP-30 Preprod wallet.'],
  openWallet:['請在錢包視窗確認連接。','Confirm the connection in your wallet.'],
  walletConnected:['已連接 {0}。','Connected to {0}.'],
  noClosedReceipt:['此方案已停止加入。請選擇有既有訂閱回執的錢包。','This plan is closed to new subscribers. Choose a wallet with a saved receipt.'],
  quote:['訂閱 {0}，預估手續費 {1}。','Subscription {0}. Estimated fee {1}.'],
  signingJoin:['請在錢包核對金額和手續費，再確認送出。','Review the amount and fee in your wallet, then submit.'],
  submitting:['正在請錢包送出交易…','Waiting for the wallet to submit…'],
  submitted:['已請錢包提交。正在等鏈上收錄。','Submission requested. Waiting for chain inclusion.'],
  unknownSubmit:['送出結果暫時無法確認。請先用這筆回執查詢，避免重複送出。','The submission result is unclear. Check this receipt before attempting another transaction.'],
  savedReceipt:['已找到這個錢包的訂閱回執，正在查詢鏈上狀態。','A subscription receipt was found for this wallet. Checking the chain.'],
  waiting:['尚未查到收錄。請稍等，保留這筆回執。','Inclusion is pending. Keep this receipt and check again shortly.'],
  readIssue:['暫時無法查詢 Preprod，請稍後用原回執再查。','Preprod status is temporarily unavailable. Keep this receipt and check again shortly.'],
  preAccess:['Preprod 已收錄於區塊 #{0}。簽署訊息來驗證目前資格，無需手續費。','Preprod included the transaction in block #{0}. Sign a free message to check eligibility.'],
  fallbackAccess:['簽署訊息來查目前資格或交易是否逾期。這項檢查免費。','Sign a free message to check eligibility or whether the transaction expired.'],
  prepareMessage:['正在準備驗證訊息…','Preparing the message…'],
  signMessage:['請在錢包簽署驗證訊息。這個步驟免費。','Sign the verification message in your wallet. This step is free.'],
  verified:['已確認 Preprod 區塊 #{0}。訂閱本金 {1}。','Confirmed Preprod block #{0}. Subscription principal {1}.'],
  relock:['已暫停顯示內容。請重新驗證。','Content display paused. Verify again to continue.'],
  returnToVerify:['返回此頁後可重新驗證。','Verify again when you return.'],
  cancelled:['錢包已取消或切換。請重新確認目前帳戶。','Wallet cancelled or changed. Check the selected account.'],
  'invalid-invite':['這個連結不是可核對的 Preprod 方案邀請。','This is not a valid Preprod plan invitation.'],
  'eligibility-pending':['Preprod 還需要更多確認。請稍後重新驗證。','Preprod needs more confirmations. Verify again shortly.'],
  ineligible:['目前無有效資格。請核對方案、錢包及訂閱是否已退出或到期。','Eligibility could not be established. Check your plan, wallet and current subscription.'],
  'invalid-wallet-proof':['這次的訊息簽章無法驗證。請重試簽署訊息，保留原訂閱。','The message signature failed verification. Retry the message and keep the current subscription.'],
  'invalid-amount':['請輸入大於零且不超過六位小數的測試幣金額。','Enter a positive test ADA amount with up to six decimal places.'],
  'wallet-address':['請選擇支援付款金鑰簽章的 Preprod 帳戶。','Choose a Preprod account that supports payment-key signing.'],
  'expired-proof':['驗證已逾期。請再次簽署訊息。','Verification expired. Sign a fresh message.'],
  'used-proof':['這則驗證訊息已使用。請重新驗證。','This message was used. Verify with a fresh message.'],
  'missing-bound-join':['此方案沒有這個錢包的門禁訂閱憑證。請從本頁加入方案。','This wallet has no gate receipt for this plan. Join from this page.'],
  'principal-spent':['原訂閱資產已移出，會員內容已鎖回。','The subscription output was spent. Member content is locked.'],
  'join-expired':['這筆交易已逾期且查無收錄。你可以重新預覽。','The transaction expired without inclusion. You can preview a new one.'],
  unavailable:['暫時無法核對 Preprod。請稍後再試。','Preprod could not be checked. Try again shortly.'],
};
let language = navigator.language?.startsWith('zh') ? 'zh' : 'en';
try { language = localStorage.getItem('dyad-language') || language; } catch {}
const fixed = new Map();
let pane='plan', plan, wallet, preview, record, session, content;
let expiryTimer, refreshTimer, receiptTimer, receiptAttempts=0, receiptReadGeneration=null, generation=0, inProgress=false;
const paneSteps={plan:'plan',wallet:'wallet',amount:'subscribe',review:'subscribe',wait:'wait',access:'access'};
const stepOrder=['plan','wallet','subscribe','wait','access'];
const stepCopy={plan:'plan',wallet:'wallet',subscribe:'subscribe',wait:'chain',access:'access'};

function text(key, ...args) {
  return (strings[key]?.[language==='zh'?0:1]??'').replace(/\{(\d+)\}/g,(_,n)=>String(args[n]??''));
}
function say(id,key,...args) {
  fixed.set(id,[key,...args]);
  const value=text(key,...args);
  if(el(id).textContent!==value)el(id).textContent=value;
}
function paint() {
  document.documentElement.lang=language==='zh'?'zh-Hant':'en';
  document.title=text('title')+' · Dyad';
  el('language').textContent=language==='zh'?'EN':'中文';
  el('language').ariaLabel=language==='zh'?'Switch to English':'切換中文';
  el('progress').ariaLabel=text('progress');
  el('wallet').ariaLabel=text('walletSelect');
  for(const node of document.querySelectorAll('[data-t]'))node.textContent=text(node.dataset.t);
  for(const [id,args] of fixed)say(id,...args);
  paintContent();
  paintSteps();
}
function paintContent() {
  el('note-title').textContent=(language==='zh'?content?.titleZh:content?.title)??'';
  el('note-body').textContent=(language==='zh'?content?.bodyZh:content?.body)??'';
}
function paintSteps() {
  const active=stepOrder.indexOf(paneSteps[pane]);
  stepOrder.forEach((key,index)=>{
    const node=el('step-'+key);
    if(index===active)node.setAttribute('aria-current','step');
    else node.removeAttribute('aria-current');
    node.toggleAttribute('data-complete',index<active);
    node.ariaLabel=text(stepCopy[key])+(index<active?' · '+text('done'):'');
  });
}
function step(next,focus=true) {
  if(next!=='wait')clearTimeout(receiptTimer);
  pane=next;
  for(const card of document.querySelectorAll('[data-pane]'))card.hidden=card.dataset.pane!==next;
  el('back').hidden=next==='plan';
  say('back',next==='wait'||next==='access'?'changeWallet':'back');
  paintSteps();
  if(focus)document.querySelector('[data-pane="'+next+'"] h2').focus();
}
el('language').addEventListener('click',()=>{
  language=language==='zh'?'en':'zh';
  try { localStorage.setItem('dyad-language',language); } catch {}
  paint();
});
function setState(state) {
  el('result').dataset.state=state;
  say('gate-state',state);
}
function cancelled(e) { return [1,3,-3,4001].includes(e?.code) || e?.message === 'wallet-changed'; }
function message(e) {
  if(cancelled(e))return 'cancelled';
  if(e?.code==='pending')return 'eligibility-pending';
  return strings[e?.code]?e.code:'unavailable';
}
function key() {return 'dyad:member-gate:'+plan.policy+':'+wallet.address.slice(2,58)}
function recordRead() {
  try {
    const saved=JSON.parse(localStorage.getItem(key())??'null');
    return /^[a-f0-9]{64}$/.test(saved?.tx)&&typeof saved?.receipt==='string'?saved:null;
  } catch { return null; }
}
function recordWrite() {
  try { localStorage.setItem(key(),JSON.stringify(record)); } catch {}
}
function lock(status) {
  clearTimeout(expiryTimer);clearTimeout(refreshTimer);
  session=content=null;
  setState('locked');
  el('unlocked').hidden=el('restart').hidden=true;
  el('verify').hidden=false;
  paintContent();
  say('content-title','lockedTitle');
  if(status)say('qualification',status);
}
function failQualification(error) {
  lock(message(error));
  setState(error?.code==='pending'?'pending':error?.code==='principal-spent'?'revoked':'error');
  if(plan?.canJoin&&record&&['principal-spent','join-expired'].includes(error?.code)){
    el('verify').hidden=true;
    el('restart').hidden=false;
  }
}
function resetWallet() {
  generation++;
  clearTimeout(receiptTimer);
  el('check').disabled=false;
  wallet=preview=record=null;
  lock();
  el('wait-receipt').removeAttribute('href');
}
function invalidate() {
  resetWallet();
  plan=null;
  step('plan',false);
  el('gate-unavailable').hidden=el('native-plan').hidden=true;
  el('native-plan').removeAttribute('href');
  el('manage').removeAttribute('href');
}
async function api(path, body) {
  const r=await fetch('/api/member-gate/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({invite:plan.invite,...body}),
    signal:AbortSignal.timeout(30000),cache:'no-store'});
  const value=await r.json();
  if (!r.ok) throw Object.assign(new Error(value.code),{code:value.code});
  return value;
}
function inviteUrl(value) {
  const url = new URL(value);
  if (!official.includes(url.origin)||url.username||url.password||!['/demo','/demo.html'].includes(url.pathname)||
      !/^#plan=[A-Za-z0-9_-]+$/.test(url.hash)) throw Object.assign(new Error(),{code:'invalid-invite'});
  return url;
}
function listWallets() {
  const options = Object.entries(window.cardano ?? {}).filter(([,provider])=>typeof provider?.enable==='function');
  el('wallet').replaceChildren(...options.map(([key, provider])=>new Option(String(provider.name??key).slice(0,50),key)));
  el('connect').disabled=!options.length;
  say('wallet-status',options.length?'pickWallet':'noWallet');
}
async function liveWallet() {
  if (await wallet.api.getNetworkId()!==0 || (await wallet.api.getChangeAddress()).toLowerCase()!==wallet.address) throw new Error('wallet-changed');
}
const amounts = value => {
  if (!/^\d{1,7}(?:\.\d{1,6})?$/.test(value)) throw Object.assign(new Error(),{code:'invalid-amount'});
  const [whole,frac='']=value.split('.');
  return String(BigInt(whole)*1000000n+BigInt(frac.padEnd(6,'0')));
};
function display(value) {
  const n=BigInt(value);
  const remainder=String(n%1000000n).padStart(6,'0').replace(/0+$/,'');
  return String(n/1000000n)+(remainder?'.'+remainder:'')+' tADA';
}
function run(button, status, action) {
  return async event=>{
    event?.preventDefault();
    if(inProgress)return;
    inProgress=true;
    const control=el(button);
    control.disabled=el('back').disabled=true;
    control.setAttribute('aria-busy','true');
    try { await action(); }
    catch(e) { if(status==='qualification')failQualification(e);else say(status,message(e)); }
    finally {
      control.disabled=el('back').disabled=false;
      control.removeAttribute('aria-busy');
      inProgress=false;
    }
  };
}
el('invite-form').addEventListener('submit',run('inspect','plan-status',async()=>{
  invalidate();
  let url;
  try { url=inviteUrl(el('invite').value.trim()); }
  catch { throw Object.assign(new Error(),{code:'invalid-invite'}); }
  plan={invite:url.href};
  say('plan-status','checkPlanNow');
  const id=generation;
  const result=await api('inspect',{});
  if(id!==generation)return;
  Object.assign(plan,result);
  const summary=plan.canJoin?'planOpen':'planClosed';
  say('plan-status',summary,display(plan.minimum));
  if(plan.verificationReady===false){
    el('gate-unavailable').hidden=false;
    el('native-plan').href=url.href;
    el('native-plan').hidden=false;
    return;
  }
  say('wallet-plan',summary,display(plan.minimum));
  say('amount-plan',summary,display(plan.minimum));
  el('manage').href='/demo'+url.hash;
  listWallets();
  step('wallet');
}));
el('invite').addEventListener('input',()=>{invalidate();say('plan-status','');});
el('connect').addEventListener('click',run('connect','wallet-status',async()=>{
  resetWallet();
  const id=generation;
  say('wallet-status','openWallet');
  const provider=window.cardano?.[el('wallet').value];
  const connected=await provider.enable();
  if(id!==generation)return;
  const address=(await connected.getChangeAddress()).toLowerCase();
  if(await connected.getNetworkId()!==0 || !/^(?:(?:00|20)[0-9a-f]{112}|60[0-9a-f]{56})$/.test(address)) throw Object.assign(new Error(),{code:'wallet-address'});
  if(id!==generation)return;
  wallet={api:connected,address};
  record=recordRead();
  say('wallet-status','walletConnected',String(provider.name??'Preprod').slice(0,50));
  if(record){
    beginWait('savedReceipt');
    await checkReceipt();
  }else if(plan.canJoin){
    el('amount').value=display(plan.minimum).replace(' tADA','');
    say('member-status','');
    step('amount');
  }else say('wallet-status','noClosedReceipt');
}));
el('amount-form').addEventListener('submit',run('prepare','member-status',async()=>{
  const id=generation;
  preview=null;
  await liveWallet();
  const amount=amounts(el('amount').value.trim());
  const snapshot={networkId:0,changeAddress:wallet.address,utxos:await wallet.api.getUtxos()};
  await liveWallet();
  const payload=await api('prepare',{amount,wallet:snapshot});
  if(id!==generation)return;
  preview=payload;
  say('fee','quote',display(amount),display(preview.fee));
  say('sign-status','');
  step('review');
}));
el('amount').addEventListener('input',()=>{preview=null;});

function beginWait(status) {
  receiptAttempts=0;
  el('check-qualification').hidden=true;
  el('wait-receipt').href='https://preprod.cardanoscan.io/transaction/'+record.tx;
  say('submit-status','');
  say('wait-status',status);
  step('wait');
}
async function checkReceipt() {
  if(receiptReadGeneration===generation||pane!=='wait'||!record)return;
  const id=generation, saved=record;
  receiptReadGeneration=id;
  clearTimeout(receiptTimer);
  el('check').disabled=true;
  receiptAttempts++;
  try {
    const r=await fetch('/api/demo-receipt/'+saved.tx,{cache:'no-store',signal:AbortSignal.timeout(12000)});
    if(!r.ok)throw Error();
    const fact=await r.json();
    if(id!==generation||record!==saved||pane!=='wait')return;
    if(fact.network!=='preprod'||fact.txHash!==saved.tx)throw Error();
    if(fact.status==='included'&&Number.isSafeInteger(fact.block)&&fact.block>0){
      lock();
      say('qualification','preAccess',fact.block);
      step('access');
      return;
    }
    say('wait-status','waiting');
  }catch{
    if(id===generation&&record===saved&&pane==='wait')say('wait-status','readIssue');
  }finally{
    if(receiptReadGeneration===id){
      receiptReadGeneration=null;
      el('check').disabled=false;
    }
    if(id===generation&&record===saved&&pane==='wait'){
      el('check-qualification').hidden=receiptAttempts<4;
      if(receiptAttempts<6)receiptTimer=setTimeout(checkReceipt,8000);
    }
  }
}
el('check').addEventListener('click',()=>{if(!inProgress)void checkReceipt();});
el('check-qualification').addEventListener('click',()=>{
  if(inProgress||receiptReadGeneration===generation||!record||el('check-qualification').hidden)return;
  lock('fallbackAccess');
  step('access');
});
el('sign-join').addEventListener('click',run('sign-join','sign-status',async()=>{
  const id=generation, packet=preview;
  if(!packet||record)return;
  await liveWallet();
  say('sign-status','signingJoin');
  const signature=await wallet.api.signTx(packet.unsignedCbor,true);
  if(id!==generation||preview!==packet)return;
  await liveWallet();
  const raw=mergeWitness(packet.unsignedCbor,signature,packet.tx);
  // The signed receipt is stored before submission. A lost wallet response
  // must never invite this page to send a second subscription.
  record={tx:packet.tx, receipt:packet.receipt};
  recordWrite();
  beginWait('submitting');
  try {
    const hash=await wallet.api.submitTx(raw);
    if(id!==generation)return;
    say('submit-status',hash===packet.tx?'submitted':'unknownSubmit');
  } catch {
    if(id!==generation)return;
    say('submit-status','unknownSubmit');
  }
  await checkReceipt();
}));
function showContent(result, id, focus=false) {
  if(id!==generation||document.hidden)return;
  content=result.content;
  el('unlocked').hidden=false;
  el('verify').hidden=true;
  setState('unlocked');
  say('content-title','unlockedTitle');
  if(focus)el('content-title').focus();
  paintContent();
  say('qualification','verified',result.proof.block,display(result.proof.principal));
  clearTimeout(expiryTimer);clearTimeout(refreshTimer);
  expiryTimer=setTimeout(()=>lock('relock'),Math.min(result.displayMs,20000));
  refreshTimer=setTimeout(async()=>{
    if(!session||id!==generation)return;
    try {
      await liveWallet();
      const checked=await api('refresh',{session,receipt:record.receipt});
      if(session)showContent(checked,id);
    } catch(e) { if(id===generation)failQualification(e); }
  },10000);
}
el('verify').addEventListener('click',run('verify','qualification',async()=>{
  if(!record)return;
  const id=generation;
  lock('prepareMessage');
  setState('verifying');
  await liveWallet();
  const {challenge,message:payload}=await api('challenge',{address:wallet.address,receipt:record.receipt});
  say('qualification','signMessage');
  const signature=await wallet.api.signData(wallet.address,payload);
  if(id!==generation)return;
  await liveWallet();
  const checked=await api('verify',{challenge,signature,receipt:record.receipt});
  if(id!==generation)return;
  session=checked.session;
  showContent(checked,id,true);
}));
el('restart').addEventListener('click',()=>{
  if(inProgress||!record||!wallet||!plan?.canJoin||el('restart').hidden)return;
  try { localStorage.removeItem(key()); } catch {}
  record=null;preview=null;
  lock();
  el('amount').value=display(plan.minimum).replace(' tADA','');
  say('member-status','');
  step('amount');
});
el('back').addEventListener('click',()=>{
  if(inProgress)return;
  if(pane==='review'){
    preview=null;
    step('amount');
  }else if(pane==='wallet'){
    invalidate();
    step('plan');
  }else if(pane!=='plan'){
    resetWallet();
    listWallets();
    step('wallet');
  }
});
document.addEventListener('visibilitychange',()=>{if(document.hidden)lock('returnToVerify');});
paint();
const invited=new URL(location.href).searchParams.get('invite');
if(invited)el('invite').value=invited;
else if(!el('invite').value)void (async()=>{
  try{
    const r=await fetch('/api/member-gate/prefill',{cache:'no-store',signal:AbortSignal.timeout(10000)});
    if(!r.ok)return;
    const configuration=await r.json();
    const verified=inviteUrl(configuration.invite);
    if(!el('invite').value){
      el('invite').value=verified.href;
      say('plan-status','planPrefilled');
    }
  }catch {}
})();
