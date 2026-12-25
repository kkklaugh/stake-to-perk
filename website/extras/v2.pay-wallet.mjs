// Pay Smart Wallet V3 UI only. No signing or transaction transport.
const ENDPOINT='/api/v3/pay-wallet',tiers=new Set(['sPlus','sPro','sUltra']);
const amount=v=>typeof v==='string'&&/^\d{1,16}$/.test(v);
const id=v=>typeof v==='string'&&/^[a-f0-9]{32,64}$/.test(v);
const walletId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const nonce=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740990n;
const safeTime=v=>Number.isSafeInteger(v)&&v>=0;
const money=v=>{if(!amount(v))return '—';const n=BigInt(v);return (n/1000000n).toString()+(n%1000000n?'.'+(n%1000000n).toString().padStart(6,'0').replace(/0+$/,''):'')+' tADA';};
export const v3Terms=t=>t?.uiEnabled===true&&t.network==='preprod'&&t.scheme==='dyad-pay-wallet-v3'&&t.periodMs===2592000000&&t.maxMandates===6&&t.maxNetworkFeeLovelace==='1000000'&&typeof t.writesEnabled==='boolean'&&/^[a-f0-9]{56}$/.test(t.policy??'')&&/^addr_test1[0-9a-z]+$/.test(t.scriptAddress??'');
const mandateStates=new Set(['pending','due','active','insufficient','cancelled','expired']);
export function v3Status(s,t){
 if(!v3Terms(t)||s?.network!=='preprod'||s.scheme!==t.scheme||s.policy!==t.policy||!['not-created','pending-confirmation','open','closed'].includes(s.state)||typeof s.confirmed!=='boolean'||![s.balanceLovelace,s.minimumStateLovelace,s.spendableLovelace].every(amount)||!Array.isArray(s.mandates)||s.mandates.length>6)return null;
 const balance=BigInt(s.balanceLovelace),minimum=BigInt(s.minimumStateLovelace),spendable=BigInt(s.spendableLovelace);
 if(s.state==='open'&&(!s.confirmed||!walletId(s.walletId)||minimum<2000000n||spendable!==(balance>minimum?balance-minimum:0n)))return null;
 if(s.state!=='open'&&(spendable!==0n||s.state==='not-created'&&(balance!==0n||minimum!==0n||s.mandates.length)))return null;
 const shops=new Set();
 for(const m of s.mandates){if(!id(m.shop)||shops.has(m.shop)||!tiers.has(m.tier)||typeof m.merchantName!=='string'||m.merchantName.length>120||!amount(m.lovelace)||BigInt(m.lovelace)<1n||!mandateStates.has(m.state)||typeof m.enabled!=='boolean'||!safeTime(m.nextDue)||!safeTime(m.paidUntil)||!nonce(m.nonce)||!(m.paidTier===null||tiers.has(m.paidTier)))return null;shops.add(m.shop);}
 return s;
}
const copies={
 title:['Pay 智慧錢包','Pay Smart Wallet'],beta:['Beta 預覽','Beta preview'],balance:['支付錢包餘額','Payment wallet balance'],spendable:['可用支付餘額','Available for payments'],reserve:['最低鏈上保留額','Required ledger reserve'],owned:['由你控制，與一般錢包餘額分開。非預付給商家。','Under your control, separate from ordinary wallet funds. Nothing is prepaid to a merchant.'],notCreated:['尚未建立支付錢包','Payment wallet not created'],notVerified:['錢包尚未完成驗證','Wallet verification required'],unavailable:['暫時無法驗證支付錢包狀態','Payment wallet status unavailable'],pending:['等待鏈上確認','Awaiting on-chain confirmation'],closed:['支付錢包已關閉','Payment wallet closed'],topup:['儲值','Top up'],withdraw:['提領','Withdraw'],close:['關閉支付錢包','Close payment wallet'],authorize:['設定自動續訂','Authorize auto-renew'],merchant:['商家','Merchant'],first:['預計首次付款','First payment due'],every:['每 30 天','Every 30 days'],next:['下次付款','Next charge'],paidTier:['已付款檔位','Paid tier'],access:['已付款權益至','Paid access until'],cancel:['停止自動續訂','Cancel auto-renew'],due:['等待扣款','Payment due'],active:['已付款','Paid access'],insufficient:['餘額不足 · 暫停扣款','Insufficient balance · charge paused'],cancelled:['已取消續訂','Renewal cancelled'],expired:['權益已到期','Access expired'],enabled:['續訂已授權','Renewal authorized'],low:['餘額不足。請先儲值；不會憑空產生付款。','Insufficient balance. Top up first; no payment is created without funds.'],min:['每次扣款的網路費上限','Network fee cap per charge'],estimate:['實際網路費須由鏈上交易預覽確認','Actual network fee requires a transaction quote'],reserveUnknown:['建立錢包所需最低保留額由交易預覽確認','Creation reserve confirmed by transaction quote'],review:['交易預覽','Review transaction'],preview:['介面預覽 · 尚未開放簽名','UI preview · signing not enabled'],details:['交易明細','Transaction details'],collateral:['實際抵押輸入及最大風險由交易預覽確認','Actual collateral input and maximum risk require a transaction quote'],amount:['金額 (tADA)','Amount (tADA)'],refund:['未使用支付餘額仍由你控制；停止續訂不會提領錢包餘額。','Unused payment funds remain under your control. Canceling a subscription does not withdraw the wallet balance.'],pause:['餘額不足時停止扣款，儲值後是否恢復依已授權規則。','Charges stop when funds are insufficient; resumption follows the authorized terms.'],confirm:['等待安全審核與實際交易驗證，未送出交易。','Awaiting security review and live transaction validation. No transaction sent.'],back:['返回','Back'],limit:['此商家已存在續訂授權，請先管理現有訂閱。','An authorization already exists for this merchant. Manage the current subscription.'],legacy:['舊版 Pay 訂閱仍可於下方管理及退款。','Existing Pay vaults remain manageable and refundable below.'],availableAfter:['提領後可用餘額','Available after withdrawal'],walletFee:['一般錢包網路費','Ordinary wallet network fee'],all:['關閉將取消所有續訂，已付款權益不受影響。','Closing revokes all renewals. Confirmed paid access is retained.']
};
const el=(tag,txt,klass)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(klass)n.className=klass;return n;};
export function bindPayWalletV3({request,context,language,refresh,connect}){
 let terms=null,latched=false,state=null,owner=null,reading=null,sequence=0,draft=null;
 const container=document.getElementById('pay-smart-wallet'),dialog=document.getElementById('pay-smart-wallet-dialog');
 const tr=k=>copies[k][language()];
 const key=()=>context()?.active??null;
 const date=v=>v>0?new Date(v).toLocaleString(language()===1?'en-US':'zh-TW',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
 const clear=()=>{sequence++;state=null;owner=null;draft=null;if(dialog.open)dialog.close();render();};
 const button=(label,fn,primary=false)=>{const b=el('button',tr(label),primary?'dyad-cta':'v3-wallet-secondary');b.type='button';b.onclick=fn;return b;};
 const fact=(label,val)=>{const box=el('div',null,'v3-wallet-fact');box.append(el('span',tr(label)),el('strong',val));return box;};
 const heading=()=>{const h=el('div',null,'v3-wallet-heading');h.append(el('h4',tr('title')),el('span',tr('beta'),'v3-wallet-badge'));return h;};
 function render(){
  container.hidden=!latched;
  if(!latched)return;
  if(owner!==key()){state=null;owner=key();if(dialog.open)dialog.close();draft=null;}
  const ctx=context(),box=el('div',null,'v3-wallet-card');box.append(heading());
  if(!ctx?.active){box.append(el('p',tr('notVerified')),button('authorize',connect,true));container.replaceChildren(box);return;}
  if(!ctx?.accessPass||!state||!terms){if(dialog.open)dialog.close();draft=null;box.append(el('p',tr(ctx?.accessPass?'unavailable':'notVerified')));container.replaceChildren(box);return;}
  const ready=state.state==='open'&&state.confirmed;
  if(ready){box.append(el('span',tr('balance'),'v3-wallet-balance-label'),el('strong',money(state.balanceLovelace),'v3-wallet-balance'));const facts=el('div',null,'v3-wallet-facts');facts.append(fact('spendable',money(state.spendableLovelace)),fact('reserve',money(state.minimumStateLovelace)));box.append(facts);}
  else box.append(el('p',tr(state.state==='not-created'?'notCreated':state.state==='closed'?'closed':'pending')));
  box.append(el('p',tr('owned'),'v3-wallet-note'));
  const controls=el('div',null,'v3-wallet-actions');
  if(ready){controls.append(button('topup',()=>openDraft('topup'),true),button('withdraw',()=>openDraft('withdraw')),button('close',()=>openDraft('close')));}
  else if(state.state==='not-created'||state.state==='closed')controls.append(button('topup',()=>openDraft('open'),true));
  if(controls.children.length)box.append(controls);
  for(const m of state.mandates){const row=el('article',null,'v3-wallet-mandate'),head=el('div',null,'v3-wallet-mandate-head');head.append(el('h5',m.merchantName+' · '+m.tier),el('strong',money(m.lovelace)));row.append(head,el('span',tr(m.state==='pending'?'pending':Object.hasOwn(copies,m.state)?m.state:'unavailable'),'v3-wallet-note'));const f=el('div',null,'v3-wallet-facts');f.append(fact('next',m.enabled?date(m.nextDue):'—'),fact('access',date(m.paidUntil)));if(m.paidTier)f.append(fact('paidTier',m.paidTier));row.append(f);if(ready&&m.enabled)row.append(button('cancel',()=>openDraft('cancel',m)));box.append(row);}
  box.append(el('p',tr('legacy'),'v3-wallet-note'));container.replaceChildren(box);
  if(draft&&dialog.open)renderDraft();
 }
 async function readTerms(){
  try{const x=await request(ENDPOINT+'/terms');if(x?.uiEnabled===true)latched=true;if(v3Terms(x)){terms=x;}else if(latched){terms=null;state=null;}}
  catch{if(latched){terms=null;state=null;}}
  render();
 }
 async function read(){
  const ctx=context(),active=ctx?.active;if(!latched||!terms||!active||!ctx.accessPass)return;
  if(reading===active)return;
  reading=active;const ticket=++sequence;
  try{const wallet=await ctx.snapshot();if(ticket!==sequence||key()!==active)return;const result=await request(ENDPOINT+'/status',{wallet,accessPass:ctx.accessPass});if(ticket!==sequence||key()!==active)return;state=v3Status(result,terms);owner=active;}
  catch{if(ticket===sequence){state=null;owner=active;}}
  finally{if(reading===active)reading=null;if(ticket===sequence)render();}
 }
 function openDraft(action,selection=null){
  if(!latched||!terms||!state||!context()?.accessPass||owner!==key())return false;
  draft={action,selection,value:'',details:false};renderDraft();dialog.showModal();return true;
 }
 function renderDraft(){
  if(!draft)return;const d=draft,ready=state?.state==='open'&&state.confirmed;
  const wrapper=el('div',null,'v3-wallet-review'),title=el('div',null,'v3-wallet-heading');const back=button('back',()=>dialog.close());title.append(back,el('h2',tr(d.action==='mandate'?'authorize':d.action==='open'?'topup':d.action)),el('span',tr('beta'),'v3-wallet-badge'));wrapper.append(title);
  if(d.action==='mandate'||d.action==='cancel'){const m=d.selection;if(m){wrapper.append(fact('merchant',m.merchantName+' · '+m.tier));if(d.action==='mandate')wrapper.append(fact('first',money(m.lovelace)),fact('next',tr('every')));else wrapper.append(fact('access',date(m.paidUntil)));}}
  if(['open','topup','withdraw'].includes(d.action)){const label=el('label',tr('amount')),input=el('input');input.type='text';input.inputMode='decimal';input.value=d.value;input.autocomplete='off';input.placeholder='0.00';label.append(input);input.oninput=()=>{d.value=input.value;};wrapper.append(label);}
  if(state){wrapper.append(fact('spendable',money(state.spendableLovelace)),fact('reserve',state.state==='not-created'?tr('reserveUnknown'):money(state.minimumStateLovelace)));}
  if(d.action==='mandate'&&(!ready||BigInt(state.spendableLovelace)<BigInt(d.selection.lovelace)+BigInt(terms.maxNetworkFeeLovelace)))wrapper.append(el('p',tr('low'),'v3-wallet-warning'));
  if(d.action==='close')wrapper.append(el('p',tr('all')),fact('balance',money(state.balanceLovelace)));
  if(d.action==='cancel')wrapper.append(el('p',tr('refund')));
  wrapper.append(fact('min',money(terms?.maxNetworkFeeLovelace)),el('p',tr('estimate'),'v3-wallet-note'));
  const details=el('details');details.open=d.details;details.ontoggle=()=>d.details=details.open;details.append(el('summary',tr('details')),el('p',tr('collateral')),fact('walletFee','—'),el('p',tr('pause')));wrapper.append(details);
  // Explicit front-end safety latch until real reviewed quote assembler exists.
  const review=button('preview',()=>{},true);review.disabled=true;wrapper.append(review,el('p',tr('confirm'),'v3-wallet-note'));dialog.replaceChildren(wrapper);
 }
 dialog.addEventListener('close',()=>{draft=null;});dialog.addEventListener('cancel',()=>{draft=null;});
 return {readTerms,read,clear,render,enabled:()=>latched,blocked:()=>latched&&(!terms||!state||!context()?.accessPass),choose(selection){if(!latched)return false;if(state?.mandates.some(m=>m.shop===selection.shop&&(m.enabled||m.paidUntil>Date.now()))){refresh('subscriptions');return true;} if(!openDraft('mandate',selection))refresh('subscriptions');return true;},activeMandate(shop){return state?.mandates.find(m=>m.shop===shop&&(m.enabled||m.paidUntil>Date.now()));}};
}
