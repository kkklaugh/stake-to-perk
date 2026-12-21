import {walletControls} from '/wallet-controls.mjs';
import {walletProviderID,prepareHostedWallet,getHostedWalletProvider,clearHostedConnection} from '/google/google-wallet.mjs';
import {WalletSession} from '/wallet.mjs';
import {mergeWitness} from '/parity/merge-witness.mjs';
import {getTier,hash32,merchantId,tiers,version,walletIdentity} from '/evergreen-policy.mjs';

const copy = {
  title:['V2 Preprod 商家目錄','V2 Preprod marketplace'],
  directory:['商家與會員檔位','Merchants and tiers'],
  creatorEntry:['商家入口','Merchant portal'],
  backDirectory:['返回商家目錄','Back to marketplace'],
  merchantSettings:['商家錢包','Merchant wallet'],
  portalIntro:['商家只需選擇開放的檔位與各檔福利。','Choose which tiers to offer and describe their perks.'],
  managePlans:['三檔會員設定','Membership tiers'],
  planHelp:['固定測試門檻，無開始日、期數或到期日。公開後會顯示在 V2 目錄。','Fixed test amounts, with no start date, term count or expiry. Publishing adds the offer to the V2 directory.'],
  merchantName:['商家名稱','Merchant name'],
  stakeHelp:['上架前須在 Preprod 註冊並委託。若過去的委託使用其他付款憑證，可從目前錢包重新委託以核對歸屬。','Register and delegate on Preprod before listing. If your old delegation used another payment credential, delegate again from this account to verify ownership.'],
  stakeSetup:['註冊並委託','Register and delegate'],
  delegate:['委託或重新驗證','Delegate or verify again'],
  loadProfile:['載入商家設定','Load merchant settings'],
  publish:['簽名並公開上架','Sign and publish publicly'],
  unlist:['簽名並下架','Sign and unlist'],
  listed:['已上架。','Listing is public.'],
  unlisted:['已下架。既有會員仍可查詢或退出。','Unlisted. Existing members can still check their status or exit.'],
  noProfile:['此錢包尚無 V2 商家設定。','This wallet has no V2 merchant profile.'],
  perks:['福利簡介','Perks'],
  mainnetRule:['主網規格（尚未開放）','Mainnet specification (unavailable)'],
  join:['選擇訂閱','Choose tier'],
  recheck:['重新查詢','Check again'],
  verifyAccess:['簽署訊息驗證會員資格','Sign message to verify access'],
  positionHeading:['會員部位與退出','Membership and exit'],
  positionHelp:['本金仍由你的付款憑證控制。通過實際質押快照查核後才會生效，質押獎勵較晚入帳。','Your payment credential controls the principal. Access starts after the staking snapshot is verified. Staking rewards arrive later.'],
  recoverPosition:['使用加入交易找回退出入口','Recover an exit from a join transaction'],
  outpointLabel:['加入交易雜湊與輸出編號（hash#index）','Join transaction and output (hash#index)'],
  exit:['準備退出交易','Prepare exit'],
  checking:['正在查詢 Preprod…','Checking Preprod…'],
  pending:['等待 Cardano 質押快照或索引確認。','Waiting for the Cardano stake snapshot or index confirmation.'],
  eligible:['已核對有效會員檔位','Verified eligible tier'],
  inactive:['目前沒有符合門檻的有效部位。','No qualifying position is active.'],
  selectShop:['選擇商家與檔位後即可查詢。','Select a merchant tier to check your position.'],
  emptyDirectory:['目前沒有已公開的 V2 商家。','No V2 merchants are publicly listed yet.'],
  directoryError:['V2 目前無法核對公開目錄。稍後再試。','The V2 directory is unavailable. Check again later.'],
  reviewHeading:['核對這筆 Preprod 交易','Review Preprod transaction'],
  joinReview:['測試 ADA 會轉到雙憑證地址。你的付款憑證仍掌控本金，商家的憑證負責質押。','Test ADA moves to a dual-credential address. Your payment credential controls principal, and the merchant credential controls staking.'],
  exitReview:['從這筆雙憑證部位取回測試 ADA，扣除該筆交易費用。','Return test ADA from this dual-credential position, less the transaction fee.'],
  setupReview:['向 Preprod 註冊或委託這個商家的質押憑證。請先核對錢包顯示的憑證、質押池和費用。','Register or delegate this merchant stake credential on Preprod. Check the credential, pool and fee in your wallet.'],
  fee:['UTxO 交易費','Transaction fee'],
  principal:['會員部位','Membership principal'],
  sign:['開啟錢包簽名','Open wallet to sign'],
  cancel:['返回','Back'],
  receiptHeading:['測試網交易收據','Testnet receipt'],
  receiptLink:['查看鏈上交易','View transaction'],
  awaiting:['正在查詢是否已收錄。請保留收據，勿重送。','Checking confirmation. Keep the receipt and avoid submitting again.'],
  included:['Preprod 已收錄交易。','Transaction included on Preprod.'],
  expired:['交易已過期且查無收錄，可重新預覽。','The transaction expired without confirmation. You can start a new preview.'],
  legacy:['原有限期會員與退出入口（V1）','Original fixed-term memberships and exit (V1)'],
  connect:['連接錢包','Connect wallet'], reconnect:['重新連接','Reconnect'],
  noWallet:['請先連接 Preprod 錢包。','Connect a Preprod wallet first.'],
  connecting:['等待錢包授權','Waiting for wallet approval'], connected:['錢包已連接','Wallet connected'],
  denied:['已拒絕或取消錢包授權。','Wallet access was declined or cancelled.'],
  changed:['錢包帳戶已變更，請重新連接。','The wallet account changed. Reconnect to continue.'],
  wrong:['請切換到 Cardano Preprod。','Switch to Cardano Preprod.'],
  missing:['找不到可用的擴充錢包。','No supported wallet extension found.'],
  error:['錢包或 Preprod 暫時無法完成查詢。','The wallet or Preprod could not complete the request.'],
  googleFailed:['Google 錢包未能連線。','Google wallet could not connect.'],
  google:['使用 Google 錢包','Use Google wallet'], googleName:['Google 錢包','Google wallet'],
  googleComing:['正在查詢 Google 錢包。','Checking Google wallet.'],
  googleUnavailable:['這個網址尚無 Google 錢包設定。','Google wallet is not configured for this origin.'],
  installed:['已安裝','Installed'], switchWallet:['切換錢包','Switch wallet'], disconnect:['中斷連線','Disconnect'],
  closeWallet:['關閉錢包選單','Close wallet menu'], walletBalance:['一般錢包餘額','Wallet balance'], walletAddress:['錢包地址','Wallet address'],
  balanceUnavailable:['餘額暫無法查詢','Balance unavailable'], copyAddress:['複製','Copy'],
  copied:['已複製地址','Address copied'], copyFailed:['無法複製地址','Could not copy address'],
  walletNetworkHelp:['僅接受 Cardano Preprod 測試錢包。','Cardano Preprod test wallets only.'],
  member:['會員','Member'], creator:['商家','Merchant'], unknown:['未能核對','Unverified'],
  delegated:['已註冊並委託','Registered and delegated'],
  registered:['已註冊，尚未委託','Registered, not delegated'],
  unregistered:['尚未註冊質押憑證','Stake credential not registered'],
  retry:['重新整理目錄','Refresh directory'],
  'same-role':['不能訂閱自己的商家。請切換到另一個帳戶。','Switch to a separate account to subscribe.'],
  'stake-registration':['商家須先完成質押註冊與委託。','The merchant needs confirmed registration and delegation.'],
  'merchant-proof':['目前付款憑證沒有可核對的委託收據。請重新委託並等鏈上確認。','A delegation receipt for this payment credential is missing. Delegate again and wait for confirmation.'],
  'merchant-wallet':['這個質押憑證已屬於另一個已驗證的商家付款錢包。','This stake credential belongs to another verified merchant payment wallet.'],
  'no-funds':['需要已確認且只含 tADA 的付款輸出。請核對錢包或領取 Preprod 測試幣。','A confirmed plain tADA output is required. Check your wallet or fund it with Preprod test ADA.'],
  'unverified-wallet':['錢包與鏈上輸出還未同步。請等入帳後再試。','The wallet and chain are not in sync. Retry after the input confirms.'],
  'wallet-address':['請使用具有付款與質押憑證的 Preprod 帳戶。','Use a Preprod account with both payment and stake credentials.'],
  'bad-request':['請核對商家名稱、福利簡介或輸入資料後再試。','Check the merchant name, perks or other inputs.'],
  'perks-too-long':['福利文字太長，請縮短後再簽名。','Shorten the perk descriptions before signing.'],
  'not-listed':['這個商家或檔位已停止上架。','This merchant or tier is no longer listed.'],
  'exit-output':['這筆輸出不屬於此錢包的 V2 會員。請核對交易雜湊、輸出編號與帳戶。','This output is not a V2 position for this wallet. Check the hash, output index and account.'],
  'no-stake':['這筆會員輸出已不在未花用清單。','This membership output is no longer unspent.'],
  'preview-expired':['交易預覽已過期。請重新預覽。','The preview expired. Prepare a new one.'],
  'witness-incomplete':['錢包未簽署所需付款憑證。請確認錢包能簽署該會員輸出。','The required payment witness is missing. Check that the wallet can sign for this membership output.']
};

