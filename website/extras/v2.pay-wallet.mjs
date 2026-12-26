// Pay Smart Wallet V3 UI. Signing is disabled unless the separately reviewed staging guard is present.
import {walletPreparationView} from './v2.prepare-wallet-panel.mjs';
import {payWalletIntent,approvedPayWalletOrigin,validV3RecoveryReceipt,publicV3RecoveryReceipt} from './v2.pay-wallet-actions.mjs';
import {pinnedV3Terms} from './v2.pay-wallet-ledger.mjs';
const ENDPOINT='/api/v3/pay-wallet',tiers=new Set(['sPlus','sPro','sUltra']);
const amount=v=>typeof v==='string'&&/^\d{1,16}$/.test(v);
const id=v=>typeof v==='string'&&/^[a-f0-9]{32,64}$/.test(v);
const walletId=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const nonce=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(v)&&BigInt(v)<=9007199254740990n;
const safeTime=v=>Number.isSafeInteger(v)&&v>0;
const validTime=v=>v===null||safeTime(v);
const money=v=>{if(!amount(v))return '—';const n=BigInt(v);return (n/1000000n).toString()+(n%1000000n?'.'+(n%1000000n).toString().padStart(6,'0').replace(/0+$/,''):'')+' tADA';};
export const v3Terms=t=>t?.uiEnabled===true&&t.network==='preprod'&&t.scheme==='dyad-pay-wallet-v3'&&t.periodMs===2592000000&&t.maxMandates===6&&t.maxNetworkFeeLovelace==='1000000'&&typeof t.writesEnabled==='boolean'&&pinnedV3Terms(t);
const mandateStates=new Set(['pending','due','active','insufficient','cancelled','expired']);
export function v3Status(s,t){
 if(!v3Terms(t)||s?.network!=='preprod'||s.scheme!==t.scheme||s.policy!==t.policy||!['not-created','pending-confirmation','open','closed'].includes(s.state)||typeof s.confirmed!=='boolean'||![s.balanceLovelace,s.minimumStateLovelace,s.spendableLovelace].every(amount)||!Array.isArray(s.mandates)||s.mandates.length>6)return null;
 const balance=BigInt(s.balanceLovelace),minimum=BigInt(s.minimumStateLovelace),spendable=BigInt(s.spendableLovelace);
 if(s.state==='open'&&(!s.confirmed||!walletId(s.walletId)||minimum<2000000n||spendable!==(balance>minimum?balance-minimum:0n)))return null;
 if(s.state==='pending-confirmation'&&(s.confirmed||!walletId(s.walletId)||spendable!== (balance>minimum?balance-minimum:0n)))return null;
 if(!['open','pending-confirmation'].includes(s.state)&&(spendable!==0n||s.state==='not-created'&&(balance!==0n||minimum!==0n||s.mandates.length)))return null;
 const shops=new Set();
 for(const m of s.mandates){if(!id(m.shop)||shops.has(m.shop)||!tiers.has(m.tier)||!(m.merchantName===null||typeof m.merchantName==='string'&&m.merchantName.length<=120)||!amount(m.lovelace)||BigInt(m.lovelace)<1n||!mandateStates.has(m.state)||typeof m.enabled!=='boolean'||!validTime(m.nextDue)||!validTime(m.paidUntil)||!nonce(m.nonce)||!(m.paidTier===null||tiers.has(m.paidTier))||m.enabled!==(m.nextDue!==null)||(m.paidTier===null)!==(m.paidUntil===null)||typeof m.eligible!=='boolean'||m.eligible&&m.paidUntil===null)return null;shops.add(m.shop);}
 return s;
}
const copies={
 refreshPreparation:['重新查詢錢包準備狀態','Check wallet preparation status'],
 amountAfter:['交易後餘額','Balance after transaction'],actualReserve:['交易後最低保留額','Ledger reserve after transaction'],refundAmount:['返還至一般錢包','Return to ordinary wallet'],collateralInput:['獨立抵押輸入','Separate collateral input'],risk:['最大抵押風險','Maximum collateral at risk'],collateralReturn:['抵押返還','Collateral return'],riskNote:['抵押僅在交易失敗時有風險，請確認上限。','Collateral is at risk only if script validation fails; review the maximum.'],invalidAmount:['請輸入有效 tADA 金額。','Enter a valid tADA amount.'],stale:['鏈上狀態已變更，請重新預覽交易。','On-chain state changed. Review a fresh quote.'],expiredQuote:['交易預覽已過期或尚未生效，請重新預覽。','Quote expired or is not yet valid. Review a fresh quote.'],walletChanged:['錢包已切換，請重新連接。','Wallet changed. Reconnect before retrying.'],collateralHelp:['需要額外獨立的純 tADA 抵押輸出。','A separate pure tADA collateral output is required.'],working:['處理中…','Working…'],slide:['滑動開啟錢包簽名','Slide to sign with wallet'],title:['Pay 智慧錢包','Pay Smart Wallet'],beta:['Beta 預覽','Beta preview'],balance:['支付錢包餘額','Payment wallet balance'],spendable:['可用支付餘額','Available for payments'],reserve:['最低鏈上保留額','Required ledger reserve'],owned:['由你控制，與一般錢包餘額分開。非預付給商家。','Under your control, separate from ordinary wallet funds. Nothing is prepaid to a merchant.'],notCreated:['尚未建立支付錢包','Payment wallet not created'],notVerified:['錢包尚未完成驗證','Wallet verification required'],unavailable:['暫時無法驗證支付錢包狀態','Payment wallet status unavailable'],pending:['等待鏈上確認','Awaiting on-chain confirmation'],closed:['支付錢包已關閉','Payment wallet closed'],topup:['儲值','Top up'],withdraw:['提領','Withdraw'],close:['關閉支付錢包','Close payment wallet'],authorize:['設定自動續訂','Authorize auto-renew'],merchant:['商家','Merchant'],unknownMerchant:['未列出的商家','Unlisted merchant'],recovery:['匯出錢包取回資料','Export wallet recovery receipt'],recoveryGuide:['獨立取回指南','Independent recovery guide'],prospectiveReceipt:['儲存預計取回資料','Save proposed recovery receipt'],prospectiveNote:['開啟交易確認前，這份資料不是資金或成功開啟的證明。','Until opening is confirmed, this file is not proof of funds or successful creation.'],recoveryHelp:['保留這份公開識別資料及原始錢包。若平台不可用，仍可使用獨立取回流程。','Keep these public identifiers and your original wallet. Independent recovery is available if the site is unavailable.'],closeFee:['關閉費用（由支付錢包扣除）','Close fee (deducted from payment wallet)'],first:['預計首次付款','First payment due'],every:['每 30 天','Every 30 days'],next:['下次付款','Next charge'],paidTier:['已付款檔位','Paid tier'],access:['已付款權益至','Paid access until'],cancel:['停止自動續訂','Cancel auto-renew'],due:['等待扣款','Payment due'],active:['已付款','Paid access'],insufficient:['餘額不足 · 暫停扣款','Insufficient balance · charge paused'],cancelled:['已取消續訂','Renewal cancelled'],expired:['權益已到期','Access expired'],enabled:['續訂已授權','Renewal authorized'],low:['餘額不足。請先儲值；不會憑空產生付款。','Insufficient balance. Top up first; no payment is created without funds.'],min:['每次扣款的網路費上限','Network fee cap per charge'],estimate:['實際網路費須由鏈上交易預覽確認','Actual network fee requires a transaction quote'],reserveUnknown:['建立錢包所需最低保留額由交易預覽確認','Creation reserve confirmed by transaction quote'],review:['交易預覽','Review transaction'],preview:['介面預覽 · 尚未開放簽名','UI preview · signing not enabled'],details:['交易明細','Transaction details'],collateral:['實際抵押輸入及最大風險由交易預覽確認','Actual collateral input and maximum risk require a transaction quote'],amount:['金額 (tADA)','Amount (tADA)'],refund:['未使用支付餘額仍由你控制；停止續訂不會提領錢包餘額。','Unused payment funds remain under your control. Canceling a subscription does not withdraw the wallet balance.'],pause:['餘額不足時停止扣款，儲值後是否恢復依已授權規則。','Charges stop when funds are insufficient; resumption follows the authorized terms.'],confirm:['等待安全審核與實際交易驗證，未送出交易。','Awaiting security review and live transaction validation. No transaction sent.'],back:['返回','Back'],limit:['此商家已存在續訂授權，請先管理現有訂閱。','An authorization already exists for this merchant. Manage the current subscription.'],legacy:['舊版 Pay 訂閱仍可於下方管理及退款。','Existing Pay vaults remain manageable and refundable below.'],availableAfter:['提領後可用餘額','Available after withdrawal'],walletFee:['一般錢包網路費','Ordinary wallet network fee'],all:['關閉將取消所有續訂，已付款權益不受影響。','Closing revokes all renewals. Confirmed paid access is retained.']
};
const el=(tag,txt,klass)=>{const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(klass)n.className=klass;return n;};
export function bindPayWalletV3({request,context,language,refresh,connect,actions=null,preparation=null,initPreparation=null,slideBinder=null,readAllowed=()=>approvedPayWalletOrigin(globalThis.location?.href)}){
 let terms=null,latched=false,state=null,owner=null,reading=null,sequence=0,draft=null,pending=null,actionError=false,prepPending=false;
 const container=document.getElementById('pay-smart-wallet'),dialog=document.getElementById('pay-smart-wallet-dialog');
 const tr=k=>copies[k][language()];
 const key=()=>context()?.active??null;
 const actionMessage=e=>{const x=String(e?.code??e?.message??'');return x.includes('wallet-preparation-pending')?'pending':x.includes('invalid-amount')?'invalidAmount':x.includes('insufficient')||x.includes('no-funds')?'low':x.includes('expired')||x.includes('not-yet-valid')?'expiredQuote':x.includes('wallet-changed')?'walletChanged':x.includes('collateral')?'collateralHelp':x.includes('state')||x.includes('prior-spent')||x.includes('datum-mismatch')?'stale':'unavailable';};
 const date=v=>v>0?new Date(v).toLocaleString(language()===1?'en-US':'zh-TW',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
 const clear=()=>{sequence++;state=null;owner=null;draft=null;pending=null;actionError=false;actions?.clear();preparation?.clear();prepPending=false;if(dialog.open)dialog.close();render();};
 const button=(label,fn,primary=false)=>{const b=el('button',tr(label),primary?'dyad-cta':'v3-wallet-secondary');b.type='button';b.onclick=fn;return b;};
 const fact=(label,val)=>{const box=el('div',null,'v3-wallet-fact');box.append(el('span',tr(label)),el('strong',val));return box;};
 const heading=()=>{const h=el('div',null,'v3-wallet-heading');h.append(el('h4',tr('title')),el('span',tr('beta'),'v3-wallet-badge'));return h;};
 function render(){
  container.hidden=!latched;
  if(!latched)return;
  if(owner!==key()){state=null;owner=key();pending=null;actionError=false;actions?.clear();preparation?.clear();prepPending=false;if(dialog.open)dialog.close();draft=null;}
  const ctx=context(),box=el('div',null,'v3-wallet-card');box.append(heading());
  if(!ctx?.active){box.append(el('p',tr('notVerified')),button('authorize',connect,true));container.replaceChildren(box);return;}
  if(!ctx?.accessPass||!state||!terms){if(dialog.open)dialog.close();draft=null;box.append(el('p',tr(ctx?.accessPass?'unavailable':'notVerified')));container.replaceChildren(box);return;}
  const ready=state.state==='open'&&state.confirmed&&!state.pendingTxHash;
  if(ready){box.append(el('span',tr('balance'),'v3-wallet-balance-label'),el('strong',money(state.balanceLovelace),'v3-wallet-balance'));const facts=el('div',null,'v3-wallet-facts');facts.append(fact('spendable',money(state.spendableLovelace)),fact('reserve',money(state.minimumStateLovelace)));box.append(facts);}
  else box.append(el('p',tr(state.state==='not-created'?'notCreated':state.state==='closed'?'closed':'pending')));
  box.append(el('p',tr('owned'),'v3-wallet-note'));if(pending||prepPending)box.append(el('p',tr('pending'),'v3-wallet-warning'));if(prepPending)box.append(button('refreshPreparation',()=>void read()));if(actionError)box.append(el('p',tr('unavailable'),'v3-wallet-warning'));
  const controls=el('div',null,'v3-wallet-actions');
  if(ready&&!pending&&!prepPending){controls.append(button('topup',()=>openDraft('topup'),true),button('withdraw',()=>openDraft('withdraw')),button('close',()=>openDraft('close')));}
  else if(!pending&&!prepPending&&(state.state==='not-created'||state.state==='closed'))controls.append(button('topup',()=>openDraft('open'),true));
  if(controls.children.length)box.append(controls);
  for(const m of state.mandates){const row=el('article',null,'v3-wallet-mandate'),head=el('div',null,'v3-wallet-mandate-head');head.append(el('h5',(m.merchantName??tr('unknownMerchant'))+' · '+m.tier),el('strong',money(m.lovelace)));row.append(head,el('span',tr(m.state==='pending'?'pending':Object.hasOwn(copies,m.state)?m.state:'unavailable'),'v3-wallet-note'));const f=el('div',null,'v3-wallet-facts');f.append(fact('next',m.enabled?date(m.nextDue):'—'),fact('access',date(m.paidUntil)));if(m.paidTier)f.append(fact('paidTier',m.paidTier));row.append(f);if(ready&&m.enabled&&!pending&&!prepPending)row.append(button('cancel',()=>openDraft('cancel',m)));box.append(row);}
  const recovery=validV3RecoveryReceipt(state.recoveryReceipt,terms,state.walletId)?state.recoveryReceipt:validV3RecoveryReceipt(pending?.recoveryReceipt,terms,pending?.walletId)?pending.recoveryReceipt:null;if(recovery)box.append(recoveryControls(recovery));box.append(el('p',tr('legacy'),'v3-wallet-note'));container.replaceChildren(box);
  // Keep a prepared slide control stable during drag; explicit edits/render only.
  if(draft&&dialog.open&&!draft.quote&&!draft.prepareQuote)renderDraft();
 }
 async function readTerms(){
  if(!readAllowed())return;
  try{const x=await request(ENDPOINT+'/terms');if(x?.uiEnabled===true)latched=true;if(v3Terms(x)){terms=x;if(x.walletPreparationEnabled===true||x.walletPreparationRecovery===true)await initPreparation?.();}else if(latched){terms=null;state=null;}}
  catch{if(latched){terms=null;state=null;}}
  render();
 }
 async function read(){
  const ctx=context(),active=ctx?.active;if(!latched||!terms||!active||!ctx.accessPass)return;
  if(reading===active)return;
  reading=active;const ticket=++sequence;
  try{const wallet=await ctx.snapshot();if(ticket!==sequence||key()!==active)return;const result=await request(ENDPOINT+'/status',{wallet,accessPass:ctx.accessPass});if(ticket!==sequence||key()!==active)return;state=v3Status(result,terms);owner=active;if(preparation?.recoverable?.()){try{const p=await preparation.confirm(terms);if(ticket!==sequence||key()!==active)return;prepPending=p?.state==='pending';}catch{if(ticket!==sequence||key()!==active)return;prepPending=true;}}if(actions){pending=actions.pending(wallet.changeAddress,terms);if(pending&&state){pending=await actions.confirm(wallet.changeAddress,terms,state);if(ticket!==sequence||key()!==active)return;}}}
  catch{if(ticket===sequence){state=null;owner=active;}}
  finally{if(reading===active)reading=null;if(ticket===sequence)render();}
 }
 function recoveryControls(value,prospective=false){const controls=el('div',null,'v3-wallet-actions'),help=el('p',tr(prospective?'prospectiveNote':'recoveryHelp'),'v3-wallet-note'),guide=el('a',tr('recoveryGuide'));guide.href='https://github.com/kkklaugh/stake-to-perk/blob/567272f2d8c08fd980b4ab8fffeee6742f2cda68/website/PAY-WALLET-V3-RECOVERY.md';guide.target='_blank';guide.rel='noopener noreferrer';controls.append(button(prospective?'prospectiveReceipt':'recovery',()=>exportRecovery(value)),help,guide);return controls;}
 function exportRecovery(value){const safe=publicV3RecoveryReceipt(value,terms,value?.walletId,value?.openTxHash);if(!safe)return;const data=new Blob([JSON.stringify(safe,null,2)],{type:'application/json'}),url=URL.createObjectURL(data),link=el('a');link.href=url;link.download='dyad-preprod-pay-wallet-recovery.json';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 function openDraft(action,selection=null){
  if(!latched||!terms||!state||!context()?.accessPass||owner!==key()||pending||prepPending||state.state==='pending-confirmation'||state.pendingTxHash||actions?.busy())return false;
  draft={action,selection,value:'',details:false,quote:null,loading:false,error:null};actions?.clear();renderDraft();if(!dialog.open)dialog.showModal();return true;
 }
 function renderDraft(){
  if(!draft)return;const d=draft,ready=state?.state==='open'&&state.confirmed;
  const wrapper=el('div',null,'v3-wallet-review'),title=el('div',null,'v3-wallet-heading');const back=button('back',()=>{if(!d.loading){actions?.clear();dialog.close();}});back.disabled=d.loading;title.append(back,el('h2',tr(d.action==='mandate'?'authorize':d.action==='open'?'topup':d.action)),el('span',tr('beta'),'v3-wallet-badge'));wrapper.append(title);
  if(d.action==='mandate'||d.action==='cancel'){const m=d.selection;if(m){wrapper.append(fact('merchant',(m.merchantName??tr('unknownMerchant'))+' · '+m.tier));if(d.action==='mandate')wrapper.append(fact('first',money(m.lovelace)),fact('next',tr('every')));else wrapper.append(fact('access',date(m.paidUntil)));}}
  if(['open','topup','withdraw'].includes(d.action)&&!d.quote){const label=el('label',tr('amount')),input=el('input');input.type='text';input.inputMode='decimal';input.value=d.value;input.autocomplete='off';input.placeholder='0.00';label.append(input);input.oninput=()=>{d.value=input.value;};wrapper.append(label);}
  if(state){wrapper.append(fact('spendable',money(state.spendableLovelace)),fact('reserve',state.state==='not-created'?tr('reserveUnknown'):money(state.minimumStateLovelace)));}
  const low=d.action==='mandate'&&(!ready||BigInt(state.spendableLovelace)<BigInt(d.selection.lovelace)+BigInt(terms.maxNetworkFeeLovelace));if(low){wrapper.append(el('p',tr('low'),'v3-wallet-warning'));if(ready||['not-created','closed'].includes(state.state))wrapper.append(button('topup',()=>openDraft(ready?'topup':'open'),true));}
  if(d.action==='close')wrapper.append(el('p',tr('all')),fact('balance',money(state.balanceLovelace)));
  if(d.action==='cancel')wrapper.append(el('p',tr('refund')));
  wrapper.append(fact('min',money(terms?.maxNetworkFeeLovelace)));if(d.quote){wrapper.append(fact(d.action==='close'?'closeFee':'walletFee',money(d.quote.feeLovelace)),fact('amountAfter',money(d.quote.balanceAfterLovelace)),fact('actualReserve',money(d.quote.minimumStateLovelace)));if(d.quote.refundLovelace!=null)wrapper.append(fact('refundAmount',money(d.quote.refundLovelace)));if(d.action==='open'){const recovery={version:1,network:terms.network,scheme:terms.scheme,policy:terms.policy,scriptAddress:terms.scriptAddress,keeperPayment:terms.keeperPayment,walletId:d.quote.walletId,openTxHash:d.quote.txHash};if(validV3RecoveryReceipt(recovery,terms,d.quote.walletId,d.quote.txHash))wrapper.append(recoveryControls(recovery,true));}}else wrapper.append(el('p',tr('estimate'),'v3-wallet-note'));
  const details=el('details');details.open=d.details;details.ontoggle=()=>d.details=details.open;details.append(el('summary',tr('details')));if(d.quote){details.append(fact('collateralInput',money(d.quote.collateralInputLovelace)),fact('risk',money(d.quote.collateralAtRiskLovelace)),fact('collateralReturn',money(d.quote.collateralReturnLovelace)),el('p',tr('riskNote')));}else details.append(el('p',tr('collateral')),fact('walletFee','—'));details.append(el('p',tr('pause')));wrapper.append(details);
  if(d.prepareError===true&&preparation?.enabled(terms)){
    const p=walletPreparationView({terms,actionError:'wallet-collateral',quote:d.prepareQuote,state:d.prepareQuote?'review':'idle',language:language()===1?'en':'zh'});
    const panel=el('section',null,'v3-wallet-review');panel.append(el('h3',p.title),el('p',p.description,'v3-wallet-note'),el('p',language()===1?'Two separate approvals: wallet preparation now, subscription only after confirmation. A fresh subscription quote is still required.':'分兩次確認：先準備錢包，鏈上確認後須重新試算並簽訂閱。','v3-wallet-note'));
    for(const [label,value] of p.rows??[]){const row=el('div',null,'v3-wallet-fact');row.append(el('span',label),el('strong',value));panel.append(row);}
    if(d.prepareQuote&&!d.loading){const track=el('div',null,'slide-sign'),fill=el('div',null,'slide-fill'),label=el('span',p.primary,'slide-sign-label'),handle=el('button',null,'slide-grip'),mark=el('span',null,'slide-logo');handle.type='button';handle.setAttribute('aria-label',p.primary);mark.append(el('i'),el('i'));handle.append(mark);track.append(fill,label,handle);panel.append(track);slideBinder(track,handle,()=>signPreparation(d)).update(d.prepareQuote.txHash,true);}
    else{const b=el('button',d.loading?tr('working'):p.primary,'dyad-cta');b.type='button';b.disabled=d.loading;b.onclick=()=>quotePreparation(d);panel.append(b);}
    if(d.error)panel.append(el('p',tr(d.error),'v3-wallet-warning'));wrapper.append(panel);dialog.replaceChildren(wrapper);return;
  }
  const write=actions?.enabled(terms,d.action)&&slideBinder&&!pending&&!prepPending;if(!write){const review=button('preview',()=>{},true);review.disabled=true;wrapper.append(review,el('p',tr('confirm'),'v3-wallet-note'));}else if(d.loading){const review=button('working',()=>{},true);review.disabled=true;wrapper.append(review);}else if(!d.quote){const review=button('review',()=>prepareDraft(d),true);review.disabled=low;wrapper.append(review);}else{const track=el('div',null,'slide-sign'),fill=el('div',null,'slide-fill'),label=el('span',tr('slide'),'slide-sign-label'),handle=el('button',null,'slide-grip'),mark=el('span',null,'slide-logo');handle.type='button';handle.setAttribute('aria-label',tr('slide'));mark.append(el('i'),el('i'));handle.append(mark);track.append(fill,label,handle);wrapper.append(track);const slider=slideBinder(track,handle,()=>signDraft(d));slider.update(d.quote.txHash,true);}if(d.error)wrapper.append(el('p',tr(d.error),'v3-wallet-warning'));dialog.replaceChildren(wrapper);
 }
 async function prepareDraft(d){if(draft!==d||!actions?.enabled(terms,d.action)||d.loading||pending)return;d.loading=true;d.error=null;renderDraft();try{const intent=payWalletIntent(d.action,d,state);const q=await actions.quote(terms,intent,state);if(draft!==d){actions.clear();return;}d.quote=q;}catch(e){if(draft===d){d.error=actionMessage(e);d.prepareError=e?.code==='wallet-collateral'&&typeof e.failureTicket==='string'&&typeof e.requiredOrdinary==='string'&&preparation?.enabled(terms);d.prepareFailure=e;}}finally{if(draft===d){d.loading=false;renderDraft();}}}
 async function quotePreparation(d){
  if(draft!==d||d.loading||!preparation?.enabled(terms))return;d.loading=true;d.error=null;renderDraft();
  try{const q=await preparation.quote(terms,d.prepareFailure.requiredOrdinary,d.prepareFailure.failureTicket);if(draft===d)d.prepareQuote=q;
  }catch(e){if(draft===d)d.error=actionMessage(e);}finally{if(draft===d){d.loading=false;renderDraft();}}
 }
 async function signPreparation(d){
  if(draft!==d||!d.prepareQuote||d.loading||!preparation?.enabled(terms))return;d.loading=true;renderDraft();
  try{await preparation.sign(terms,d.prepareQuote);prepPending=true;if(draft===d){dialog.close();draft=null;}void read();}
  catch(e){if(draft===d){d.error=actionMessage(e);d.prepareQuote=null;prepPending=true;dialog.close();draft=null;void read();}}
  finally{if(draft===d){d.loading=false;renderDraft();}render();}
 }
 async function signDraft(d){if(draft!==d||!d.quote||d.loading||pending||!actions?.enabled(terms,d.action))return;d.loading=true;d.error=null;renderDraft();try{const tx=await actions.sign(d.quote,terms,state);if(draft===d){pending=tx;dialog.close();draft=null;void read();render();}}catch(e){if(draft===d){d.error=actionMessage(e);d.quote=null;try{pending=actions.pending(context()?.active?.address,terms);}catch{actionError=true;}}}finally{if(draft===d){d.loading=false;renderDraft();}}}
 dialog.addEventListener('close',()=>{draft=null;actions?.clear();});dialog.addEventListener('cancel',event=>{if(draft?.loading){event.preventDefault();return;}draft=null;actions?.clear();});
 return {readTerms,read,clear,render,enabled:()=>latched,blocked:()=>latched&&(!terms||!state||!context()?.accessPass),choose(selection){if(!latched)return false;if(state?.mandates.some(m=>m.shop===selection.shop&&(m.enabled||m.paidUntil>Date.now()))){refresh('subscriptions');return true;} if(!openDraft('mandate',selection))refresh('subscriptions');return true;},activeMandate(shop){return state?.mandates.find(m=>m.shop===shop&&(m.enabled||m.paidUntil>Date.now()));}};
}
