import {walletControls} from '/wallet-controls.mjs';
import {walletProviderID,prepareHostedWallet,getHostedWalletProvider,clearHostedConnection} from '/google/google-wallet.mjs';
import {paymentKeyFromHex,WalletSession} from '/wallet.mjs';

const copy = {
  merchantSettings: ['商家設定', 'Merchant settings'],
  managePlans: ['方案管理', 'Manage plans'],
  noSavedPlan: ['目前沒有已儲存的方案。可新增方案，或在下方找回既有方案。','No saved plans. Create a plan or recover an existing one below.'],
  viewPlan: ['查看', 'View'],
  planSummary: ['方案摘要', 'Plan summary'],
  planName: ['方案名稱','Plan name'],
  planNameHelp: ['名稱會儲存於此裝置；公開上架或更新名稱後，其他會員也能看到。','Saved on this device. List or update the name publicly to share it with members.'],
  planNameInvalid: ['請輸入 1–60 字的方案名稱。','Enter a plan name of 1–60 characters.'],
  updatePlanName: ['更新公開名稱','Update public name'],
  planStatusLabel: ['訂閱狀態','Subscription status'],
  visibilityLabel: ['目錄狀態','Visibility'],
  minimumLabel: ['最低質押額','Minimum stake'],
  chainDetails: ['鏈上紀錄與其他操作','On-chain details and other actions'],
  publicationBlock: ['發布區塊','Publication block'],
  merchantName: ['商家名稱','Merchant name'],
  saveMerchantName: ['儲存商家名稱','Save merchant name'],
  viewPublicDirectory: ['前往公開目錄','View public directory'],
  merchantNameHelp: ['最多 40 字，公開上架方案時才會顯示在商家目錄。','Up to 40 characters. It appears in the directory when you list a plan publicly.'],
  merchantNameInvalid: ['請輸入最多 40 字的商家名稱，使用文字、數字或常用標點。','Use up to 40 characters with letters, numbers or common punctuation.'],
  unnamedMerchant: ['未命名商家','Unnamed merchant'],
  copyInvite: ['複製訂閱邀請','Copy subscription invitation'],
  inviteCopied: ['已複製私有邀請連結。','Private invitation copied.'],
  inviteCopyFailed: ['無法複製，可回建立頁取得原邀請連結。','Copy unavailable. Use the invitation from the creation page.'],
  returnedPlan: ['方案已核對。請按「公開上架」並簽署訊息，訪客才會在目錄看到。','Plan verified. Choose List publicly and sign a message to show it to visitors.'],
  returnedConnect: ['請重新連接建立方案的錢包，核對剛發布的方案。','Reconnect the wallet that created the plan to verify your new publication.'],
  visibilityReadOnly: ['這是唯讀預覽。請到公開版上架或下架。','This preview is read-only. Visit the public site to manage listings.'],
  visibilityOffline: ['共享目錄暫未連線。方案已上鏈仍可憑邀請使用，暫時不能公開上架。','Directory storage is offline. Invitations still work for published plans, but public listing is unavailable.'],
  registerMerchant: ['註冊商家錢包', 'Register merchant wallet'],
  registerHelp: ['同一支付憑證發布的方案歸在同一個商家。註冊需在錢包簽署一則訊息，僅供本機管理。','Plans published with the same payment credential belong to one merchant. Sign a wallet message to register for this device.'],
  registerAction: ['驗證並註冊', 'Verify and register'],
  registerOk: ['商家錢包已驗證', 'Merchant wallet verified'],
  registerFailed: ['未能驗證簽名或 Preprod 質押狀態。','Could not verify the signature or Preprod stake status.'],
  registerStakeFirst: ['此錢包尚未完成 Preprod 質押憑證註冊。','This wallet needs Preprod stake registration first.'],
  stakeSetup: ['前往質押註冊', 'Set up stake registration'],
  manage: ['新增方案內容', 'Add plan details'],
  recover: ['找回已建立的方案', 'Recover a published plan'],
  recoverHelp: ['可貼上邀請連結，或找回這台裝置上次建立的方案。','Paste an invitation or recover the last plan created on this device.'],
  inviteLabel: ['方案邀請連結', 'Plan invitation'],
  inspect: ['核對鏈上方案', 'Verify on Preprod'],
  lastPlan: ['使用此裝置的上次方案', 'Use last plan on this device'],
  lastMissing: ['此裝置沒有可核對的方案，請貼上邀請連結。','No saved plan to verify on this device. Paste its invitation link.'],
  invalidInvite: ['請提供含完整方案的 Preprod 邀請連結。','Provide a complete Preprod plan invitation.'],
  planUnknown: ['暫時無法核對發布或鏈上狀態。請確認已收到發布交易，再試一次。','Publication or chain status could not be verified. Check the publication receipt and retry.'],
  published: ['發布已確認', 'Publication confirmed'],
  listed: ['已列在公開目錄', 'Listed publicly'],
  private: ['未上架，持邀請可查看', 'Unlisted · invitation access'],
  listingUnknown: ['公開清單暫無法查證', 'Public listing unavailable'],
  upcoming: ['尚未生效', 'Upcoming'],
  active: ['開放訂閱', 'Open for subscription'],
  ended: ['已結束', 'Ended'],
  closed: ['已停止接受新訂閱', 'Closed to new subscriptions'],
  paused: ['已暫停', 'Paused'],
  publication: ['查看發布交易', 'View publication transaction'],
  join: ['前往訂閱', 'Subscribe'],
  listingCount: ['個公開方案','public plans'],
  offerChecking: ['正在核對鏈上方案…','Checking on-chain plan…'],
  offerUnavailable: ['暫時無法核對此方案，請重新整理後再試。','Could not verify this plan. Refresh and try again.'],
  offerClosed: ['此方案目前不接受新訂閱。','This plan is not accepting new subscriptions.'],
  savePlan: ['歸戶並保存到此裝置', 'Save to this merchant on this device'],
  savedPlan: ['已保存到此裝置', 'Saved on this device'],
  saveFailed: ['此裝置無法保存方案。','This device could not save the plan.'],
  devicePlans: ['選擇方案', 'Select a plan'],
  ownerMismatch: ['此方案以另一支付憑證發布，請用原創作者錢包註冊。','A different payment credential published this plan. Register the original creator wallet.'],
  sharedHeading: ['公開上架方案', 'Public listings'],
  sharedUnavailable: ['共享目錄暫未連線。既有邀請仍可核對。', 'The shared directory is unavailable. You can still verify an invitation.'],
  publicHelp: ['商家已同意公開以下方案摘要。', 'Merchants have made these plan summaries public.'],
  noneListed: ['目前沒有商家公開上架。', 'No merchant listings yet.'],
  publicPlan: ['方案', 'Plan'],
  publishPlan: ['公開上架', 'List publicly'],
  unlistPlan: ['下架方案摘要', 'Unlist plan summary'],
  visibilityPublic: ['此方案摘要已公開。', 'Your plan summary is public.'],
  visibilityPrivate: ['此方案摘要已從共享目錄下架。', 'Your plan summary has been removed.'],
  visibilityUnknown: ['尚未確認變更，請重新查詢目錄。', 'Change unconfirmed. Refresh the directory.'],
  backDirectory: ['返回商家目錄', 'Back to directory'],
  portalIntro: ['在 Cardano Preprod 連接商家錢包，驗證後即可設定或管理方案。', 'Connect your Cardano Preprod merchant wallet to verify ownership and manage plans.'],
  walletBalance: ['錢包回報餘額', 'Wallet balance'],
  walletAddress: ['錢包地址', 'Wallet address'],
  copyAddress: ['複製', 'Copy'],
  copied: ['已複製地址', 'Address copied'],
  copyFailed: ['無法複製地址', 'Could not copy the address'],
  balanceUnavailable: ['餘額暫不可用', 'Balance unavailable'],
  switchWallet: ['切換錢包', 'Switch wallet'],
  reconnect: ['重新連接錢包', 'Reconnect wallet'],
  closeWallet: ['關閉錢包選擇', 'Close wallet chooser'],
  installed: ['已安裝', 'Installed'],
  walletNetworkHelp: ['請在錢包選擇 Cardano Preprod 測試帳戶。', 'Select a Cardano Preprod test account in your wallet.'],
  title: ['V2 商家目錄', 'V2 creator directory'],
  directory: ['商家與創作者', 'Merchants and creators'],
  overview: ['查看商家總覽', 'View merchant overview'],
  creatorEntry: ['商家入口', 'Merchant portal'],
  wallet: ['錢包', 'Wallet'],
  walletChoice: ['選擇 CIP-30 錢包', 'Select a CIP-30 wallet'],
  connect: ['連接錢包', 'Connect wallet'],
  disconnect: ['中斷連線', 'Disconnect'],
  google: ['UTXOS · 使用 Google 登入', 'UTXOS · Continue with Google'],
  googleName: ['UTXOS 錢包','UTXOS wallet'],
  googleComing: ['正在準備 Google 登入…','Preparing Google sign-in…'],
  googleUnavailable: ['Google 登入暫時不可用。可重開錢包選單再試。','Google sign-in is unavailable. Reopen the wallet menu to try again.'],
  googleFailed: ['未能連接 UTXOS。請允許彈出視窗，並用 Preprod 帳戶重試。','Could not connect to UTXOS. Allow pop-ups and retry with a Preprod account.'],
  member: ['會員狀態', 'Member status'],
  creator: ['創作者狀態', 'Creator status'],
  retry: ['重新查詢', 'Refresh directory'],
  noWallet: ['連接錢包後查詢。', 'Connect a wallet to check.'],
  checking: ['查詢中…', 'Checking…'],
  connecting: ['等候錢包授權…', 'Waiting for wallet approval…'],
  changed: ['錢包帳戶或網路已變更，請重新連接。', 'Account or network changed. Reconnect your wallet.'],
  connected: ['錢包已連接，查詢範圍為 Cardano Preprod。', 'Wallet connected. Queries are scoped to Cardano Preprod.'],
  missing: ['找不到錢包擴充元件。', 'No wallet extension found.'],
  denied: ['錢包連線已取消。', 'Wallet connection canceled.'],
  wrong: ['請在錢包選擇 Cardano Preprod 測試帳戶。', 'Select a Cardano Preprod test account in the wallet.'],
  error: ['無法連接錢包，請重試。', 'Wallet connection failed. Try again.'],
  unknown: ['目前無法驗證。', 'Currently unverified.'],
  occupied: ['此示範方案的雙憑證地址有未花用輸出，權益資格需另行核對。', 'The demo plan’s dual-credential address has unspent outputs. Perk eligibility needs a separate check.'],
  empty: ['此示範方案目前沒有查到未花用部位。', 'No current unspent position found for this demo plan.'],
  unregistered: ['此帳戶尚未註冊質押憑證。', 'This account has no registered stake credential.'],
  registered: ['質押憑證已註冊，尚未委託。', 'Stake credential registered. Delegation pending.'],
  delegated: ['質押憑證已註冊並委託。', 'Stake credential registered and delegated.'],
  settingsOk: ['已核對方案規則。', 'Plan settings verified.'],
  settingsUnknown: ['方案規則尚未核對。', 'Plan settings unverified.'],
  plansClosed: ['公開示範方案已結束，目前無可訂閱方案。', 'The public demo plan has ended. No plans are open.'],
  plansSoon: ['公開示範方案尚未開放。', 'The public demo plan has yet to open.'],
  plansOpen: ['查看公開示範方案的開放狀態。', 'Check availability for the public demo plan.'],
  noPlans: ['目前沒有已核實的公開方案。', 'No verified public plans are listed.']
};