const API='/api/v2/evergreen';
const $=id=>document.getElementById(id);
const session = new WalletSession();
const merchantPage = document.body.dataset.page==='merchant';
let language = navigator.language.startsWith('zh') ? 0 : 1;
try { const stored=localStorage.getItem('dyad-language'); if(stored) language=stored==='en'?1:0; } catch {}
const t = key => copy[key]?.[language] ?? copy.error[language];
const link = new URL(location.href);
let shop = merchantId.test(link.searchParams.get('merchant')) ? link.searchParams.get('merchant') : null;
let walletState='noWallet', memberState='noWallet', creatorState='noWallet', directoryState='checking';
let listings=[], observed, merchantChain, profile, quote, receipt, receiptState, busy=false, generation=0;
let feedback='',receiptChecking=false;
const receiptKey = () => 'dyad-evergreen:receipt:'+walletIdentity(session.current?.address)?.payment;

function make(tag,text) {
  const element=document.createElement(tag);
  if(text!=null) element.textContent=text;
  return element;
}
function button(text,action) {
  const element=make('button',text);
  element.type='button';
  element.disabled=busy || Boolean(receipt && receiptState==='awaiting');
  element.onclick=action;
  return element;
}
function tAda(lovelace) {
  const n=BigInt(lovelace);
  return `${n/1000000n}${n%1000000n?'.'+(n%1000000n).toString().padStart(6,'0').replace(/0+$/,''):''} tADA`;
}
async function request(path,body) {
  const response=await fetch(path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(24000),
    ...(body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{})});
  const result=await response.json();
  if (!response.ok) throw Object.assign(Error('request'),{code:result.code});
  if (path.startsWith(API) && (result.network!=='preprod'||result.version!==version)) throw Error('version');
  return result;
}
const statusKey=error=>Object.hasOwn(copy,error?.code??'')?error.code:'error';

