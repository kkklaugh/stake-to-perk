import {discoverWallets, WalletSession} from '/wallet.mjs';

const copy = {
  title: ['V2 商家目錄', 'V2 creator directory'],
  directory: ['商家與創作者', 'Merchants and creators'],
  overview: ['查看商家總覽', 'View merchant overview'],
  creatorEntry: ['創作者設定', 'Creator settings'],
  wallet: ['錢包', 'Wallet'],
  walletChoice: ['選擇 CIP-30 錢包', 'Select a CIP-30 wallet'],
  connect: ['連接錢包', 'Connect wallet'],
  disconnect: ['中斷連線', 'Disconnect'],
  google: ['Google 錢包入口', 'Google wallet entry'],
  member: ['會員狀態', 'Member status'],
  creator: ['創作者狀態', 'Creator status'],
  retry: ['重新查詢', 'Retry'],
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
let language = navigator.language.startsWith('zh') ? 0 : 1;
let generation = 0;
let walletState = 'noWallet';
let memberState = 'noWallet';
let creatorState = 'noWallet';
let settingsState;
let directoryState = 'checking';
let listing;
try {
  const saved = localStorage.getItem('dyad-language');
  if (saved === 'zh' || saved === 'en') language = Number(saved === 'en');
} catch {}

const t = key => copy[key][language];
function render() {
  document.documentElement.lang = language ? 'en' : 'zh-Hant';
  document.querySelectorAll('[data-text]').forEach(element => {
    element.textContent = t(element.dataset.text);
  });
  id('language').textContent = language ? '中文' : 'EN';
  id('language').setAttribute('aria-label', language ? '繁體中文' : 'English');
  id('wallet-status').hidden = walletState === 'noWallet';
  id('wallet-status').textContent = t(walletState);
  id('member-status').textContent = t(memberState);
  id('creator-status').textContent = t(creatorState);
  id('settings-status').textContent = settingsState ? t(settingsState) : '';
  id('disconnect').hidden = walletState !== 'connecting' && !session.current;
  id('connect').disabled = walletState === 'connecting';
  id('directory-status').textContent = listing ? '' : t(directoryState);
  id('store').hidden = !listing;
  id('retry').hidden = directoryState !== 'unknown';
  if (listing) id('plan-status').textContent = t({
    ended:'plansClosed', upcoming:'plansSoon', active:'plansOpen'
  }[listing.status]);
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
async function loadDirectory() {
  directoryState = 'checking';
  listing = null;
  render();
  try {
    const result = await read('/v1/plans');
    if (result.network !== 'preprod' || !Array.isArray(result.plans) || result.plans.length > 1) throw Error();
    if (result.plans.length) {
      const [plan] = result.plans;
      if (plan.network !== 'preprod' || !['active','upcoming','ended'].includes(plan.status)) throw Error();
      listing = plan;
    }
    directoryState = 'noPlans';
  } catch {
    directoryState = 'unknown';
  }
  render();
}
function clearWallet(state) {
  ++generation;
  session.disconnect();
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
async function connect() {
  clearWallet('connecting');
  const token = generation;
  const result = await session.connect(window.cardano, id('provider').value);
  if (token !== generation) return;
  if (!session.current) {
    clearWallet({denied:'denied','wrong-network':'wrong',missing:'missing'}[result.state] ?? 'error');
    return;
  }
  walletState = 'connected';
  memberState = creatorState = 'checking';
  render();
  let wallet;
  try { wallet = await session.snapshot({identityOnly:true}); }
  catch { if (token === generation) clearWallet('changed'); return; }
  if (token !== generation) return;
  let settings;
  try {
    const raw = localStorage.getItem('dyad-demo:settings:'+wallet.changeAddress);
    if (raw?.length < 2500) settings = JSON.parse(raw);
  } catch {}
  void checkMember(wallet, token);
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

function refreshProviders() {
  const previous = id('provider').value;
  const providers = discoverWallets(window.cardano);
  id('provider').replaceChildren(...providers.map(p => new Option(p.name, p.id, false, p.id === previous)));
  if (!providers.length) id('provider').append(new Option(t('missing'), ''));
}
id('wallet-toggle').onclick = () => {
  const panel = id('wallet-controls');
  panel.hidden = !panel.hidden;
  id('wallet-toggle').setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden) refreshProviders();
};
id('provider').onfocus = refreshProviders;
id('provider').onchange = () => clearWallet('noWallet');
id('connect').onclick = connect;
id('disconnect').onclick = () => clearWallet('noWallet');
id('retry').onclick = loadDirectory;
id('language').onclick = () => {
  language = 1 - language;
  try { localStorage.setItem('dyad-language', language ? 'en' : 'zh'); } catch {}
  if (!id('wallet-controls').hidden) refreshProviders();
  render();
};
const checkAccount = () => { if (!document.hidden && session.current) void stillConnected(generation); };
window.addEventListener('focus', checkAccount);
document.addEventListener('visibilitychange', checkAccount);
setInterval(checkAccount, 6000);
render();
void loadDirectory();