const id = name => document.getElementById(name);
const session = new WalletSession();
const merchantPage = document.body.dataset.page === 'merchant';
let language = navigator.language.startsWith('zh') ? 0 : 1;
let generation = 0;
let walletState = 'noWallet';
let memberState = 'noWallet';
let creatorState = 'noWallet';
let settingsState;
let directoryRefreshing = false;
let merchantOwner;
let merchantAddress;
let merchantName = '';
let returnedInput;
let returnedReady = false;
const returnedKey = 'dyad-v2-returned-plan';
const returnWalletKey = 'dyad-v2-returned-wallet';
const baseAddress = /^00[a-f0-9]{112}$/;
const profileKey = address => 'dyad-v2:merchant-profile:'+address.slice(58);
function persistProfile(currentAddress) {
  // A UI preference only: server-side publication always needs a fresh owner proof.
  if (!baseAddress.test(currentAddress) || !baseAddress.test(merchantAddress) || !merchantName ||
      currentAddress.slice(58)!==merchantAddress.slice(58)) return;
  try {
    localStorage.setItem(profileKey(currentAddress),JSON.stringify({address:merchantAddress,name:merchantName}));
    localStorage.setItem(nameKey(merchantOwner),merchantName);
  } catch {}
}
async function restoreProfile(address, token) {
  if (!baseAddress.test(address)) return;
  try {
    const raw=localStorage.getItem(profileKey(address));
    const stored=raw && raw.length<800 ? JSON.parse(raw) : null;
    let ownerAddress=stored?.address;
    let name=cleanMerchantName(stored?.name);
    if (!name || !baseAddress.test(ownerAddress??'') || ownerAddress.slice(58)!==address.slice(58)) {
      // Previous versions wrote this key only after successful registration.
      ownerAddress=address;
      name=cleanMerchantName(localStorage.getItem(nameKey(paymentKeyFromHex(address))));
    }
    if (!name) return;
    if (ownerAddress!==address) {
      const used=await session.current?.api.getUsedAddresses();
      if (!Array.isArray(used) || !used.some(item=>typeof item==='string' && item.toLowerCase()===ownerAddress)) return;
    }
    if (token!==generation || !session.current) return;
    merchantAddress=ownerAddress;
    merchantOwner=paymentKeyFromHex(ownerAddress);
    merchantName=name;
    id('merchant-name').value=name;
    registration='registerOk';
    persistProfile(address);
    renderSaved();
    render();
  } catch {}
}
const nameKey = (credential) => 'dyad-v2:merchant-name:'+credential;
function cleanMerchantName(input) {
  if (typeof input !== 'string' || input.length>128 || !/^[\p{L}\p{M}\p{N} .,&'’()·・-]+$/u.test(input)) return '';
  const name = input.normalize('NFC').trim().replace(/ +/g,' ');
  return [...name].length <= 40 && /[\p{L}\p{N}]/u.test(name) ? name : '';
}
function cleanPlanName(input){
  if(typeof input!=='string'||input.length>150||/[\p{Cc}\p{Cf}<>]/u.test(input))return '';
  const name=input.normalize('NFC').trim().replace(/ +/g,' ');
  return name&&[...name].length<=60?name:'';
}
function storedPlanName(tx){
 try{return cleanPlanName(JSON.parse(localStorage.getItem('dyad-demo:project-name:'+tx)??'null'))}catch{return ''}
}
let sharedListings = [];
let sharedAvailable = false;
let sharedWritable = false;
let visibilityBusy = false;
let visibilityStatus;
let registration = 'noWallet';
let review;
let reviewState;
let registrationRequest = 0;
let reviewRequest = 0;
try {
  const saved = localStorage.getItem('dyad-language');
  if (saved === 'zh' || saved === 'en') language = Number(saved === 'en');
} catch {}

if (merchantPage) {
  try {
    const raw = sessionStorage.getItem(returnedKey);
    if (raw?.length <= 5000) {
      const value = JSON.parse(raw);
      if (value?.network==='preprod' && value.plan && /^[a-f0-9]{56}$/.test(value.planPolicyId)) returnedInput = value;
    }
  } catch {}
}
const t = key => copy[key][language];
function render() {
  document.documentElement.lang = language ? 'en' : 'zh-Hant';
  document.title = t(merchantPage ? 'creatorEntry' : 'title')+' · Dyad';
  document.querySelectorAll('[data-text]').forEach(element => {
    element.textContent = t(element.dataset.text);
  });
  id('language').textContent = language ? '中文' : 'EN';
  id('language').setAttribute('aria-label', language ? '繁體中文' : 'English');
  walletUi.render({walletState,memberState,creatorState,settingsState,merchantPage});
  const retry = id('retry');
  retry.setAttribute('aria-disabled', String(directoryRefreshing));
  retry.setAttribute('aria-busy', String(directoryRefreshing));
  if (merchantPage) {
    retry.hidden = !directoryRefreshing && sharedAvailable;
    renderSetup();
  } else {
    const label = t(directoryRefreshing ? 'checking' : 'retry');
    id('retry-label').textContent = label;
    retry.title = label;
    id('directory-status').textContent = directoryRefreshing ? t('checking') : '';
  }
  renderPublicControls();
}
async function read(path, body) {
  const options = {cache:'no-store', credentials:'same-origin', redirect:'error', signal:AbortSignal.timeout(20000)};
  if (body) Object.assign(options, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(body)
  });
  const response = await fetch(path, options);
  if (!response.ok) throw new Error('Preprod read unavailable');
  return response.json();
}
function clearWallet(state) {
  ++generation;
  session.disconnect();
  clearHostedConnection();
  merchantOwner = merchantAddress = null;
  merchantName = '';
  returnedReady = false;
  if (merchantPage) id('merchant-name').value = '';
  visibilityBusy = false;
  visibilityStatus = null;
  registration = 'noWallet';
  review = null;
  reviewState = null;
  registrationRequest++;
  reviewRequest++;
  if (merchantPage) renderSaved();
  walletState = state;
  memberState = creatorState = 'noWallet';
  settingsState = null;
  render();
}
async function stillConnected(token) {
  if (token !== generation || !session.current) return false;
  try {
    await session.snapshot({identityOnly:true});
    return token === generation;
  } catch {
    if (token === generation) clearWallet('changed');
    return false;
  }
}
async function connect(providerId, expectedAddress) {
  clearWallet('connecting');
  const token = generation;
  const isHosted=providerId===walletProviderID;
  const available=isHosted ? {[walletProviderID]:getHostedWalletProvider()} : window.cardano;
  const result = await session.connect(available,providerId);
  if (token !== generation) return;
  if (!session.current) {
    clearWallet({denied:'denied','wrong-network':'wrong'}[result.state] ?? (isHosted ? 'googleFailed' : result.state==='missing' ? 'missing' : 'error'));
    return;
  }
  if(expectedAddress && session.current.address!==expectedAddress) {
    const actual=session.current.address;
    let sameAccount=false;
    try {
      const used=baseAddress.test(actual) && actual.slice(58)===expectedAddress.slice(58) && await session.current.api.getUsedAddresses();
      sameAccount=Array.isArray(used) && used.some(item=>typeof item==='string' && item.toLowerCase()===expectedAddress);
    } catch {}
    if (token!==generation) return;
    if (!sameAccount) { clearWallet('changed'); return; }
  }
  walletState = 'connected';
  memberState = creatorState = 'checking';
  render();
  walletUi.connected();
  let wallet;
  try { wallet = await session.snapshot({identityOnly:true}); }
  catch { if (token === generation) clearWallet('changed'); return; }
  if (token !== generation) return;
  let settings;
  try {
    const raw = localStorage.getItem('dyad-demo:settings:'+wallet.changeAddress);
    if (raw?.length < 2500) settings = JSON.parse(raw);
  } catch {}
  if (merchantPage) {
    await restoreProfile(wallet.changeAddress,token);
    if (token!==generation) return;
    if (returnedInput) void inspectPlan(returnedInput,true);
    else if (merchantOwner) {
      try {
        const raw=localStorage.getItem('dyad-last-plan');
        const latest=raw && raw.length<=5000 ? JSON.parse(raw) : null;
        if (latest?.network==='preprod' && latest.plan &&
            latest.plan.terms?.creator===merchantOwner && /^[a-f0-9]{56}$/.test(latest.planPolicyId)) {
          returnedInput=latest;
          void inspectPlan(latest,true);
        }
      } catch {}
    }
  } else void checkMember(wallet, token);
  void checkCreator(wallet, settings, token);
}
async function checkMember(wallet, token) {
  let state = 'unknown';
  try {
    const data = await read('/api/v2/member-position', {wallet});
    if (data.network !== 'preprod' || typeof data.occupied !== 'boolean') throw Error();
    state = data.occupied ? 'occupied' : 'empty';
  } catch {}
  if (await stillConnected(token)) {
    memberState = state;
    render();
  }
}
async function checkCreator(wallet, settings, token) {
  let state = 'unknown';
  let foundSettings;
  try {
    const data = await read('/api/demo-creator', {action:'progress', wallet, settings});
    if (data.network !== 'preprod' || typeof data.registered !== 'boolean' || typeof data.delegated !== 'boolean') throw Error();
    state = data.registered ? data.delegated ? 'delegated' : 'registered' : 'unregistered';
    foundSettings = data.settingsConfirmed === true ? 'settingsOk' : 'settingsUnknown';
  } catch {}
  if (await stillConnected(token)) {
    creatorState = state;
    settingsState = foundSettings;
    render();
  }
}

const walletUi = walletControls({
  session,connect,t,
  hosted:{id:walletProviderID,prepare:prepareHostedWallet},
  disconnect:()=>clearWallet('noWallet'),
  recheck:active=>session.current===active && stillConnected(generation)
});
async function refreshDirectory() {
  if (directoryRefreshing) return;
  directoryRefreshing = true;
  render();
  try {
    await loadSharedDirectory();
  } finally {
    directoryRefreshing = false;
    render();
  }
}
id('retry').onclick = () => void refreshDirectory();
id('language').onclick = () => {
  language = 1 - language;
  try { localStorage.setItem('dyad-language', language ? 'en' : 'zh'); } catch {}
  render();
};
const checkAccount = () => { if (!document.hidden && session.current) void stillConnected(generation); };
window.addEventListener('focus', checkAccount);
document.addEventListener('visibilitychange', checkAccount);
setInterval(checkAccount, 6000);
function renderSetup() {
  id('register-merchant').disabled = !session.current || registration === 'checking';
  id('register-merchant').textContent = t(merchantOwner ? 'saveMerchantName' : 'registerAction');
  id('merchant-name').disabled = !session.current || registration === 'checking';
  id('registration-result').textContent = merchantOwner
    ? registration==='merchantNameInvalid' ? t(registration) : t('registerOk')+' · '+merchantName
    : registration === 'noWallet' && session.current ? '' : t(registration);
  id('registration-help').hidden = Boolean(merchantOwner);
  id('stake-setup').hidden = Boolean(merchantOwner) || (registration !== 'registerStakeFirst' && creatorState !== 'unregistered');
  id('manage-merchant').hidden = !merchantOwner;
  id('inspect').disabled = reviewState === 'checking';
  id('review-result').textContent = reviewState && !['returnedPlan','savedPlan'].includes(reviewState) ? t(reviewState) : returnedInput && !session.current ? t('returnedConnect') : '';
  id('imported-plan').hidden = !review;
  if (!review) {
    id('copy-invite').hidden = true;
    id('no-saved-plan').hidden = savedPlans().length>0;
    return;
  }
  id('no-saved-plan').hidden = true;
  const publicStatus = sharedListings.some(plan=>plan.policy===review.policy) ? 'listed' : !sharedAvailable ? 'listingUnknown' : 'private';
  const minimum = new Intl.NumberFormat(document.documentElement.lang,{maximumFractionDigits:6}).format(Number(review.minimum)/1e6);
  const nameField=id('plan-name-field'), input=id('plan-name');
  nameField.hidden=merchantOwner!==review.merchantId;
  if(input.dataset.policy!==review.policy){
    input.dataset.policy=review.policy;
    input.value=review.planName||storedPlanName(review.publicationTxHash)||cleanPlanName(sharedListings.find(p=>p.policy===review.policy)?.planName)||'';
  }
  id('plan-state').textContent = t(review.status);
  id('plan-visibility').textContent = t(publicStatus);
  id('plan-minimum').textContent = minimum+' tADA';
  id('plan-block').textContent = t('publicationBlock')+' #'+review.publicationBlock;
  id('view-publication').href = 'https://preprod.cardanoscan.io/transaction/'+review.publicationTxHash;
  id('copy-invite').hidden = merchantOwner !== review.merchantId;
  id('save-plan').hidden = !merchantOwner || merchantOwner !== review.merchantId || savedPlans().some(plan=>plan.policy===review.policy);
}
async function registerMerchant() {
  const name = cleanMerchantName(id('merchant-name').value);
  if (!name) { registration = 'merchantNameInvalid'; render(); id('merchant-name').focus(); return; }
  if (merchantOwner && session.current) {
    merchantName=name;
    registration='registerOk';
    persistProfile(session.current.address);
    render();
    return;
  }
  const token = generation;
  const request = ++registrationRequest;
  registration = 'checking';
  render();
  try {
    const wallet = await session.snapshot({identityOnly:true});
    const active = session.current;
    let address = wallet.changeAddress;
    const wanted = review?.merchantId;
    if (wanted && wanted !== address.slice(2,58)) {
      const used = await active.api.getUsedAddresses();
      address = used.find(candidate => /^00[a-f0-9]{112}$/.test(candidate) && candidate.slice(2,58) === wanted);
      if (!address) {
        if (token === generation && request === registrationRequest) {
          registration = 'ownerMismatch';
          render();
        }
        return;
      }
    }
    if (!await stillConnected(token) || request !== registrationRequest) return;
    const issuedAt = Date.now();
    const nonce = [...crypto.getRandomValues(new Uint8Array(32))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    const message = ['Dyad Preprod merchant setup (local, no transaction)',location.origin,address,issuedAt,nonce].join('\n');
    const bytes = [...new TextEncoder().encode(message)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
    const signature = await active.api.signData(address,bytes);
    if (!await stillConnected(token) || request !== registrationRequest) return;
    const response = await fetch('/api/v2/merchant/register',{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address,nonce,issuedAt,signature}),
      cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(12000)
    });
    const result = await response.json();
    if (!await stillConnected(token) || request !== registrationRequest) return;
    if (response.ok && result.network === 'preprod' && result.merchantId === address.slice(2,58)) {
      merchantOwner = result.merchantId;
      merchantAddress = address;
      merchantName = name;
      persistProfile(wallet.changeAddress);
      registration = 'registerOk';
      renderSaved();
      if (returnedReady) saveReviewed(true);
    } else {
      registration = result.code === 'stake-registration' ? 'registerStakeFirst' : 'registerFailed';
    }
  } catch {
    if (token === generation && request === registrationRequest) registration = 'registerFailed';
  }
  render();
}
function safeInvite(input) {
  const url = new URL(input);
  const match = /^#plan=([A-Za-z0-9_-]{1,5000})$/.exec(url.hash);
  if (url.protocol !== 'https:' || url.username || url.password ||
      !['/demo','/demo.html','/demo-google'].includes(url.pathname) || !match) throw Error();
  const document = JSON.parse(atob(match[1].replaceAll('-','+').replaceAll('_','/')));
  if (document.network !== 'preprod' || !document.plan) throw Error();
  return document;
}
async function inspectPlan(input, isReturned=false) {
  returnedReady = false;
  id('invite-copy-result').textContent = '';
  const request = ++reviewRequest;
  review = null;
  reviewState = 'checking';
  render();
  try {
    const result = await read('/api/v2/merchant/plan',input);
    if (request !== reviewRequest) return;
    if (result.network !== 'preprod' || !/^[a-f0-9]{56}$/.test(result.merchantId) ||
        !/^[a-f0-9]{56}$/.test(result.policy) || !/^[a-f0-9]{64}$/.test(result.publicationTxHash) ||
        !['active','upcoming','paused','closed','ended'].includes(result.status)) throw Error();
    const document = {network:'preprod',plan:input.plan,planPolicyId:result.policy};
    const encoded = btoa(JSON.stringify(document)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
    if (encoded.length > 5000) throw Error();
    review = {...result,planName:storedPlanName(result.publicationTxHash)||cleanPlanName(savedPlans().find(p=>p.policy===result.policy)?.name)||cleanPlanName(sharedListings.find(p=>p.policy===result.policy)?.planName), path:'/demo#plan='+encoded};
    reviewState = merchantOwner && merchantOwner !== result.merchantId ? 'ownerMismatch' : null;
    returnedReady = isReturned && returnedInput===input && result.policy===input.planPolicyId;
    if (returnedReady) saveReviewed(true);
  } catch {
    if (request === reviewRequest) reviewState = 'planUnknown';
  }
  render();
}
const bookKey = () => 'dyad-v2:merchant-plans:'+merchantOwner;
function savedPlans() {
  if (!merchantOwner) return [];
  try {
    const saved = JSON.parse(localStorage.getItem(bookKey()) ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item.path === 'string' && /^[a-f0-9]{56}$/.test(item.policy)).slice(0,12) : [];
  } catch { return []; }
}
function renderSaved() {
  const saved = savedPlans();
  id('device-plan-control').hidden = !saved.length;
  id('no-saved-plan').hidden = Boolean(saved.length || review);
  const previous=id('device-plans').value;
  id('device-plans').replaceChildren(...saved.map(item=>{let localName='';try{localName=storedPlanName(safeInvite(location.origin+item.path).plan.publicationTxHash)}catch{}return new Option(cleanPlanName(item.name)||localName||cleanPlanName(sharedListings.find(p=>p.policy===item.policy)?.planName)||item.policy.slice(0,12)+'…',item.path)}));
  if(saved.some(p=>p.path===previous))id('device-plans').value=previous;
}
function loadInvitation(value) {
  try { void inspectPlan(safeInvite(value)); }
  catch { ++reviewRequest; review = null; reviewState = 'invalidInvite'; render(); }
}
if (merchantPage) {
  id('manage-merchant').addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const active = session.current;
    if (!active || !merchantOwner) return;
    try {
      sessionStorage.setItem('dyad-v2-creator-wallet', JSON.stringify({
        provider:active.id, address:active.address, expires:Date.now()+120_000
      }));
    } catch {}
  });
  id('merchant-profile').onsubmit = event=>{ event.preventDefault(); void registerMerchant(); };
  id('copy-invite').onclick = async () => {
    if (!review || merchantOwner!==review.merchantId) return;
    const feedback=id('invite-copy-result');
    try {
      await navigator.clipboard.writeText(location.origin+review.path);
      feedback.textContent=t('inviteCopied');
    } catch { feedback.textContent=t('inviteCopyFailed'); }
  };
  id('invite-check').onsubmit = event => {
    event.preventDefault();
    loadInvitation(id('invite').value.trim());
  };
  id('last-plan').onclick = () => {
    let input;
    try {
      const address = session.current?.address;
      const plan = address && JSON.parse(localStorage.getItem('dyad-demo:plan:'+address) ?? 'null');
      input = plan ? {network:'preprod',plan} : JSON.parse(localStorage.getItem('dyad-last-plan') ?? 'null');
    } catch {}
    if (input?.network === 'preprod' && input.plan) return void inspectPlan(input);
    ++reviewRequest;
    review = null;
    reviewState = 'lastMissing';
    render();
  };
  id('recheck').onclick = () => loadInvitation(location.origin+id('device-plans').value);
  id('save-plan').onclick = () => { saveReviewed(false); render(); };
  id('plan-name').addEventListener('change',()=>{
    if(!review||merchantOwner!==review.merchantId)return;
    const name=cleanPlanName(id('plan-name').value);
    if(!name){visibilityStatus='planNameInvalid';renderPublicControls();return;}
    review.planName=name;
    try{localStorage.setItem('dyad-demo:project-name:'+review.publicationTxHash,JSON.stringify(name));}catch{}
    saveReviewed(false);render();
  });
  id('plan-name').addEventListener('input',()=>{visibilityStatus=undefined;renderPublicControls();});
}
function saveReviewed(fromCreation) {
  if (!review || merchantOwner !== review.merchantId) return;
  try {
    localStorage.setItem(bookKey(),JSON.stringify([
      {policy:review.policy,path:review.path,name:cleanPlanName(review.planName)||storedPlanName(review.publicationTxHash)},...savedPlans().filter(p=>p.policy!==review.policy)
    ].slice(0,12)));
    if (fromCreation) {
      returnedInput = null;
      returnedReady = false;
      try { sessionStorage.removeItem(returnedKey); } catch {}
    }
    reviewState = fromCreation ? 'returnedPlan' : 'savedPlan';
    renderSaved();
    if (fromCreation) requestAnimationFrame(()=>{
      if (reviewState==='returnedPlan'&&!matchMedia('(min-width:1000px) and (min-height:650px)').matches) id('imported-plan').scrollIntoView({block:'nearest',behavior:'instant'});
    });
  } catch { reviewState = 'saveFailed'; }
}