function refreshState(id,loading,disabled=false) {
  const el=$(id);
  if (!el) return;
  el.setAttribute('aria-busy',String(loading));
  el.setAttribute('aria-disabled',String(loading||disabled));
  el.disabled=disabled||loading;
}
function decorateActions() {
  for (const el of document.querySelectorAll('main button:not(.directory-refresh),#wallet-toggle,.wallet-actions button,#creator-entry,header nav .tools > a')) {
    el.classList.add('dyad-cta');
    if (el.querySelector('.dyad-cta-mark')) continue;
    const mark=make('span');
    mark.className='dyad-cta-mark';mark.setAttribute('aria-hidden','true');
    mark.append(make('i'),make('i'));el.append(mark);
  }
}
function render() {
  document.documentElement.lang = language ? 'en' : 'zh-Hant';
  document.title='Dyad';
  document.querySelectorAll('[data-text]').forEach(el=>{el.textContent=t(el.dataset.text);});
  $('language').textContent=language?'中文':'EN';
  $('language').setAttribute('aria-label',language?'繁體中文':'English');
  walletUi.render({walletState,memberState,creatorState,merchantPage:false});
  $('evergreen-feedback').textContent=feedback?t(feedback):'';

  $('tier-mainnet').textContent=t('mainnetRule')+' · '+tiers.map(x=>x.id+' '+new Intl.NumberFormat(language?'en':'zh-TW').format(x.mainnetAda)+' ADA').join(' · ');
  const inFlight=receipt && receiptState==='awaiting';
  const locked=busy || Boolean(inFlight);
  $('evergreen-review').hidden=!quote;
  $('confirm-transaction').disabled=locked;
  $('cancel-transaction').disabled=busy;
  if (quote) {
    $('review-description').textContent=t(quote.action==='join'?'joinReview':quote.action==='exit'?'exitReview':'setupReview');
    $('review-detail').textContent=[
      quote.principalLovelace && t('principal')+' '+tAda(quote.principalLovelace),
      t('fee')+' '+tAda(quote.feeLovelace),
      quote.hybridAddress || quote.pool
    ].filter(Boolean).join(' · ');
  }
  $('evergreen-receipt').hidden=!receipt;
  if (receipt) {
    $('receipt-link').href='https://preprod.cardanoscan.io/transaction/'+receipt.txHash;
    $('evergreen-notice').textContent=t(receiptState??'awaiting');
    refreshState('check-receipt',receiptChecking,busy&&!receiptChecking);
  }
  if (merchantPage) {
    $('merchant-stake').textContent=t(creatorState);
    refreshState('refresh-merchant',creatorState==='checking',!session.current||locked);
    $('register-stake').textContent=t(merchantChain?.registered?'delegate':'stakeSetup');
    $('register-stake').disabled=!session.current || locked;
    $('load-profile').disabled=!session.current || locked;
    $('publish-tiers').disabled=!merchantChain?.delegated || locked;
    $('unlist-tiers').disabled=!session.current || locked;
    for (const el of document.querySelectorAll('[data-tier-copy]')) el.textContent=t('perks');
  } else {
    $('directory-status').textContent=directoryState==='ready'?'':t(directoryState);
    $('shared-help').textContent=directoryState==='ready'&&!listings.length?t('emptyDirectory'):'';
    refreshState('retry',directoryState==='checking');
    renderCatalogue();
    renderPosition();
    refreshState('check-position',memberState==='checking',!shop||!session.current||busy);
    $('check-access').disabled=!shop || !session.current || busy || observed?.state!=='eligible';
  }
  decorateActions();
}

