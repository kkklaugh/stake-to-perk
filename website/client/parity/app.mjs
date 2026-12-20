import {discoverWallets,WalletSession} from '/wallet.mjs';
import {copy,language} from '/parity/i18n.mjs';

const $=id=>document.getElementById(id);
const hosted=document.documentElement.dataset.mode==='inspect';
const session=new WalletSession();
let lang='en',view='member',state=null,member=null,locked=false,draft=null,receipt=null,status='loading',error=null,epoch=0;
try{lang=language(localStorage.getItem('dyad-language')??(navigator.language.startsWith('zh')?'zh':'en'))}catch{}
const t=k=>copy(k,lang), put=(id,key)=>{$(id).textContent=t(key)};
const dialog=document.querySelector('dialog'), tabs=[...document.querySelectorAll('.tab')];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const actions=['join','publish','exit','grant','redeem','register','delegate','settings','rewards'];
const titles={join:'previewStake',publish:'previewPlan'};
const value=id=>{const n=$(id).valueAsNumber;return Number.isSafeInteger(n)&&$(id).validity.valid?n:null};
const ada=n=>{
 if(!/^[0-9]{1,30}$/.test(n??''))return '—';
 const x=BigInt(n), fraction=(x%1_000_000n).toString().padStart(6,'0').replace(/0+$/,'');
 return new Intl.NumberFormat(lang==='zh'?'zh-TW':'en-US').format(x/1_000_000n)+(fraction?'.'+fraction:'')+' tADA';
};
const fromAda=n=>n==null?'—':ada(String(BigInt(n)*1_000_000n));
function list(id,values){
 const el=$(id);el.replaceChildren();
 for(const [name,content] of values){
  const row=document.createElement('div'),dt=document.createElement('dt'),dd=document.createElement('dd');
  dt.textContent=t(name);dd.textContent=content;row.append(dt,dd);el.append(row);
 }
}
async function api(path,body){
 const res=await fetch(path,{...(body===undefined?{}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),signal:AbortSignal.timeout(35000)});
 const data=await res.json();if(!res.ok)throw Error(data.error??t('offline'));return data;
}
function walletOptions(){
 const old=$('walletPicker').value;
 $('walletPicker').replaceChildren(...discoverWallets(window.cardano).map(w=>new Option(w.name,w.id,false,w.id===old)));
}
function selected(k){
 const el=$(k),n=Number(el.value);return Number.isInteger(n)&&n>=0?n:0;
}
function periods(id){
 const el=$(id),old=selected(id),n=Math.max(1,Math.min(12,state?.plan?.terms.periods??1));
 el.replaceChildren(...Array.from({length:n},(_,i)=>new Option(lang==='zh'?'第 '+(i+1)+' 期':'Period '+(i+1),String(i),false,i===old)));
}
function render(){
 document.documentElement.lang=lang==='zh'?'zh-Hant':'en';
 for(const el of document.querySelectorAll('[data-t]'))el.textContent=t(el.dataset.t);
 $('language').textContent=lang==='zh'?'EN':'中文';
 $('language').ariaLabel=lang==='zh'?'Switch to English':'切換中文';
 const creator=view==='creator',terms=state?.plan?.terms,tip=state?.tip?.height;
 const historical=hosted,active=!!session.current,connected=member?.verified===true;
 const finished=!!(terms&&Number.isSafeInteger(tip)&&tip>=terms.firstHeight+terms.periodBlocks*terms.periods);
 const minimum=terms?.minimum??(historical?"5000000":null),amount=value('amountAda');
 const meets=!!(amount&&minimum&&BigInt(amount)*1_000_000n>=BigInt(minimum));
 const own=state?.registry?.entitlements?.find(i=>i.member===member?.payment&&i.period===selected('memberPeriod'));
 const canCreate=active&&!state?.plan&&state?.settingsStatus==='live'&&!state?.publicBeta;
 const canJoin=active&&connected&&!!terms&&!!state?.registry&&!finished&&meets;
 $('walletControls').hidden=historical;
 $('connect').disabled=locked;$('disconnect').hidden=!active;$('disconnect').disabled=locked;
 put('networkBadge',historical?'receiptOnly':'badge');
 put('walletStatus',historical?'receiptNote':error??status);
 $('work').hidden=view==='proof'||view==='monitor';document.querySelector('[data-panel=proof]').hidden=view!=='proof';
 $('monitor').hidden=view!=='monitor'; if(view==='monitor')renderMonitor();
 $('member').hidden=creator;$('creator').hidden=!creator;
 $('memberActions').hidden=historical||!active;$('creatorActions').hidden=historical||!active;
 $('newSession').disabled=locked||!!state?.publicBeta||!state?.plan;
 put('lead',creator?'leadCreator':'leadMember');
 $('planMinimum').textContent=creator?fromAda(value('minAda')):ada(minimum);
 put('sub',creator?'planPreview':'membershipPreview');
 put('label',creator?'minimum':'yourStake');
 $('total').textContent=fromAda(creator?value('minAda'):amount);
 const preview=creator?[
  ['first',value('startIn')==null?'—':value('startIn')+' '+t('blocks')],
  ['length',value('periodBlocks')==null?'—':value('periodBlocks')+' '+t('blocks')],
  ['period',value('periods')??'—']
 ]:[['minimum',ada(minimum)],['payment',t('memberRole')],['stakeKey',t('creatorRole')]];
 if(!creator&&active)preview.push(['balance',ada(member?.current)]);
 list('facts',preview);
 put('note',creator?'eligibilityNote':state?.paused?'paused':own?(own.redeemed?'usedBenefit':'readyBenefit'):'memberNote');
 put('hint',historical?'receiptNote':finished?'closed':!terms?'noPlan':!meets?'below':'minimumNote');
 const m=$('member').querySelector('button.full'),c=$('creator').querySelector('button.full');
 m.disabled=locked||(!hosted&&!canJoin);
 c.disabled=locked||(!hosted&&(!canCreate||!['minAda','startIn','periodBlocks','periods'].every(x=>value(x)>0)));
 if(hosted){m.querySelector('[data-t]').textContent=t('proofJoin');c.querySelector('[data-t]').textContent=t('proofPlan');}
 for(const b of document.querySelectorAll('[data-action]')){
  const action=b.dataset.action;
  b.disabled=locked||!active||(state?.publicBeta&&action!=='exit')||(action==='exit'&&!BigInt(member?.current??0))||
   (action==='redeem'&&(!own||own.redeemed||state?.paused===true))||
   (action==='settings'&&!!state?.settings)||
   (['grant','rewards'].includes(action)&&(!terms||member?.payment!==terms.creator))||
   (action==='grant'&&(state?.paused||!/^addr_test1[0-9a-z]+$/.test($('memberAddress').value.trim())));
 }
 for(const tab of tabs){const on=tab.dataset.view===view;tab.classList.toggle('active',on);tab.setAttribute('aria-pressed',String(on));}
 $('notice').hidden=!receipt&&!error&&!locked;
 put('notice',error??(locked?'loading':receipt?.status==='included'?'successOther':receipt?'submitted':'loading'));
 $('receipt').hidden=!receipt;
 if(receipt&&hash(receipt.hash))$('receiptLink').href='https://preprod.cardanoscan.io/transaction/'+receipt.hash;
 if(draft)review();
}
function review(){
 const success=draft.kind==='success',old=draft.kind==='historical';
 const title=success?(draft.action==='join'?'successJoin':draft.action==='publish'?'successPlan':'successOther'):old?'historical':titles[draft.action]??draft.action;
 put('review',title);$('successMark').hidden=!success&&!old;
 put('reviewNote',old?'receiptNote':success?(draft.action==='join'?'eligibilityNote':'badge'):'unsigned');
 list('summary',success||old?[['block',draft.block]]:[['fee',ada(draft.fee)],['tx',draft.txHash]]);
 $('txDetails').hidden=success||old;
 $('txSummary').textContent=draft.summary??'';
 $('sign').hidden=success||old||hosted||!!state?.previewOnly;
 $('sign').disabled=locked;$('close').textContent=t(success||old?'done':'close');
}
async function refresh(){
 if(hosted)return;
 const token=++epoch;
 try{
  const data=await api('/api/state');if(token!==epoch)return;
  if(data.network!=='preprod')throw Error();
  state=data;periods('memberPeriod');periods('creatorPeriod');member=null;
  if(session.current){const w=await session.snapshot({allowEmpty:true});const m=await api('/api/member',{wallet:w,period:selected('memberPeriod')});
   if(token!==epoch)return;member=m;status=w.utxos.length?'connected':'connectedEmpty';
  }else status='noWallet';
 }catch{if(token!==epoch)return;member=null;status='offline';}
 render();
}
async function verifyExample(action){
 locked=true;error=null;render();
 try{
  const x=await api('/api/preprod-proof/'+action);
  if(x.status!=='included'||x.network!=='preprod'||x.action!==action||!hash(x.hash)||!Number.isSafeInteger(x.block)||x.block<1)throw Error();
  receipt={hash:x.hash,status:'included'};draft={kind:'historical',action,block:x.block};review();dialog.showModal();
 }catch{error='offline';}
 finally{locked=false;render();}
}
async function prepare(action){
 if(locked||!actions.includes(action))return;
 if(hosted){if(action==='publish'||action==='join')await verifyExample(action);return;}
 if(!session.current)return;
 locked=true;error=null;render();
 try{
  const wallet=await session.snapshot({allowEmpty:action==='exit'});
  const p=await api('/api/build',{action,wallet,period:selected(action==='grant'?'creatorPeriod':'memberPeriod'),
   memberAddress:$('memberAddress').value.trim(),amountAda:value('amountAda'),minAda:value('minAda'),
   startIn:value('startIn'),periodBlocks:value('periodBlocks'),periods:value('periods')});
  if(!hash(p.txHash)||p.action!==action)throw Error();
  draft=p;review();dialog.showModal();
 }catch(e){error=e.message||'offline';}
 finally{locked=false;render();}
}
let timer=null,tries=0;
function pollLater(){if(timer)clearTimeout(timer);if(++tries<=12)timer=setTimeout(()=>void check(),8000);}
async function check(){
 if(!receipt||hosted||receipt.status==='included')return;
 const {hash:tx,action}=receipt;
 try{
  const r=state?.publicBeta?await api('/api/receipt/'+tx):(await api('/api/receipts')).items.find(x=>x.txHash===tx);
  if(r?.status!=='included'||r.txHash!==tx||r.action!==action||!Number.isSafeInteger(r.block)||r.block<1){pollLater();return;}
  receipt={hash:tx,action,status:'included'};
  if(action==='join'||action==='publish'){draft={kind:'success',action,block:r.block};review();if(!dialog.open)dialog.showModal();}
  await refresh();
 }catch{pollLater();}
 finally{render();}
}
$('sign').onclick=async()=>{
 if(locked||hosted||!draft||draft.kind||state?.previewOnly!==false)return;
 const p=draft;locked=true;error=null;render();
 try{
  const witness=await session.sign(p.tx,{allowEmpty:p.action==='exit'});
  if(p!==draft)throw Error(t('cannotSign'));
  receipt={hash:p.txHash,action:p.action,status:'pending'};tries=0;
  const r=await api('/api/submit',{id:p.id,witness});
  if(r.txHash!==p.txHash)throw Error(t('unknown'));
  if(!r.sessionSaved)error='savedWarning';
  dialog.close();pollLater();
 }catch(e){error=e.message||'cannotSign';if(receipt?.hash===p.txHash){error='unknown';pollLater();}}
 finally{locked=false;render();}
};
$('checkReceipt').onclick=()=>void check();
$('close').onclick=()=>{if(!locked)dialog.close();};
dialog.addEventListener('cancel',e=>{if(locked)e.preventDefault()});
dialog.addEventListener('close',()=>{draft=null});
$('language').onclick=()=>{lang=lang==='en'?'zh':'en';try{localStorage.setItem('dyad-language',lang)}catch{}periods('memberPeriod');periods('creatorPeriod');render()};
tabs.forEach(b=>b.onclick=()=>{if(!locked){view=b.dataset.view;render();if(view==='monitor')void refreshMonitor();}});
$('member').onsubmit=e=>{e.preventDefault();void prepare('join')};
$('creator').onsubmit=e=>{e.preventDefault();void prepare('publish')};
for(const b of document.querySelectorAll('[data-action]'))b.onclick=()=>void prepare(b.dataset.action);
for(const i of document.querySelectorAll('input'))i.oninput=render;
$('memberPeriod').onchange=()=>void refresh();
$('newSession').onclick=async()=>{if(locked||!confirm(t('newConfirm')))return;locked=true;render();
 try{await api('/api/new-session',{});await refresh();}catch(e){error=e.message;}finally{locked=false;render();}};