async function loadSharedDirectory() {
  try {
    const data = await read('/api/v2/directory');
    if (data.network !== 'preprod' || !Array.isArray(data.listings)) throw Error();
    sharedListings = data.listings.filter(row => /^[a-f0-9]{56}$/.test(row.policy) &&
      /^[a-f0-9]{64}$/.test(row.publicationTxHash) && /^[1-9][0-9]{0,12}$/.test(row.minimum));
    sharedAvailable = true;
    sharedWritable = data.writable===true;
  } catch {
    sharedAvailable = false;
    sharedWritable = false;
    sharedListings = [];
  }
  render();
}
function renderPublicControls() {
  if(merchantPage) id('portal-directory-status').hidden = sharedAvailable || directoryRefreshing;
  const count = sharedListings.length;
  const marker = language+':'+JSON.stringify(sharedListings);
  id('shared-help').textContent = directoryRefreshing || (sharedAvailable&&count) ? '' : t(sharedAvailable ? 'noneListed' : 'sharedUnavailable');
  if (!merchantPage && marker !== id('shared-list').dataset.marker) {
    id('shared-list').dataset.marker = marker;
    const fmt = new Intl.NumberFormat(document.documentElement.lang,{maximumFractionDigits:6});
    const groups=new Map();
    for (const plan of sharedListings) {
      const key=/^[a-f0-9]{32}$/.test(plan.merchantId ?? '') ? plan.merchantId : plan.policy;
      if (!groups.has(key)) groups.set(key,{name:cleanMerchantName(plan.merchantName)||t('unnamedMerchant'),plans:[]});
      groups.get(key).plans.push(plan);
    }
    id('shared-list').replaceChildren(...[...groups.values()].map(group=>{
      const card = document.createElement('details');
      const title = document.createElement('summary');
      card.className='merchant-listing';
      card.open=true;
      const merchantName=document.createElement('strong');
      merchantName.textContent=group.name;
      const countLabel=document.createElement('span');
      countLabel.className='merchant-listing-count';
      countLabel.textContent=group.plans.length+' '+t('listingCount');
      title.append(merchantName,countLabel);
      card.append(title);
      const grid=document.createElement('div');
      grid.className='directory-plan-grid';
      for (const plan of group.plans) {
        const tile=document.createElement('article');
        tile.className='directory-plan-tile';
        const name=document.createElement('h3');
        name.textContent=cleanPlanName(plan.planName)||t('publicPlan')+' '+plan.policy.slice(0,8);
        const amount=document.createElement('p');
        amount.className='directory-plan-amount';
        amount.textContent=fmt.format(Number(plan.minimum)/1e6)+' tADA';
        const minimum=document.createElement('span');
        minimum.className='directory-plan-meta';
        minimum.textContent=t('minimumLabel');
        const meta=document.createElement('p');
        meta.className='directory-plan-meta';
        meta.textContent=t('published')+' · #'+plan.publicationBlock;
        const link=document.createElement('a');
        link.href='https://preprod.cardanoscan.io/transaction/'+plan.publicationTxHash;
        link.rel='noreferrer';
        link.target='_blank';
        link.textContent=t('publication')+' ↗';
        link.className='directory-explorer';
        const actions=document.createElement('div');
        actions.className='directory-card-actions';
        const subscribe=document.createElement('button');
        subscribe.type='button';
        subscribe.className='action subscribe-plan';
        subscribe.textContent=t('join')+' →';
        const feedback=document.createElement('p');
        feedback.className='directory-offer-status';
        feedback.setAttribute('role','status');
        subscribe.onclick=async()=>{
          if(subscribe.disabled)return;
          subscribe.disabled=true;
          subscribe.setAttribute('aria-busy','true');
          feedback.textContent=t('offerChecking');
          try{
            const res=await fetch('/api/v2/directory/offer?policy='+plan.policy,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(45000)});
            if(!res.ok)throw Error();
            const result=await res.json();
            if(result.network!=='preprod'||result.policy!==plan.policy)throw Error();
            if(result.joinable!==true){
              feedback.textContent=t('offerClosed');
              return;
            }
            if(!/^\/demo#plan=[A-Za-z0-9_-]{1,5000}$/.test(result.subscriptionPath??''))throw Error();
            location.assign(result.subscriptionPath);
          }catch{feedback.textContent=t('offerUnavailable');}
          finally{subscribe.disabled=false;subscribe.removeAttribute('aria-busy');}
        };
        actions.append(link,subscribe);
        tile.append(name,amount,minimum,meta,actions,feedback);
        grid.append(tile);
      }
      card.append(grid);
      return card;
    }));
  }
  if (!merchantPage) return;
  const owned = Boolean(review && merchantOwner === review.merchantId && merchantAddress && merchantName);
  const eligible = owned && sharedAvailable;
  const listing=eligible&&sharedListings.find(plan=>plan.policy===review.policy);
  const listed=Boolean(listing);
  const proposedName=cleanPlanName(id('plan-name').value);
  const needsUpdate=listed&&Boolean(proposedName)&&proposedName!==cleanPlanName(listing.planName);
  id('publish-plan').hidden = !owned || (listed&&!needsUpdate);
  id('publish-plan').textContent=t(listed?'updatePlanName':'publishPlan');
  id('unlist-plan').hidden = !eligible || !listed;
  id('show-public-directory').hidden = !listed;
  id('publish-plan').disabled = visibilityBusy || !sharedWritable;
  id('unlist-plan').disabled = visibilityBusy || !sharedWritable;
  id('visibility-result').textContent = visibilityStatus ? t(visibilityStatus) : owned ? !sharedAvailable ? t('visibilityOffline') : !sharedWritable ? t('visibilityReadOnly') : '' : '';
}
async function setDirectoryVisibility(action) {
  if (!sharedWritable || visibilityBusy || !review || !merchantAddress || merchantOwner!==review.merchantId) return;
  const token = generation, address = merchantAddress;
  const plan = review;
  const planName=cleanPlanName(id('plan-name').value);
  if(action==='publish'&&id('plan-name').value.trim()&&!planName){visibilityStatus='planNameInvalid';renderPublicControls();return;}
  const active = session.current;
  if (!active) return;
  visibilityBusy = true;
  visibilityStatus = 'connecting';
  render();
  try {
    const challenge = await read('/api/v2/directory/challenge',{action,address,policy:plan.policy,...(action==='publish' ? {merchantName,...(planName?{planName}:{})} : {})});
    if (!await stillConnected(token) || review!==plan || merchantAddress!==address) return;
    const signature = await active.api.signData(address,challenge.message);
    if (!await stillConnected(token) || review!==plan || merchantAddress!==address) return;
    const invite = action==='publish' ? safeInvite(location.origin+plan.path) : undefined;
    const result = await read('/api/v2/directory/update',{challenge:challenge.challenge,signature,invite});
    if (token!==generation) return;
    if (result.network!=='preprod' || result.policy!==plan.policy || result.published!==(action==='publish')) throw Error();
    if(action==='publish'&&planName){plan.planName=planName;try{localStorage.setItem('dyad-demo:project-name:'+plan.publicationTxHash,JSON.stringify(planName));}catch{}saveReviewed(false);}
    visibilityStatus = result.published ? 'visibilityPublic' : 'visibilityPrivate';
    await loadSharedDirectory();
  } catch {
    if (token === generation) visibilityStatus = 'visibilityUnknown';
  } finally {
    if (token === generation) { visibilityBusy = false; render(); }
  }
}
if (merchantPage) {
  id('publish-plan').onclick = () => void setDirectoryVisibility('publish');
  id('unlist-plan').onclick = () => void setDirectoryVisibility('unlist');
}
void refreshDirectory();
if (merchantPage) void resumeReturnedWallet();
async function resumeReturnedWallet() {
  try {
    const raw=sessionStorage.getItem(returnWalletKey);
    sessionStorage.removeItem(returnWalletKey);
    if (!raw || raw.length>500) return;
    const hint=JSON.parse(raw),now=Date.now();
    if (!/^[\w.-]{1,80}$/.test(hint?.provider??'') || !baseAddress.test(hint?.address??'') ||
        !Number.isSafeInteger(hint.expires) || hint.expires<=now || hint.expires>now+120_000) return;
    const extensions=window.cardano;
    const provider=extensions?.[hint.provider];
    if (!Object.hasOwn(extensions??{},hint.provider) || !provider?.isEnabled) return;
    const token=generation;
    if (await provider.isEnabled() && generation===token && !session.current) await connect(hint.provider,hint.address);
  } catch {}
}