const openShops=new Set();
function renderCatalogue() {
  $('shared-list').replaceChildren(...listings.map(entry=>{
    const row=make('details');
    row.className='merchant-listing';
    row.dataset.shop=entry.id;
    row.open=entry.id===shop || openShops.has(entry.id);
    const summary=make('summary');
    const name=make('strong',entry.name);
    const count=make('span',entry.offers.length+(language?' tiers':' 個檔位'));
    count.className='merchant-listing-count';summary.append(name,count);row.append(summary);
    row.ontoggle=()=>{if(row.open)openShops.add(entry.id);else openShops.delete(entry.id)};
    const grid=make('div');grid.className='directory-plan-grid';
    for (const perk of entry.offers) {
      const tier=getTier(perk.id);
      if (!tier) continue;
      const card=make('div');
      card.className='directory-plan-tile';
      const amount=make('p',tAda(tier.lovelace));amount.className='directory-plan-amount';
      const perks=make('p',perk.perks);perks.className='directory-plan-meta';
      const actions=make('div');actions.className='directory-card-actions';
      actions.append(button(t('join'),()=>choose(entry.id,tier.id)));
      card.append(make('h3',tier.id),amount,perks,actions);
      grid.append(card);
    }
    row.append(grid);return row;
  }));
}
function renderPosition() {
  $('position-result').textContent=observed?.state
    ? [t(observed.state),observed.tier,observed.pendingTier && t('pending')+' '+observed.pendingTier].filter(Boolean).join(' · ')
    : t(!session.current?'noWallet':shop?memberState==='checking'?'checking':'unknown':'selectShop');
  $('positions').replaceChildren(...(observed?.positions??[]).map(p=>{
    const row=make('div');
    row.className='evergreen-offer';
    row.append(make('p',p.tier+' · '+tAda(p.lovelace)),make('code',p.txHash+'#'+p.outputIndex),
      make('p',p.confirmed?'':t('awaiting')),
      button(t('exit'),()=>prepare({action:'exit',txHash:p.txHash,outputIndex:p.outputIndex})));
    return row;
  }));
}
function applyProfile(value) {
  profile=value;
  $('merchant-name').value=profile?.name??'';
  for (const tier of tiers) {
    const offer=profile?.offers.find(x=>x.id===tier.id);
    $('enable-'+tier.id).checked=Boolean(offer);
    $('perks-'+tier.id).value=offer?.perks??'';
  }
}
function clearWallet(state) {
  generation++;
  session.disconnect();
  clearHostedConnection();
  walletState=state;
  memberState=creatorState='noWallet';
  merchantChain=observed=quote=receipt=receiptState=null;
  busy=false;
  feedback='';
  if (merchantPage) applyProfile(null);
  render();
}
async function recheck(active,generationAtStart=generation) {
  if (session.current!==active || generationAtStart!==generation) return false;
  try { await session.snapshot({identityOnly:true}); }
  catch { if(generationAtStart===generation) clearWallet('changed'); return false; }
  return generationAtStart===generation && session.current===active;
}
async function connect(providerId) {
  clearWallet('connecting');
  const token=generation;
  const hosted=providerId===walletProviderID;
  const result=await session.connect(hosted?{[walletProviderID]:getHostedWalletProvider()}:window.cardano,providerId);
  if (token!==generation) return;
  if (!session.current) {
    clearWallet({denied:'denied','wrong-network':'wrong',missing:'missing'}[result.state]??(hosted?'googleFailed':'error'));
    return;
  }
  if (!walletIdentity(session.current.address)) { clearWallet('wrong'); return; }
  walletState='connected';
  try {
    const previous=JSON.parse(localStorage.getItem(receiptKey()));
    if (hash32.test(previous?.txHash) && ['join','exit','stake'].includes(previous.action) &&
        (!previous.expiresAtSlot || Number.isSafeInteger(previous.expiresAtSlot))) {
      receipt=previous;
      receiptState='awaiting';
      if (!merchantPage && !shop && merchantId.test(previous.shop)) shop=previous.shop;
      if (!merchantPage && previous.action==='join' && Number.isSafeInteger(previous.outputIndex))
        $('outpoint').value=previous.txHash+'#'+previous.outputIndex;
    }
  } catch {}
  render();
  walletUi.connected();
  void readCreator();
  if (!merchantPage && shop) void readPosition();
  if (receipt) void checkReceipt();
}
const walletUi=walletControls({session,connect,t,hosted:{id:walletProviderID,prepare:prepareHostedWallet},
  disconnect:()=>clearWallet('noWallet'),recheck});