$('walletPicker').onfocus=walletOptions;
$('connect').onclick=async()=>{if(locked)return;walletOptions();locked=true;error=null;render();
 try{await session.connect(window.cardano,$('walletPicker').value);if(!session.current)error='badWallet';await refresh();}finally{locked=false;render()}};
$('disconnect').onclick=()=>{session.disconnect();error=null;void refresh()};
const mark=document.createElement('div');mark.id='successMark';mark.className='success-mark';mark.hidden=true;mark.setAttribute('aria-hidden','true');
for(let i=0;i<2;i++)mark.append(document.createElement('span'));
const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS('http://www.w3.org/2000/svg','path');
svg.setAttribute('viewBox','0 0 36 36');path.setAttribute('d','m9 18 6 6 12-13');svg.append(path);mark.append(svg);dialog.prepend(mark);
let monitorData=null, monitorBusy=false, monitorError=false;
function renderMonitor(){
 const x=monitorData;
 $('monitorRefresh').disabled=monitorBusy;
 $('monitorBalance').textContent=x?ada(x.lovelace):'—';
 $('monitorStatus').textContent=x?t('monitorAt')+' '+new Intl.DateTimeFormat(document.documentElement.lang,{timeZone:'UTC',dateStyle:'short',timeStyle:'short'}).format(new Date(x.observedAt))+' UTC · '+t('block')+' #'+x.observedTipBlock:monitorError?t('monitorUnavailable'):t('loading');
}
async function refreshMonitor(){
 if(view!=='monitor'||monitorBusy||document.hidden)return;monitorBusy=true;renderMonitor();
 try{
  const x=await api('/api/stake-exchange');
  if(x.network!=='preprod'||x.status!=='verified'||x.addressCount!==2||!/^[0-9]{1,30}$/.test(x.lovelace)||!Number.isSafeInteger(x.observedTipBlock)||!Number.isFinite(Date.parse(x.observedAt)))throw Error();
  monitorData=x;monitorError=false;
 }catch{monitorData=null;monitorError=true;}
 finally{monitorBusy=false;renderMonitor();}
}
$('monitorRefresh').onclick=()=>void refreshMonitor();
document.addEventListener('visibilitychange',()=>void refreshMonitor());
setInterval(()=>void refreshMonitor(),60000);
walletOptions();periods('memberPeriod');periods('creatorPeriod');render();void refresh();