async function readCreator() {
  const active=session.current;
  if (!active) return;
  creatorState='checking';
  render();
  try {
    const wallet=await session.snapshot({identityOnly:true});
    const result=await request('/api/demo-creator',{action:'progress',wallet});
    if (await recheck(active)) {
      if (typeof result.registered!=='boolean'||typeof result.delegated!=='boolean'||result.network!=='preprod') throw Error();
      merchantChain=result;
      creatorState=result.delegated?'delegated':result.registered?'registered':'unregistered';
    }
  } catch { if(session.current===active) creatorState='unknown'; }
  render();
}
async function readDirectory() {
  directoryState='checking';
  render();
  try {
    const result=await request(API);
    if (!Array.isArray(result.listings)) throw Error();
    listings=result.listings;
    directoryState='ready';
  } catch { listings=[]; directoryState='directoryError'; }
  render();
}
async function readPosition() {
  const active=session.current,selected=shop;
  if (!active||!selected) return;
  memberState='checking';
  observed=null;
  render();
  try {
    const wallet=await session.snapshot({identityOnly:true});
    const res=await request(API+'/position',{shop:selected,wallet});
    if (selected===shop && await recheck(active)) {
      observed=res;
      memberState=res.state;
    }
  } catch(e) {
    if (session.current===active && selected===shop) memberState=e.code==='same-role'?'same-role':'unknown';
  }
  render();
}
function choose(merchant,tier) {
  shop=merchant;
  const next=new URL(location.href);
  next.searchParams.set('merchant',shop);
  next.searchParams.set('tier',tier);
  window.history.replaceState(null,'',next);
  render();
  if (!session.current) { $('wallet-toggle').click(); return; }
  void readPosition();
  void prepare({action:'join',shop,tier});
}
async function run(task) {
  const active=session.current;
  if (busy || !active) return;
  busy=true;
  feedback='';
  render();
  try {
    await task(active);
  } catch(error) {
    if (session.current===active) feedback=statusKey(error);
  } finally {
    if(session.current===active) { busy=false; render(); }
  }
}
async function prove(operation,params={}) {
  return run(async active=>{
    const {changeAddress:address}=await session.snapshot({identityOnly:true});
    const challenge=await request(API+'/challenge',{operation,address,...params});
    if (!await recheck(active)) return;
    const signature=await active.api.signData(address,challenge.message);
    if (!await recheck(active)) return;
    const result=await request(API+'/prove',{challenge:challenge.challenge,signature});
    if (!await recheck(active)) return;
    if (operation==='access') {
      if (observed) observed={...observed,tier:result.tier??null,state:result.state};
      memberState=result.state;
      feedback=result.state;
      return;
    }
    applyProfile(result.profile);
    feedback=!result.profile?'noProfile':result.profile.public?'listed':'unlisted';
  });
}
async function prepare(input) {
  if (receiptState==='awaiting') return;
  return run(async active=>{
    const wallet=await session.snapshot(input.action==='exit'?{identityOnly:true}:{});
    const result=input.action==='stake'
      ? await request('/api/demo-creator',{action:merchantChain?.registered?'delegate':'register',wallet})
      : await request(API+'/quote',{...input,wallet});
    if (!await recheck(active)) return;
    if (!hash32.test(result.txHash)||typeof result.unsignedCbor!=='string') throw Error();
    quote={...result,action:input.action,shop:input.shop};
    render();
    $('confirm-transaction').focus();
  });
}
async function sign() {
  const prepared=quote;
  if (!prepared || receiptState==='awaiting') return;
  return run(async active=>{
    const witness=await session.sign(prepared.unsignedCbor,{identityOnly:true});
    if (!await recheck(active)) return;
    const result=prepared.action==='stake'
      ? {txHash:prepared.txHash,signedCbor:mergeWitness(prepared.unsignedCbor,witness,prepared.txHash)}
      : await request(API+'/assemble',{ticket:prepared.ticket,witness});
    if (result.txHash!==prepared.txHash || !await recheck(active)) return;
    const tx={txHash:result.txHash,action:prepared.action,expiresAtSlot:prepared.expiresAtSlot,
      outputIndex:prepared.outputIndex,shop:prepared.shop};
    localStorage.setItem(receiptKey(),JSON.stringify(tx));
    receipt=tx;
    receiptState='awaiting';
    if (!merchantPage && tx.action==='join') $('outpoint').value=tx.txHash+'#'+tx.outputIndex;
    quote=null;
    render();
    try { await active.api.submitTx(result.signedCbor); }
    catch { /* The request may have reached Preprod. Only a receipt or expiry clears the guard. */ }
    if(await recheck(active)) await checkReceipt();
  });
}
async function checkReceipt() {
  const active=session.current,tx=receipt;
  if (!active||!tx||receiptChecking) return;
  receiptChecking=true;render();
  try {
    const query=tx.expiresAtSlot?'?expires='+tx.expiresAtSlot:'';
    const result=await request('/api/demo-receipt/'+tx.txHash+query);
    if (!await recheck(active)||receipt!==tx) return;
    receiptState=['included','expired'].includes(result.status)?result.status:'awaiting';
    if(receiptState==='included') {
      if(tx.action==='stake') void readCreator();
      else if(shop) void readPosition();
    }
  } catch {}
  finally {receiptChecking=false;render();}
}
$('language').onclick=()=>{
  language=1-language;
  try { localStorage.setItem('dyad-language',language?'en':'zh'); } catch {}
  render();
};
$('confirm-transaction').onclick=sign;
$('cancel-transaction').onclick=()=>{quote=null;render();};
$('check-receipt').onclick=checkReceipt;
window.addEventListener('focus',()=>{if(session.current) void recheck(session.current);});
if(merchantPage){
  for(const tier of tiers){
    const field=make('div');
    field.className='evergreen-tier';
    const label=make('label');
    const check=make('input');
    check.type='checkbox';
    check.id='enable-'+tier.id;
    const tierName=make('span',tier.id);tierName.className='tier-name';
    const tierAmount=make('span',tAda(tier.lovelace));tierAmount.className='tier-amount';
    label.append(check,tierName,tierAmount);
    const desc=make('label');
    desc.htmlFor='perks-'+tier.id;
    desc.dataset.tierCopy='';
    const textarea=make('textarea');
    textarea.id=desc.htmlFor;
    textarea.maxLength=120;
    textarea.rows=2;
    field.append(label,desc,textarea);
    $('tier-fields').append(field);
  }
  $('evergreen-merchant').onsubmit=event=>{
    event.preventDefault();
    const offers=tiers.filter(tier=>$('enable-'+tier.id).checked).map(tier=>({id:tier.id,perks:$('perks-'+tier.id).value}));
    void prove('publish',{name:$('merchant-name').value,offers});
  };
  $('load-profile').onclick=()=>prove('profile');
  $('refresh-merchant').onclick=readCreator;
  $('unlist-tiers').onclick=()=>prove('unlist');
  $('register-stake').onclick=()=>prepare({action:'stake'});
} else {
  $('retry').onclick=()=>{if(directoryState!=='checking') void readDirectory();};
  $('check-position').onclick=readPosition;
  $('check-access').onclick=()=>prove('access',{shop});
  $('recover-position').onsubmit=event=>{
    event.preventDefault();
    const [txHash,outputIndex]=$('outpoint').value.trim().split('#');
    void prepare({action:'exit',txHash,outputIndex:Number(outputIndex)});
  };
  void readDirectory();
}
render();
