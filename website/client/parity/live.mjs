import {discoverWallets,WalletSession,walletCoinValue} from '/wallet.mjs';
import {mergeWitness} from "/parity/merge-witness.mjs";
import {copy,language} from '/parity/live-i18n.mjs';

const $=id=>document.getElementById(id);
const hosted=document.documentElement.dataset.mode==='inspect';
const edge=document.documentElement.dataset.mode==='wallet-beta';
const session=new WalletSession();
const guided=edge&&!!$('guidedSteps');
const merchantCreation=guided&&/^\/v2\/merchant\/create\/?$/.test(location.pathname);
if(merchantCreation){
 document.body.classList.add('merchant-creation');
 $('flowSwitch').hidden=true;$('flowJoin').hidden=true;
 document.querySelector('a.brand').href='/v2/merchant';
 document.querySelector('a.brand span').textContent='Dyad';
}
let proposal=null;
const stored=(name,address)=>{try{return JSON.parse(localStorage.getItem("dyad-demo:"+name+":"+address)??sessionStorage.getItem("dyad-demo:"+name+":"+address)??"null")}catch{return null}};
const keep=(name,address,data)=>{try{localStorage.setItem("dyad-demo:"+name+":"+address,JSON.stringify(data))}catch{}};
function getProposal(){
 try{
  const f=location.hash.match(/^#plan=([A-Za-z0-9_-]{1,5000})$/);
  if(f)return JSON.parse(atob(f[1].replaceAll("-","+").replaceAll("_","/")));
 }catch{}
 return null;
}
proposal=merchantCreation?null:getProposal();
const syncRoleLayout=()=>document.body.classList.toggle('single-role-flow',Boolean(merchantCreation||proposal));
syncRoleLayout();
if(guided&&!merchantCreation)try{
 const saved=localStorage.getItem('dyad-last-plan');
 if(saved&&saved.length<=3300&&JSON.parse(saved)?.network==='preprod'){
  $('savedInvite').href=planLink(saved);$('savedInvite').hidden=false;
 }
}catch{}
let progress=null, exported=null;
function planLink(raw){
 return location.origin+location.pathname+'#plan='+btoa(raw).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
}
function usePlan(newPlan){
 const raw=JSON.stringify({network:"preprod",plan:newPlan.plan,planPolicyId:newPlan.planPolicyId});
 if(raw.length>3300)throw Error("Plan is too large.");
 proposal=JSON.parse(raw);
 try{localStorage.setItem("dyad-last-plan",raw)}catch{}
 const url=planLink(raw);
 if(guided&&!merchantCreation){$('savedInvite').href=url;$('savedInvite').hidden=false;}
 return url;
}

let managedRole=null, demoMemberAddress=null;
let lang='en',view=guided&&!proposal?'creator':'member',state=null,member=null,locked=false,draft=null,receipt=null,status='loading',error=null,epoch=0;
try{lang=language(localStorage.getItem('dyad-language')??(navigator.language.startsWith('zh')?'zh':'en'))}catch{}
const t=k=>copy(merchantCreation&&['introPublished','publishLead'].includes(k)?'merchantPublished':k,lang), put=(id,key)=>{$(id).textContent=t(key)};
const dialog=document.querySelector('dialog'), tabs=guided?[]:[...document.querySelectorAll('.tab')];
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const demoActive=()=>state?.demoRoom===true&&managedRole===view;
const actions=['consolidate','join','publish','exit','grant','redeem','register','delegate','settings','rewards'];
const titles={join:'previewStake',publish:'previewPlan'};
const pendingMember=()=>{const addr=session.current?.address;return !!addr&&stored('member-submitted',addr)?.status==='pending';};
let memberGate=null, memberManagement=false, enteringCard=null;
function addressParts(raw){
 const address=typeof raw==='string'?raw.toLowerCase():'';
 if(/^[02]0[a-f0-9]{112}$/.test(address))return {payment:address.slice(2,58),stake:address.startsWith('00')?address.slice(58):null};
 if(/^60[a-f0-9]{56}$/.test(address)||/^40[a-f0-9]{62,94}$/.test(address)&&address.length%2===0)return {payment:address.slice(2,58),stake:null};
 return null;
}
function memberAccountIssue(identity){
 const terms=proposal?.plan?.terms, parts=addressParts(identity?.changeAddress);
 if(!terms||!parts||!(/^[a-f0-9]{56}$/).test(terms.creator??'')||!(/^[a-f0-9]{56}$/).test(terms.stake??''))return 'switchUnverified';
 const originalStake=stored('creator-wallet-stake',proposal.planPolicyId);
 return parts.payment===terms.creator||parts.stake&&(parts.stake===terms.stake||parts.stake===originalStake)?'switchSame':null;
}
function memberMayJoin(){
 return !guided||!!session.current&&memberGate?.address===session.current.address&&
  memberGate.policy===proposal?.planPolicyId&&memberGate.issue===null;
}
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
 const headers={};
 if(body!==undefined)headers['content-type']='application/json';
 if(proposal&&path.startsWith('/api/wallet-beta/'))headers['X-Dyad-Plan']=JSON.stringify(proposal);
 const res=await fetch(path,{headers,...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)}),signal:AbortSignal.timeout(35000)});

 const data=await res.json();if(!res.ok)throw Object.assign(Error(data.error??t('offline')),{status:res.status,code:data.code,readStatus:data.status});return data;
}
const picker=$('walletPicker'),menu=document.createElement('div');
menu.id='walletMenu';
menu.innerHTML='<button type="button" id="walletToggle" aria-expanded="false" aria-controls="walletChoices"></button><div id="walletChoices" hidden></div>';
picker.before(menu);
const toggle=$('walletToggle'),walletList=$('walletChoices');
if(typeof walletList.showPopover==='function')walletList.setAttribute('popover','manual');
function closeMenu(){
 if(walletList.matches(':popover-open'))walletList.hidePopover();
 walletList.hidden=true;toggle.setAttribute('aria-expanded','false');
}
function syncMenu(){
 menu.hidden=picker.hidden;toggle.disabled=locked||picker.disabled;
 toggle.textContent=picker.selectedOptions[0]?.textContent||t('noExtension');
 toggle.setAttribute('aria-label',(lang==='zh'?'選擇錢包，':'Select wallet, ')+toggle.textContent);
 if(menu.hidden||toggle.disabled)closeMenu();
}
function openMenu(){
 walletOptions();
 walletList.replaceChildren(...Array.from(picker.options,opt=>{
  const b=document.createElement('button');
  b.type='button';b.textContent=opt.textContent;b.disabled=!opt.value;
  if(opt.selected)b.setAttribute('aria-current','true');
  b.onclick=()=>{picker.value=opt.value;closeMenu();syncMenu();toggle.focus()};
  return b;
 }));
 walletList.hidden=false;toggle.setAttribute('aria-expanded','true');
 if(typeof walletList.showPopover==='function'){
  const rect=toggle.getBoundingClientRect(),width=Math.min(Math.max(rect.width,260),innerWidth-24);
  const below=innerHeight-rect.bottom-12,above=rect.top-12,up=below<180&&above>below;
  Object.assign(walletList.style,{position:'fixed',inset:'auto',margin:'0',width:width+'px',maxWidth:'none',
    left:Math.max(12,Math.min(rect.left,innerWidth-width-12))+'px',top:up?'auto':rect.bottom+7+'px',
    bottom:up?innerHeight-rect.top+7+'px':'auto',maxHeight:Math.max(90,Math.min(310,up?above:below))+'px'});
  walletList.showPopover();
 }
 walletList.querySelector('[aria-current]')?.focus();
}
toggle.onclick=()=>walletList.hidden?openMenu():closeMenu();
menu.onkeydown=e=>{
 if(e.key==='Escape'&&!walletList.hidden){e.preventDefault();e.stopPropagation();closeMenu();toggle.focus();return}
 if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
 e.preventDefault();
 if(walletList.hidden)return openMenu();
 const items=[...walletList.children],i=items.indexOf(document.activeElement);
 items[e.key==='Home'?0:e.key==='End'?items.length-1:(i+(e.key==='ArrowUp'?-1:1)+items.length)%items.length]?.focus();
};
document.addEventListener('pointerdown',e=>{if(!menu.contains(e.target))closeMenu()});
window.addEventListener('resize',closeMenu);
document.addEventListener('scroll',e=>{if(!walletList.contains(e.target))closeMenu()},{capture:true,passive:true});
document.addEventListener('focusin',e=>{if(!menu.contains(e.target))closeMenu()});
function walletOptions(){
 const old=$('walletPicker').value;
 const choices=discoverWallets(window.cardano);
 $('walletPicker').replaceChildren(...choices.map(w=>new Option(choices.filter(c=>c.name===w.name).length>1?w.name+" · "+w.id:w.name,w.id,false,w.id===old)));
 if(!choices.length)$('walletPicker').append(new Option(t('noExtension'),''));syncMenu();
}
function selected(k){
 const el=$(k),n=Number(el.value);return Number.isInteger(n)&&n>=0?n:0;
}
function periods(id){
 const el=$(id),old=selected(id),n=Math.max(1,Math.min(12,state?.plan?.terms.periods??1));
 el.replaceChildren(...Array.from({length:n},(_,i)=>new Option(lang==='zh'?'第 '+(i+1)+' 期':'Period '+(i+1),String(i),false,i===old)));
}
const creatorFields=['projectName','minAda','startIn','periodBlocks','periods'];
let editingTerms=false,draftOwner=null;
function setNewStart(){
 const start=new Date(Date.now()+15*60_000);
 start.setMinutes(start.getMinutes()-start.getTimezoneOffset());
 $('startIn').value=start.toISOString().slice(0,16);
}
function saveTerms(){
 if(!draftOwner||session.current?.address!==draftOwner)return;
 keep('preprod-terms-v1',draftOwner,Object.fromEntries(creatorFields.map(id=>[id,$(id).value])));
}
function restoreTerms(){
 const owner=session.current?.address??null;
 if(draftOwner===owner)return;
 draftOwner=owner;editingTerms=false;
 for(const id of creatorFields)$(id).value=$(id).defaultValue;
 setNewStart();
 const saved=owner&&stored('preprod-terms-v1',owner);
 if(saved)for(const id of creatorFields){if(typeof saved[id]==='string')$(id).value=saved[id];}
}
function termsError(now=Date.now()){
 const start=new Date($('startIn').value).getTime();
 if(!Number.isFinite(start))return 'draftStartMissing';
 if(start<=now)return 'draftStartPast';
 if(start-now<15*20_000)return 'draftStartSoon';
 if(start-now>10000*20_000)return 'draftStartFar';
 if(!['minAda','periodBlocks','periods'].every(id=>value(id)>0)||value('minAda')>1000000)return 'draftTermsInvalid';
 return null;
}
let txPresentation=null,indexUnavailableFor=null,lastIntro=null;
const collapsedReceipts=new Set();
// The two resting poses are encoded in the geometry, including with reduced motion.
function halves(pose='waiting'){
 const svgNode=(name,attrs)=>{
  const node=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [key,value] of Object.entries(attrs))node.setAttribute(key,value);
  return node;
 };
 const svg=svgNode('svg',{xmlns:'http://www.w3.org/2000/svg',viewBox:'0 0 86 62',width:86,height:62,'aria-hidden':true});
 const offset=pose==='split'?6:0;
 for(const [side,x,color,sweep] of [['left',-offset,'#d4edb7',0],['right',offset,'#b5d9c6',1]]){
  const group=svgNode('g',{transform:'translate('+x+' 0)'});
  group.append(svgNode('path',{class:side,fill:color,d:'M43 0A31 31 0 0 '+sweep+' 43 62Z'}));
  svg.append(group);
 }
 if(pose!=='waiting')svg.append(svgNode('path',{class:'tick',d:'m34 31 6 6 12-13',fill:'none',stroke:'#153d2f','stroke-width':3,'stroke-linecap':'round','stroke-linejoin':'round'}));
 return svg;
}
function showResult(success,old){
 const freshJoin=guided&&success&&draft.action==='join'&&pane==='review'&&!historicalRead&&
  memberConfirmed(session.current?.address)&&hash(verifiedHash)&&verifiedHash===receipt.hash&&
  enteringCard===verifiedHash&&draft.block===receipt.block;
 const pose=success&&draft.action==='exit'?'rejoin':freshJoin?'split':success&&draft.action==='publish'?'merge':success||old?'still':'';
 const mark=$('successMark');
 mark.hidden=!pose;
 if(pose===mark.dataset.pose)return;
 mark.dataset.pose=pose;
 mark.replaceChildren(...(pose?[halves(pose)]:[]));
}
let stakeError=null,emptyAccount=false;
let foreground=null,queryFailed=false,queryMessage='';
let waitStarted=0,waitHandle,returnTimer,roleChange=false;
function waitDisplay(){
 const overlay=!$('queryWait').hidden?$('queryWait'):!$('txWait').hidden?$('txWait'):null;
 const live=overlay&&!dialog.open;
 if(!live){clearTimeout(waitHandle);waitStarted=0;}
 else if(!waitStarted){
  waitStarted=Date.now();
  waitHandle=setTimeout(waitDisplay,10020);
 }
 for(const id of ['foldQuery','collapseWait'])$(id).hidden=!live||Date.now()-waitStarted<10000;
 for(const node of document.querySelectorAll('main > :not(.tx-wait):not(dialog),body > header'))node.inert=!!live;
}
function paintQuery(){
 if(!guided)return;
 const show=foreground&&!foreground.folded&&!dialog.open&&!txPresentation;
 $('queryWait').hidden=!show;
 if(show||foreground?.folded)$('txWait').hidden=true;
 waitDisplay();paintBackground();
 put('queryTitle',foreground?.key??'loading');
 $('queryResult').textContent=foreground?.folded?t('checkingBackground'):queryFailed?t('queryUnavailable'):queryMessage&&!receipt&&!error?t(queryMessage):'';
 $('retryQuery').hidden=!!foreground||(!queryFailed&&!(view==='creator'&&session.current&&!progress&&!locked)&&!(pane==='review'&&priorMember()&&verifiedHash!==receipt.hash));
}
async function foregroundRead(run,key='loading',manual=false){
 if(!started)return;if(!guided)return run();
 const task={key,folded:false};
 foreground=task;queryMessage='';
 paintQuery();
 try{await run();}
 finally{
  if(foreground===task){
   const focus=$('queryWait').contains(document.activeElement);
   foreground=null;
   if(manual&&!queryFailed&&!error&&!indexUnavailableFor&&!receipt)queryMessage='queryDone';
   render();
   if(focus&&!dialog.open)($('walletStatus').hidden?$('phaseIntro'):$('walletStatus')).focus();
  }
 }
}
function foldQuery(){
 if(!foreground)return;
 foreground.folded=true;
 $('queryResult').hidden=false;
 if(receipt?.status==='pending')collapsedReceipts.add(receipt.hash);
 paintQuery();
 $('queryResult').focus();
}
$('foldQuery')?.addEventListener('click',foldQuery);
$('retryQuery')?.addEventListener('click',()=>void foregroundRead(async()=>{
 if(guided&&view==='creator'&&session.current&&emptyAccount){
  const active=session.current;
  try{
   const snapshot=await session.snapshot({allowEmpty:true});
   if(active!==session.current)return;
   emptyAccount=!snapshot.utxos.length;
   if(!emptyAccount&&error==='fundingHelp')error=null;
  }catch{error='badWallet';}
 }
 await refresh();
},'loading',true));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&guided&&!dialog.open){if(!$('queryWait').hidden)foldQuery();else if(!$('txWait').hidden)$('collapseWait').click()}});
function intro(key,scene){
 const el=$('phaseIntro');
 if(!el)return;
 el.hidden=!key;
 if(!key)return;
 const label=t(key);
 if($('phaseText').textContent!==label)$('phaseText').textContent=label;
 el.dataset.stage=scene;
 if(lastIntro!==key){
  el.dataset.enter='false';
  requestAnimationFrame(()=>{if(lastIntro===key)el.dataset.enter='true';});
  lastIntro=key;
 }
}
function renderWait(){
 if(!$('txWait'))return;
 const pending=receipt?.status==='pending';
 const walletPhase=txPresentation==='wallet'||txPresentation==='assembly';
 const active=txPresentation==='send'||(pending&&!walletPhase);
 const key=txPresentation==='send'?'waitingSend':'waitingChain';
 const detail=txPresentation==='send'?'sendNext':
  indexUnavailableFor===receipt?.hash?'indexingNext':error==='submitUnknown'?'submitUnknown':'chainNext';
 if(guided&&active)$('txWait').dataset.stage=txPresentation==='send'?'send':'chain';
 $('txWait').hidden=!active||!receipt||collapsedReceipts.has(receipt.hash)||dialog.open;
 put('txWaitTitle',key);
 put('txWaitDetail',detail);
 $('notice').dataset.tone=active||walletPhase?'waiting':receipt?.status==='included'&&!error?'success':'normal';
 if(pending&&(!error||indexUnavailableFor===receipt?.hash))put('notice',detail);
 if(guided&&locked&&!error&&!pending){$('notice').hidden=true;$('notice').textContent='';}
 paintQuery();
}
function memberConfirmed(ownerAddr){
 return view==='member'&&memberMayJoin()&&receipt?.status==='included'&&receipt.action==='join'&&receipt.owner===ownerAddr&&receipt.planPolicyId===proposal?.planPolicyId;
}
// Navigation belongs to the visitor. Chain reads only update the evidence for each gate.
let pane=proposal?'switch':'connect', verifiedHash=null, historicalRead=false;
const creatorPath=['connect','register','delegate','settings','publish','published'];
// Preserve the old publication and invitation before switching the active draft.
let repeatExit=null,cleanupState='',restartGuide=false,audit=null;
const policyReceipt=(addr,policy)=>stored('member-policy',addr+':'+policy);
const savedPolicy=(addr,policy)=>policyReceipt(addr,policy)??[stored('member-submitted',addr)].find(r=>r?.planPolicyId===policy&&r.status==='included');
const blockedByReceipt=addr=>receipt?.status==='pending'||stored('pending',addr)?.status==='pending'||pendingMember();
function verifiedExit(){
 return priorMember()&&receipt.action==='exit'&&verifiedHash===receipt.hash&&memberMayJoin();
}
let catalog=null;
const cleanName=x=>typeof x==='string'?x.trim().slice(0,60):'';
const projectLabel=tx=>cleanName(stored('project-name',tx));
function projectList(){
 const active=session.current,holder=$('projects');
 holder.hidden=merchantCreation||!active||view!=='creator';
 if(holder.hidden){catalog=null;holder.open=false;$('projectRows').replaceChildren();return}
 if(catalog?.active!==active)catalog={active,items:new Map(),status:'',running:false};
 const book=catalog,addr=active.address;
 const saved=stored('archive',addr);
 const rows=new Map(book.items);
 for(const rec of [...(Array.isArray(saved)?saved:[]),...(exported?.owner===addr?[{network:'preprod',plan:exported.plan,planPolicyId:exported.policy}]:[])]){
  const tx=rec?.plan?.publicationTxHash;
  if(hash(tx)&&rec.plan.terms?.creator===addressParts(addr)?.payment&&/^[a-f0-9]{56}$/.test(rec.planPolicyId))
   rows.set(tx,{tx,policy:rec.planPolicyId,minimum:rec.plan.terms.minimum,periods:rec.plan.terms.periods,invite:planLink(JSON.stringify(rec))});
 }
 $('projectCount').textContent=rows.size?'· '+rows.size:'';
 $('projectStatus').textContent=book.status?t(book.status):'';
 $('scanProjects').disabled=book.running;
 const list=$('projectRows');
 const signature=lang+addr+JSON.stringify([...rows.values()]);
 if(signature===list.dataset.key&&list.children.length===rows.size)return;
 list.dataset.key=signature;list.replaceChildren();
 for(const item of [...rows.values()].reverse()){
  const row=document.createElement('section'),line=document.createElement('div'),input=document.createElement('input'),save=document.createElement('button'),info=document.createElement('small');
  input.maxLength=60;input.placeholder='Studio Access · '+item.policy.slice(0,8);
  input.value=projectLabel(item.tx);input.setAttribute('aria-label',t('projectName')+' '+item.policy.slice(0,8));
  save.type='button';save.className='secondary';save.textContent=t('saveName');
  input.oninput=()=>save.textContent=t('saveName');
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();save.click()}};
  save.onclick=()=>{
   if(session.current!==active||view!=='creator')return;
   const name=cleanName(input.value);keep('project-name',item.tx,name);
   save.textContent=t(projectLabel(item.tx)===name?'nameSaved':'nameFailed');
   render();
  };
  line.append(input,save);
  info.textContent=[t(item.invite?'savedPlan':'foundPlan'),item.policy.slice(0,10)+'…',ada(item.minimum),t('publishPeriods')+' '+item.periods].join(' · ');
  row.append(line,info);
  for(const [key,url] of [['projectTx','https://preprod.cardanoscan.io/transaction/'+item.tx],['openInvite',item.invite]]){
   if(!url)continue;
   const link=document.createElement('a');link.href=url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=t(key)+' ↗';row.append(link);
  }
  list.append(row);
 }
}
async function scanProjects(){
 const book=catalog;
 if(!book||book.running||view!=='creator'||session.current!==book.active)return;
 book.running=true;book.status='scanning';projectList();
 try{
  const {api:provider,address}=book.active;
  const valid=async()=>await provider.getNetworkId()===0&&(await provider.getChangeAddress()).toLowerCase()===address;
  if(!await valid())throw Error();
  let used=[],limited=false;
  try{used=await provider.getUsedAddresses();if(!Array.isArray(used))throw Error()}catch{used=[];limited=true}
  const keys=[...new Set([address,...used].map(x=>addressParts(x)?.payment).filter(Boolean))];
  if(!keys.length||!await valid())throw Error();
  for(let i=0;i<keys.length;i+=25){
   for(let offset=0;;offset+=16){
    if(book!==catalog||book.active!==session.current)return;
    const page=await api('/api/creator-projects',{keys:keys.slice(i,i+25),offset});
    if(!Array.isArray(page.items)||book!==catalog||session.current!==book.active||!await valid())throw Error();
    for(const x of page.items)if(hash(x.tx)&&keys.includes(x.creator)&&/^[a-f0-9]{56}$/.test(x.policy))book.items.set(x.tx,x);
    if(!page.more)break;
    projectList();
   }
  }
  book.status=limited?'currentKey':book.items.size||$('projectRows').children.length?'':'emptyScan';
 }catch{book.status='partialScan'}
 finally{book.running=false;if(book===catalog)projectList()}
}
$('projects')?.addEventListener('toggle',()=>{if($('projects').open)void scanProjects()});
$('scanProjects')?.addEventListener('click',scanProjects);

function renderReuse(){
 const addr=session.current?.address,creating=view==='creator',busy=locked||!!foreground||blockedByReceipt(addr);
 const known=creating&&addr&&exported?.owner===addr;
 const closed=known&&exported.closed;
 const inPlan=creating&&addr&&['publish','published'].includes(pane);
 const history=addr&&stored('archive',addr);
 const archived=Array.isArray(history)?history:[];
 $('planReuse').hidden=!inPlan||!known&&!archived.length;
 $('anotherPlan').hidden=$('reuseNote').hidden=!known;
 $('anotherPlan').disabled=!!busy||!progress?.settingsConfirmed||!progress?.delegated;
 $('planArchive').hidden=merchantCreation||!archived.length;
 if(inPlan){
  const list=$('pastPlans'),key=lang+addr+archived.map(a=>a?.planPolicyId).join();
  if(list.dataset.key!==key){
   list.replaceChildren();
   for(const item of archived){
    if(!hash(item?.plan?.publicationTxHash)||typeof item.planPolicyId!=='string')continue;
    const a=document.createElement('a');
    a.href=planLink(JSON.stringify(item));
    a.textContent=t('openInvite')+' · '+item.planPolicyId.slice(0,10)+'…';
    list.append(a);
   }
   list.dataset.key=key;
  }
  if(closed){
   put('creatorStep','closedOld');$('manualNext').hidden=true;
   $('phaseIntro').hidden=true;$('creatorManagement').hidden=false;
   $('memberInvite').hidden=true;
   $('creatorSuccess').hidden=true;
   $('notice').hidden=true;
  }else $('memberInvite').hidden=false;
  if(error==='archiveFailed'||error==='receiptChanged')put('reuseNote',error);
 }
 $('auditCreator').disabled=!!busy;
 $('auditReport').textContent=audit&&audit.owner===addr?(audit.failed?t('checkFailed'):[
  audit.registered?t('regConfirmed'):'—',audit.delegated?t('delegatedOk'):'—',
  t('rewardBalance')+' '+(audit.rewardLovelace==null?'—':ada(audit.rewardLovelace)),t('auditWarning')].join(' · ')):'';
 if(creating&&pane==='settings'&&progress?.settingsConfirmed&&!known&&!busy)put('phaseText','reusedRules');
 if(restartGuide&&pane==='connect'&&!addr&&!error)put('phaseText','switchBack');
 const exited=verifiedExit()&&['history','manage'].includes(pane);
 $('repeatMember').hidden=!exited;
 $('reviewFunds').hidden=creating||busy||!(exited&&cleanupState==='occupied'||pane==='review'&&error==='occupied');
 $('again').disabled=$('cleanup').disabled=!!busy;
 if(exited){
  const ended=state?.canJoin===false&&Number.isSafeInteger(state.observedAtBlock)&&state.observedAtBlock>=state.lastOpeningBlock;
  put('repeatHint',ended?'closedOld':state?.canJoin?'rejoinHelp':'checkFailed');
  $('rejoin').hidden=ended;
  put('rejoin',state?.canJoin?'rejoin':'retryOpen');
  for(const id of ['rejoin','startOver','checkCleanup','endSession'])$(id).disabled=!!busy;
  $('cleanupReport').textContent=cleanupState?t(cleanupState):'';
  $('endSession').hidden=cleanupState!=='cleaned';
 }
}
$('anotherPlan').onclick=()=>{
 const addr=session.current?.address;
 if(!addr||view!=='creator'||!['publish','published'].includes(pane)||locked||foreground||dialog.open||blockedByReceipt(addr)||!progress?.settingsConfirmed||!progress.delegated||exported?.owner!==addr)return;
 const active=stored('plan',addr);
 if(!active||active.publicationTxHash!==exported.plan.publicationTxHash){error='receiptChanged';render();return}
 try{
  const archive=stored('archive',addr)??[];
  const item={network:'preprod',plan:exported.plan,planPolicyId:exported.policy};
  if(!archive.some(x=>x.planPolicyId===item.planPolicyId))archive.unshift(item);
  localStorage.setItem('dyad-demo:archive:'+addr,JSON.stringify(archive));
  localStorage.removeItem('dyad-demo:plan:'+addr);
 }catch{error='archiveFailed';render();return}
 ++epoch;clearTimeout(timer);timer=null;tries=0;receipt=null;exported=null;proposal=null;draft=null;error=null;funding=null;audit=null;
 $('creatorManagement').open=false;
 $('projectName').value='';setNewStart();editingTerms=true;saveTerms();moveTo('publish');$('minAda').focus();
};
$('auditCreator').onclick=()=>void foregroundRead(async()=>{
 const owner=session.current?.address;
 if(!owner||view!=='creator'||blockedByReceipt(owner)||locked)return;
 try{
  const wallet=await session.snapshot({identityOnly:true});
  const x=await api('/api/demo-creator',{action:'progress',wallet,cleanup:true,settings:stored('settings',owner)});
  if(x.network!=='preprod'||wallet.changeAddress!==owner)throw Error();
  audit={...x,owner};
 }catch{audit={owner,failed:true}}
});
function resetMemberUI(){repeatExit=null;cleanupState='';audit=null}
function restartExperience(){
 if(locked||foreground||!verifiedExit()||blockedByReceipt(session.current.address))return;
 ++epoch;clearTimeout(timer);timer=null;clearTimeout(returnTimer);if(dialog.open)dialog.close();
 session.disconnect();restoreTerms();resetMemberUI();memberGate=null;memberManagement=false;enteringCard=null;
 proposal=null;history.replaceState(null,'',location.pathname);
 state=null;progress=null;exported=null;receipt=null;verifiedHash=null;historicalRead=false;roleChange=false;error=null;draft=null;funding=null;
 view='creator';pane='connect';restartGuide=true;tries=0;status='noWallet';
 render();$('walletStart').querySelector('h1').tabIndex=-1;$('walletStart').querySelector('h1').focus();
 void foregroundRead(refresh);
}
async function afterExit(joinAgain){
 if(locked||foreground||!verifiedExit()||blockedByReceipt(session.current.address))return;
 const addr=session.current.address,tx=receipt.hash,policy=proposal.planPolicyId;
 if(dialog.open)dialog.close();
 cleanupState='';
 await foregroundRead(async()=>{
  try{
   const wallet=await session.snapshot({identityOnly:true});
   const result=await api('/api/wallet-beta/unsigned',{action:'position',wallet});
   if(result.network!=='preprod'||result.policy!==policy||typeof result.occupied!=='boolean')throw Error();
   if(joinAgain){
    const status=await api('/api/wallet-beta/status');
    if(status.network!=='preprod'||status.policy!==policy)throw Error();
    if(session.current?.address===addr&&proposal?.planPolicyId===policy)state=status;
   }
   if(!verifiedExit()||receipt.hash!==tx||proposal.planPolicyId!==policy||wallet.changeAddress!==addr||session.current?.address!==addr||blockedByReceipt(addr))return;
   if(savedPolicy(addr,policy)?.hash!==tx){cleanupState='receiptChanged';return}
   if(result.occupied){cleanupState='occupied';return}
   if(!joinAgain){cleanupState='cleaned';return}
   if(!state?.canJoin||state.policy!==policy){cleanupState=state?.observedAtBlock>=state?.lastOpeningBlock?'closedOld':'checkFailed';return}
   repeatExit=tx;cleanupState='';draft=null;error=null;enteringCard=null;
   if(BigInt(state.minimumLovelace)>BigInt(value('amountAda')||0)*1000000n)$('amountAda').value=String((BigInt(state.minimumLovelace)+999999n)/1000000n);
   moveTo('amount');
  }catch{cleanupState='checkFailed'}
 });
 if(pane==='amount')$('amountAda').focus();else if(!$('repeatMember').hidden){$('cleanupReport').tabIndex=-1;$('cleanupReport').focus()}
}
$('reviewFunds').onclick=()=>{
 if(locked||foreground||!memberMayJoin()||!session.current||blockedByReceipt(session.current.address)||$('reviewFunds').hidden)return;
 if(verifiedExit())repeatExit=receipt.hash;
 error=null;cleanupState='';moveTo('manage');
};
$('again').onclick=$('startOver').onclick=restartExperience;
$('rejoin').onclick=()=>void afterExit(true);
$('cleanup').onclick=$('checkCleanup').onclick=()=>void afterExit(false);
$('endSession').onclick=()=>{
 if(!verifiedExit()||locked||foreground||cleanupState!=='cleaned'||blockedByReceipt(session.current.address))return;
 session.disconnect();resetMemberUI();memberGate=null;draft=null;clearTimeout(timer);timer=null;location.replace('/');
};

function priorMember(){
 if(receipt?.action==='exit'&&repeatExit===receipt.hash&&verifiedHash===receipt.hash)return false;
 return view==='member'&&receipt?.memberSubmission&&receipt.owner===session.current?.address&&
  receipt.planPolicyId===proposal?.planPolicyId&&receipt.status==='included'&&['join','exit'].includes(receipt.action);
}
function nextPane(){
 if(locked||foreground||dialog.open||!session.current||receipt?.status==='pending'||pendingMember())return null;
 if(view==='creator'&&['connect','register','delegate'].includes(pane)){
  if(!progress||emptyAccount&&!(pane==='delegate'?progress.delegated:progress.registered))return null;
  if(receipt?.owner===session.current.address&&receipt.status==='included'&&
   (receipt.action==='register'&&!progress.registered||receipt.action==='delegate'&&!progress.delegated))return null;
 }
 if(view==='creator'){
  const gates={connect:!!progress,register:progress?.registered===true,delegate:progress?.delegated===true,
   settings:progress?.settingsConfirmed===true,publish:!exported?.closed&&exported?.owner===session.current.address};
  return gates[pane]?creatorPath[creatorPath.indexOf(pane)+1]:null;
 }
 if(!memberMayJoin())return null;
 if(pane==='switch')return priorMember()?'history':'amount';
 if(pane==='amount'&&!$('member').querySelector('button.full').disabled)return 'review';
 if(pane==='review'&&priorMember()&&verifiedHash===receipt.hash)return 'history';
 return null;
}
function moveTo(target){
 pane=target;render();
 if(target==='publish'&&!exported&&session.current&&!stored('plan',session.current.address))void foregroundRead(async()=>{
  const active=session.current;
  try{
   const wallet=await session.snapshot({allowEmpty:true});
   const c=await api('/api/demo-creator',{action:'funding',wallet});
   if(active===session.current&&pane==='publish'&&c.network==='preprod'&&['split','low','manual'].includes(c.funding)&&/^addr_test1[a-z0-9]+$/.test(c.address)&&/^\d+$/.test(c.eligible))funding={...c,owner:active.address};
  }catch{if(active===session.current&&pane==='publish')error='fundCheckRetry'}
 });

 (target==='published'?$('publishTitle'):$('phaseIntro')).focus();
}
function allowsAction(action){
 if(merchantCreation&&['join','exit','redeem'].includes(action))return false;
 if(!guided)return true;
 if(locked||foreground||receipt?.status==='pending'||dialog.open||!session.current)return false;
 if(action==='join')return pane==='review'&&!priorMember()&&!$('member').querySelector('button.full').disabled;
 if(action==='exit')return !document.querySelector('[data-action=exit]').closest('[hidden]')&&['history','manage'].includes(pane)&&memberMayJoin()&&!pendingMember()&&!(priorMember()&&receipt.action==='exit');
 if(action==='publish')return pane==='publish'&&!editingTerms&&!$('creator').querySelector('button.full').disabled;
 if(!['register','delegate','settings'].includes(action)||pane!==action)return false;
 const button=document.querySelector('[data-action="'+action+'"]');
 return !button.disabled&&!button.hidden;
}
function renderPane({step,active,m,c,ownerAddr}){
 const creator=view==='creator', opening=pane==='connect'||pane==='switch';
 const waiting=receipt?.status==='pending', prior=priorMember(), verified=prior&&verifiedHash===receipt.hash;
 const history=pane==='history'||pane==='manage', published=exported?.owner===ownerAddr&&!!ownerAddr;
 const ready=nextPane();
 const settling=creator&&receipt?.owner===ownerAddr&&receipt?.status==='included'&&receipt.action===pane&&!ready&&pane!=='published';
 $('guidedSteps').dataset.pane=pane;
 $('work').hidden=opening;
 $('memberSwitch').hidden=pane!=='switch';
 $('connect').hidden=!opening||active&&(creator||memberMayJoin());
 $('walletPicker').hidden=$('connect').hidden;
 $('manualNext').hidden=['published','history','manage'].includes(pane)||opening&&!active;
 $('manualNext').disabled=!ready;
 $('manualNext').textContent=t('nextStep');
 $('manualStatus').textContent=ready&&pane!=='amount'?t('alreadyDone'):'';
 $('resume').hidden=merchantCreation||pane!=='connect'||active;
 $('creatorManagement').hidden=pane!=='published';
 $('creatorSuccess').hidden=pane!=='published'||!published;
 $('goMember').disabled=locked||!!foreground||waiting||!published;
 const editing=pane==='settings'&&step==='settings'||pane==='publish'&&step==='publish'&&editingTerms;
 const reviewing=pane==='publish'&&step==='publish'&&!editingTerms;
 $('dateTerms').hidden=!editing;
 $('creatorReview').hidden=!reviewing;
 $('creatorDraftActions').hidden=!editing&&!reviewing;
 $('creatorDraftHint').hidden=!editing&&!reviewing;
 $('creatorStepNote').hidden=!editing&&!reviewing;
 $('creatorStep').hidden=pane==='published';
 const heading={register:'register',delegate:'delegate',settings:'stepSettings',publish:'stepPublish'};
 if(heading[pane])put('creatorStep',heading[pane]);
 $('creatorActions').hidden=!active||!['register','delegate','settings','publish'].includes(pane);
 $('manifestExport').hidden ||= pane!=='publish';
 for(const action of ['register','delegate','settings']){
  const b=document.querySelector('[data-action="'+action+'"]');
  b.hidden ||= settling||pane!==action||!!ready||waiting||published||!!progress?.[action==='register'?'registered':action==='delegate'?'delegated':'settingsConfirmed'];
  b.disabled ||= b.hidden||!!foreground;
 }
 c.hidden=!reviewing||settling;c.disabled ||= c.hidden||waiting||!!foreground;
 $('memberInputs').hidden=pane!=='amount'||prior;
 $('memberActions').hidden=prior&&!verified||!history||!active||!memberMayJoin()||prior&&receipt.action==='exit';
 $('planInvite').hidden=false;
 $('manageExisting').hidden=pane!=='amount'||!memberMayJoin();
 $('backAmount').hidden=pane!=='review'||prior||waiting;
 $('backAmount').disabled=locked||!!foreground;
 m.hidden=pane!=='review'||prior||waiting;
 if(pane!=='amount')m.disabled ||= m.hidden||!!foreground;
 $('hint').hidden=history||prior;
 $('memberTitle').textContent=t(history?'manageMembership':pane==='review'?'previewStake':'stake');
 $('historyInfo').hidden=!history&&!prior;
 $('historyInfo').textContent=t(prior?(verified?(receipt.action==='exit'?'pastExit':'pastJoin'):'unconfirmedHistory'):'manageNote');
 $('memberUnlocked').hidden=!(history&&verified&&memberConfirmed(ownerAddr));
 $('memberUnlocked').dataset.enter=String(!$('memberUnlocked').hidden&&enteringCard===receipt.hash);
 if(!$('memberUnlocked').hidden)$('memberUnlocked').querySelector('h3').textContent=t(historicalRead?'historical':'cardUnlocked');
 $('receipt').hidden=!receipt||(!waiting&&opening);
 if(!error&&!waiting&&receipt&&opening)$('notice').hidden=true;
 if(prior&&!verified&&!error)$('notice').hidden=true;
 if(prior&&!verified&&pane==='switch')$('manualStatus').textContent=t('connected');
 if(creator){
  const q=published?exported.plan.terms:null;
  const details=editing||reviewing||!!q&&['settings','publish','published'].includes(pane);
  document.querySelector('.plan-price').hidden=!details;
  document.querySelector('#draft > aside').hidden=!details;
  $('draft').classList.toggle('single-pane',!details);
  if(q){
   $('planMinimum').textContent=$('total').textContent=ada(q.minimum);
   list('facts',[['first','#'+q.firstHeight],['length',q.periodBlocks+' '+t('blocks')],['period',q.periods]]);
   put('note','introPublished');
  }
 }else{
  document.querySelector('.plan-price').hidden=false;
  document.querySelector('#draft > aside').hidden=false;
  $('draft').classList.remove('single-pane');
  if(history||prior){put('label','minimum');$('total').textContent=$('planMinimum').textContent;put('note','manageNote');}
 }
 if(!waiting){
  const scene={connect:['introOpen','connect'],register:['introRegister','register'],delegate:['introDelegate','delegate'],
   settings:['introSettings','rules'],publish:editing?['introSettings','rules']:['introPublish','publish'],
   published:['introPublished','published'],switch:['introSwitch','switch'],amount:['introJoin','amount'],
   review:['splitReview','preview'],manage:['manageNote','exit'],history:['manageNote','chain']}[pane];
  if(verified&&history&&receipt.action==='join')intro(historicalRead?'pastJoin':'introUnlocked',historicalRead?'chain':'unlock');
  else if(prior&&!opening)intro(verified?(receipt.action==='exit'?'pastExit':'pastJoin'):'unconfirmedHistory','chain');
  else if(settling)intro('stepUnavailable','chain');
  else if(ready&&creator&&pane!=='connect')intro(pane==='publish'?'introPublished':'confirmedStep',pane==='publish'?'published':scene[1]);
  else intro(...scene);
 }
 if(!ready&&!opening&&!history&&pane!=='published'&&(waiting||!c.hidden||!m.hidden||editing||document.querySelector('#creatorActions [data-action]:not([hidden])'))) $('manualNext').hidden=true;

 if(pane==='switch'&&ready)$('manualStatus').textContent=t('connected');
 if(!active&&!opening&&!locked){$('connect').hidden=false;$('walletPicker').hidden=false;}
 if(creator&&active&&!['connect','register','delegate'].includes(pane)&&!progress&&!foreground)intro('stepUnavailable','chain');
 const showPublished=pane==='published'&&published;
 const introBox=$('phaseIntro');
 if(showPublished){
  introBox.hidden=true;
  document.querySelector('.plan-banner').hidden=true;
  document.querySelector('#draft > aside').hidden=true;
  $('draft').classList.add('single-pane','publish-pane');
 }else{
  document.querySelector('.plan-banner').hidden=false;
  $('draft').classList.remove('publish-pane');
 }
}
async function verifyHistory(token){
 if(!priorMember()||verifiedHash===receipt.hash||!hash(receipt.hash))return;
 const saved=receipt;
 historicalRead=true;
 try{
  const r=await api('/api/demo-receipt/'+saved.hash);
  if(token!==epoch||saved!==receipt)return;
  if(r.network==='preprod'&&r.status==='included'&&r.txHash===saved.hash&&Number.isSafeInteger(r.block)&&r.block>0&&saved.block===r.block)verifiedHash=saved.hash;
 }catch{/* A saved receipt alone cannot establish inclusion. */}
}
// Keep a single status and a single primary action in the current card.
function focusStep(){
 const opening=view==='creator'&&pane==='connect';
 $('walletStatus').hidden=false;$('queryResult').hidden=false;

 const stake=view==='creator'&&['register','delegate'].includes(pane);
 const compact=opening||stake;
 const shell=document.querySelector('main.shell');
 const wallet=document.querySelector('.wallet-bar');
 if(!opening&&wallet.parentElement===$('walletStart'))$('walletStart').after(wallet);
 const active=!!session.current;
 const pending=receipt?.status==='pending';
 const next=$('manualNext'), retry=$('retryQuery'), check=$('checkReceipt');
 const info=$('phaseIntro'), controls=$('manualControls');
 const caption=$('stepCaption');
 shell.classList.toggle('account-flow',compact);
 $('walletStart').hidden=!opening;
 caption.hidden=!stake;
 check.hidden=false;
 $('manualStatus').hidden=compact;
 wallet.querySelector('h2').hidden=compact;
 put('retryQuery','retryQuery');
 retry.disabled=!!foreground||locked;
 if(!compact){
  if(info.parentElement!==shell&&!['settings','publish'].includes(pane)){
   $('stepHome').before($('queryResult'),retry,info);
   $('controlHome').after(controls);
   shell.append($('notice'),$('receipt'));
  }
  if(active)put('walletStatus','connected');
  if(view==='creator'&&receipt?.status==='included'&&!error)$('notice').hidden=true;
  if(view==='creator'&&receipt?.status==='included'&&nextPane())check.hidden=true;
  if(view==='creator'&&receipt?.status==='included'&&receipt.action!==pane&&pane!=='published')$('receipt').hidden=true;
  if(view==='creator'&&nextPane())$('manualStatus').hidden=true;
  if(pane==='switch'&&$('switchFeedback').textContent)info.hidden=true;
  return;
 }
 const host=opening?$('walletStart'):$('creator');
 if(info.parentElement!==host){
  host.querySelector(opening?'h1':'h2').after(info);
  host.append($('queryResult'),$('notice'),retry,controls,$('receipt'));
 }
 if(stake){
  document.querySelector('.plan-banner').hidden=true;
  $('creatorStepNote').hidden=true;
  put('stepCaption',pane==='register'?'stepRegister':'stepDelegate');
 }
 if(opening&&wallet.parentElement!==host)host.insertBefore(wallet,$('queryResult'));
 $('walletStatus').hidden=opening;
 if(active)put('walletStatus','connected');
 const prior=receipt?.owner===session.current?.address&&receipt?.status==='included'&&['register','delegate'].includes(receipt?.action);
 const complete=stake&&(pane==='register'?progress?.registered:progress?.delegated);
 const settling=prior&&!progress?.[receipt.action==='register'?'registered':'delegated'];
 const funding=active&&emptyAccount&&!pending&&!settling&&!!progress&&!(opening?progress.registered:complete);
 const failed=active&&!progress&&!pending;
 const needRead=failed||settling||funding;
 const unsupported=failed&&stakeError==='stakeUnsupported';
 const action=stake?document.querySelector('[data-action="'+pane+'"]'):null;
 const busy=!!foreground||locked;
 $('receipt').hidden=!pending&&!(prior&&(settling||receipt.action===pane));
 check.hidden=!pending;
 check.disabled=busy;
 retry.hidden=!needRead||unsupported||pending;
 if(!retry.hidden)put('retryQuery',funding?'stakeBalance':'readAgain');
 next.hidden=!nextPane()||needRead||pending;
 next.disabled=next.hidden||busy;
 if(action){
  action.hidden ||= needRead||pending;
  action.disabled ||= action.hidden;
  if(pane==='register')action.textContent=t('stakePreview');
 }
 $('queryResult').hidden=!foreground?.folded;
 $('notice').hidden=!pending;
 if(pending){
  info.hidden=true;
  if(stake)put('creatorStep','waitingStake');
  if(opening)putStart('waitingStake');
  return;
 }
 let message;
 if(settling)message='stakeDelay';
 else if(failed)message=stakeError??'stakeMissing';
 else if(funding)message='stakeFund';
 else if(error&&error!=='stepUnavailable')message=error;
 else if(opening)message=active?'startReady':'startHelp';
 else if(complete)message=pane==='register'?'completedStake':'delegateHelp';
 else message=pane==='register'?'stakeSetup':'introDelegate';
 if(busy&&!dialog.open&&failed)message='stakeProgress';
 if(opening)putStart(failed||settling?'checkStake':active?'connected':'startCreator');
 else put('creatorStep',failed||settling?'checkStake':pane==='register'?(complete?'stakeReady':'newStake'):(complete?'delegateReady':'delegate'));
 info.hidden=false;
 $('phaseText').textContent=t(message);

 function putStart(key){host.querySelector('h1').textContent=t(key)}
}
function organizeStep(){
 const shell=document.querySelector('main.shell'), wallet=document.querySelector('.wallet-bar');
 const intro=$('phaseIntro'), controls=$('manualControls'), switching=pane==='switch';
 const form=['settings','publish'].includes(pane);
 const wrap=$('memberSwitch'), pending=receipt?.status==='pending';
 shell.classList.toggle('role-change',switching);
 shell.classList.toggle('terms-flow',form);
 if(switching){
  put('switchHeading',roleChange?'creatorToMember':'directMember');
  wrap.querySelector('[data-t=switchGuidance]').textContent=t(roleChange?'roleHelp':'directHelp');
  if(wallet.parentElement!==wrap)wrap.append(wallet,controls);
  intro.hidden=true;
  $('manualStatus').hidden=true;
  if(!memberMayJoin())put('connect','subscriber');
  $('walletStatus').hidden=!session.current&&!error||!!memberGate?.issue;
  nextOnly();
 }else if(wallet.parentElement===wrap){
  $('walletStart').after(wallet);
  $('controlHome').after(controls);
 }
 function nextOnly(){$('manualNext').hidden=!nextPane()}
 if(form){
  const holder=$('creator');
  if(intro.parentElement!==holder||controls.parentElement!==holder){
   $('creatorStep').after(intro);
   holder.append($('notice'),$('retryQuery'),controls,$('receipt'));
  }
  const complete=!!nextPane(),checking=pane==='publish'&&!exported&&!!stored('plan',session.current?.address);
  document.querySelector('.plan-banner').hidden=true;
  $('manualStatus').hidden=true;nextOnly();
  if(complete||checking||pending){
   $('draft').classList.add('single-pane');document.querySelector('#draft > aside').hidden=true;
   $('creatorStepNote').hidden=true;
   if(!pending){
    put('creatorStep',checking?'publishing':pane==='settings'?'rulesDone':'successPlan');
    put('phaseText',checking?'publishCheck':pane==='settings'?'rulesNote':'introPublished');
   }
  }
  if(pending)intro.hidden=true;
  else if(error&&error!=='stepUnavailable')$('phaseText').textContent=t(error);
  $('notice').hidden=!pending;
  $('checkReceipt').hidden=!pending;
  if(!progress&&!pending&&!complete){put('phaseText','stakeMissing');$('retryQuery').hidden=false;}
  if(checking&&!pending){$('retryQuery').hidden=false;put('retryQuery','readAgain')}
  $('manifestExport').hidden=true;
 }
 if(['amount','review','history','manage'].includes(pane)){
  document.querySelector('.plan-banner').hidden=true;
  if(['history','manage'].includes(pane)){
   intro.hidden=true;
   const exited=priorMember()&&receipt.action==='exit';
   if(exited){$('draft').classList.add('single-pane');document.querySelector('#draft > aside').hidden=true;}
   if(!pending&&!error)$('notice').hidden=true;
  }
 }
}
let started=!guided,funding=null;
let balanceRead=null,joinDisplay=null;
function paintWallet(){
 const button=$('walletReadout'), active=session.current;
 if(!guided||!button)return;
 button.hidden=!active;
 if(!active){balanceRead=null;button.classList.remove('reveal','tapped');$('walletCoin').textContent='';return}
 const tx=receipt?.status==='included'?receipt.hash:'';
 if(balanceRead?.active!==active||balanceRead.tx!==tx)void readWallet(active,tx);
 const data=balanceRead;
 const payment=addressParts(active.address)?.payment??active.address;
 const name=discoverWallets(window.cardano).find(x=>x.id===active.id)?.name||active.id;
 if(button.dataset.owner!==payment){button.dataset.owner=payment;button.classList.remove('reveal','tapped')}
 $('walletIdentity').textContent=[t(view==='creator'?'creatorIdentity':'memberIdentity'),name.slice(0,20)].join(' · ');
 put('balanceLabel','walletCoinLabel');
 const amount=data.busy?'…':data.issue?t(data.issue):ada(data.coin);
 if($('walletCoin').textContent!==amount)$('walletCoin').textContent=amount;
 const row=$('rights').querySelector('.modal-balance');
 if(row&&dialog.open)row.textContent=t('walletCoinLabel')+' · '+amount;
 button.title='';
 button.setAttribute('aria-label',[$('walletIdentity').textContent,t('balanceRefresh'),amount].join(' · '));
 button.disabled=!!(data.busy||locked);
 const done=!!tx&&receipt.owner===active.address&&verifiedHash===tx&&!historicalRead&&['join','exit'].includes(receipt.action);
 button.classList.toggle('joined',!!done&&!data.issue&&!data.busy);
 if(done&&button.dataset.flash!==tx){
  button.dataset.flash=tx;button.classList.add('reveal');
  setTimeout(()=>{if(button.dataset.flash===tx)button.classList.remove('reveal')},5500);
 }
}
async function readWallet(active,tx){
 const data=balanceRead={active,tx,busy:true};
 const same=async()=>await active.api.getNetworkId()===0&&(await active.api.getChangeAddress()).toLowerCase()===active.address;
 let timeout;
 try{
  const read=async()=>{
   if(!await same())return {issue:'walletChanged'};
   const coin=walletCoinValue(await active.api.getBalance());
   if(!await same())return {issue:'walletChanged'};
   return coin===null?{issue:'balanceRetry'}:{coin};
  };
  Object.assign(data,await Promise.race([read(),new Promise(resolve=>{timeout=setTimeout(()=>resolve({issue:'balanceRetry'}),8000)})]));
 }catch{data.issue='balanceRetry'}
 finally{
  clearTimeout(timeout);data.busy=false;
  if(balanceRead===data&&active===session.current)paintWallet();
 }
}
function rereadBalance(){
 if(!guided||!session.current||locked||balanceRead?.busy)return;
 balanceRead=null;paintWallet();
}
$('walletReadout')?.addEventListener('click',rereadBalance);
window.addEventListener('focus',rereadBalance);
$('walletReadout')?.addEventListener('click',()=>{const b=$('walletReadout');b.classList.add('tapped');setTimeout(()=>b.classList.remove('tapped'),4000)});
function rightsView(el,action){
 const exit=action==='exit',parts=addressParts(session.current?.address);
 const stake=exit?parts?.stake:proposal?.plan?.terms?.stake;
 const key=[action,lang,parts?.payment,stake,receipt?.hash].join('-');
 el.hidden=false;
 if(el.dataset.key===key)return;
 el.dataset.key=key;el.dataset.exit=String(exit);
 const pair=document.createElement('div');pair.className='pair';
 for(const [label,role,credential] of [['paySide','selfSide',parts?.payment],['stakeSide',exit?'selfSide':'otherSide',stake]]){
  const b=document.createElement('b');
  b.textContent=t(label)+' · '+t(role)+'\n'+(credential?credential.slice(0,6)+'…'+credential.slice(-4):'—');
  pair.append(b);
 }
 el.replaceChildren(t(exit?'mergedCard':'splitCard'),pair,t(exit?'mergeCopy':'splitCopy'));
 if(!exit&&el.id==='rights'&&memberConfirmed(session.current?.address)&&verifiedHash===receipt.hash&&!historicalRead){
  const note=document.createElement('strong');note.className='retained';note.textContent=t('retained');
  el.replaceChildren(note,pair,t('walletVisibility'));
  if(joinDisplay?.hash===receipt.hash&&joinDisplay.owner===receipt.owner&&joinDisplay.policy===receipt.planPolicyId&&/^[1-9][0-9]{0,19}$/.test(joinDisplay.coin)){
   const total=document.createElement('div'),amount=document.createElement('strong');
   total.className='join-total';amount.textContent=ada(joinDisplay.coin);
   total.append(t('joinPrincipal'),amount);el.prepend(total);
  }
 }
 if(exit&&!parts?.stake)el.replaceChildren(t('plainAddress')+' · '+t('mergeCopy'));
}
function showFunding(){
 const show=funding&&funding.owner===session.current?.address&&pane==='publish'&&!editingTerms&&receipt?.status!=='pending'&&!exported;
 $('creator').querySelector('button.full').classList.remove('secondary');
 $('fundAid').hidden=!show;
 if(show){
  const split=funding.funding==='split';
  $('fundTitle').textContent=t('fundingTotal')+' · '+ada(funding.eligible);
  put('fundHint',split?'splitFunds':'manualFunds');
  $('ownAddress').textContent=funding.address;
  $('combine').hidden=!split;
  if(split)$('creator').querySelector('button.full').classList.add('secondary');
  $('combine').disabled=!!foreground||locked||dialog.open||!!termsError();
 }
}
$('combine').onclick=()=>{
 if(funding?.funding==='split'&&funding.owner===session.current?.address&&allowsAction('publish'))void foregroundRead(()=>prepare('consolidate'));
};
// Transition on navigation only. Reads and periodic renders must never restart motion.
let lastScreen='prep';
const paneAnimations=new WeakMap();
function presentScreen(){
 const screen=pane==='publish'&&editingTerms?'edit':pane;
 if(screen===lastScreen||foreground&&!foreground.folded)return;
 lastScreen=screen;
 const shell=document.querySelector('main.shell');
 if(shell.getBoundingClientRect().top<0)window.scrollTo(0,0);
 if(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
 for(const node of shell.children){
  if(node.matches('dialog,.tx-wait,[hidden],script'))continue;
  paneAnimations.get(node)?.cancel();
  const effect=node.animate?.([{opacity:0,transform:'translateY(14px)'},{opacity:1,transform:'translateY(0)'}],
   {duration:390,easing:'cubic-bezier(.2,.72,.22,1)'});
  if(effect)paneAnimations.set(node,effect);
 }
}
function render(){
 document.documentElement.lang=lang==='zh'?'zh-Hant':'en';
 for(const el of document.querySelectorAll('[data-t]'))el.textContent=t(el.dataset.t);
 $('language').textContent=lang==='zh'?'EN':'中文';
 $('language').ariaLabel=lang==='zh'?'Switch to English':'切換中文';
 if(merchantCreation){
  document.title=t('merchantCreateTitle')+' · Dyad';
  document.querySelector('a.brand').setAttribute('aria-label',t('merchantReturn'));
  if(!started){
   put('prepTitle','merchantCreateTitle');put('prepLead','merchantCreateLead');
   put('prepAccounts','merchantAccountHeading');put('accountGuide','merchantCreateWallet');put('prepBudget','merchantCreateFunds');
   document.querySelector('[data-t=prepTech]').textContent=t('merchantStepsHeading');
   document.querySelector('[data-t=prepFlow]').textContent=t('merchantCreateFlow');
   document.querySelector('[data-t=prepConsent]').textContent=t('merchantCreateConsent');
  }
 }
 if(!started){if(proposal){put('accountGuide','invitePrep');put('prepAccounts','memberPrep');put('prepTitle','inviteTitle');put('prepLead','inviteLead');put('prepBudget','inviteAmount')}return;}
 const creator=view==='creator',terms=state?.plan?.terms,tip=state?.tip?.height;
 const historical=hosted,active=!!session.current||demoActive(),connected=member?.verified===true;
 const finished=!!(terms&&Number.isSafeInteger(tip)&&tip>=terms.firstHeight+terms.periodBlocks*terms.periods);
 const lastOpened=!!(terms&&Number.isSafeInteger(tip)&&tip>=terms.firstHeight+terms.periodBlocks*(terms.periods-1));
 const minimum=edge?(state?.minimumLovelace??null):terms?.minimum??(historical?"5000000":null),amount=value('amountAda');
 const meets=!!(amount&&minimum&&BigInt(amount)*1_000_000n>=BigInt(minimum));
 const own=state?.registry?.entitlements?.find(i=>i.member===member?.payment&&i.period===selected('memberPeriod'));
 const ownerAddr=session.current?.address;
 const ownSettings=ownerAddr&&stored("settings",ownerAddr);
 const ownPlan=ownerAddr&&stored("plan",ownerAddr);
 const step=edge?(exported&&exported.owner===ownerAddr?'success':receipt?.status==='pending'&&receipt.owner===ownerAddr?'wait':ownPlan?'wait':!progress?'loading':!progress.delegated?'stake':!progress.settingsConfirmed?'settings':'publish'):null;
 const canCreate=edge?active&&step==='publish':active&&!state?.plan&&state?.settingsStatus==='live'&&!state?.publicBeta;
 const canJoin=edge?active&&state?.canJoin===true&&memberMayJoin()&&meets&&!pendingMember():active&&connected&&!!terms&&!!state?.registry&&!lastOpened&&meets;
 $('walletControls').hidden=historical;
 $('walletPicker').hidden=!!state?.demoRoom;
 if(state?.demoRoom)put('connect','demoConnect');
 $('connect').disabled=locked;$('disconnect').hidden=!active;$('disconnect').disabled=locked;
 put('networkBadge',historical?'receiptOnly':'badge');
 put('walletStatus',historical?'receiptNote':error??(guided&&status==='loading'?'noWallet':status));
 const switching=guided&&pane==='switch';
 if(guided&&receipt?.status==='pending')intro(txPresentation==='send'?'sendNext':indexUnavailableFor===receipt.hash?'indexingNext':error==='submitUnknown'?'submitUnknown':'chainNext',txPresentation==='send'?'send':'chain');
 $('work').hidden=view==='proof'||(switching&&!memberManagement);
 if(guided){
  $('guidedSteps').hidden=view==='proof';
  $('memberSwitch').hidden=!switching;
  $('switchFeedback').textContent=memberGate?.issue?t(memberGate.issue):'';
  const step=creator?'flowCreate':switching?'flowSwitch':'flowJoin';
  for(const item of $('guidedSteps').children){
   if(item.id===step)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');
  }
  const card=$('memberUnlocked');
  const unlocked=pane==='history'&&verifiedHash===receipt?.hash&&memberConfirmed(ownerAddr);
  card.hidden=!unlocked;
  card.dataset.enter=String(!!unlocked&&enteringCard===receipt.hash);
  $('cardBlock').textContent=unlocked&&receipt.block?t('block')+' #'+receipt.block:'';
 }document.querySelector('[data-panel=proof]').hidden=view!=='proof';
 $('member').hidden=creator;$('creator').hidden=!creator;
 $('memberActions').hidden=historical||!active;$('creatorActions').hidden=historical||!active;
 $('memberPeriod').hidden=edge;$('creatorPeriod').hidden=edge;
 for(const sel of ['[for=memberAddress]','#memberAddress','[data-action=grant]','[data-action=rewards]','[data-action=redeem]','#newSession'])document.querySelector(sel).hidden=edge;
 if(edge){
  $('planInvite').hidden=state?.canJoin===true;
  $('creatorActions').hidden=!active;
  const reviewing=step==='publish'&&!editingTerms;
  const issue=termsError();
  $('dateTerms').hidden=step!=='settings'&&!(step==='publish'&&editingTerms);
  $('creatorReview').hidden=!reviewing;
  $('creatorDraftActions').hidden=step!=='settings'&&step!=='publish';
  $('editDraft').hidden=!reviewing;
  $('saveDraft').hidden=step!=='publish'||!editingTerms;
  $('saveDraft').disabled=locked||!!issue;
  $('editDraft').disabled=locked;
  $('renewStart').hidden=!issue?.startsWith('draftStart');
  $('renewStart').disabled=locked;
  $('creatorDraftHint').textContent=step==='settings'||step==='publish'?t(issue??'draftFoundation'):'';
  if(reviewing){
   const start=new Date($('startIn').value).getTime(), minutes=value('periodBlocks'), periods=value('periods');
   list('creatorReviewTerms',[['projectName',cleanName($('projectName').value)||'Studio Access'],['minimum',fromAda(value('minAda'))],['dateStart',dateText(start)],
    ['dateLength',minutes??'—'],['periods',periods??'—'],['dateEnd',dateText(minutes&&periods?start+minutes*periods*60_000:NaN)]]);
  }
  $('creatorSuccess').hidden=step!=='success';
  const title={stake:'stepStake',settings:'stepSettings',publish:'stepPublish',wait:'stepWait',success:'successPlan'};
  $('creatorStep').removeAttribute('data-t');put('creatorStep',title[step]??(active?(foreground?'checkingBackground':'stepUnavailable'):'introOpen'));
  $('creatorStepNote').textContent=step==='settings'||step==='publish'?t('dateEstimate')+' '+Intl.DateTimeFormat().resolvedOptions().timeZone:'';
  $('creator').querySelector('button.full').hidden=!reviewing;
  if(step==='success'){
   $('memberInvite').href=exported.url;
   const q=exported.plan.terms;
   list('creatorSuccessTerms',[['projectName',projectLabel(exported.plan.publicationTxHash)||'Studio Access'],['minimum',ada(q.minimum)],['publishPeriods',q.periods]]);
  }
 }
 $('manifestExport').hidden=edge?(!ownPlan||step==='success'):!!(hosted||state?.demoRoom||state?.publicBeta||!state?.plan||member?.payment!==state.plan.terms.creator);
 $('newSession').disabled=locked||!!state?.publicBeta||state?.demoRoom||!state?.plan;
 put('lead',creator?'leadCreator':'leadMember');
 $('planMinimum').textContent=creator?fromAda(value('minAda')):ada(minimum);
 put('sub',creator?'planPreview':'membershipPreview');
 put('label',creator?'minimum':'yourStake');
 $('total').textContent=fromAda(creator?value('minAda'):amount);
 const preview=creator?[
  ['first',edge?dateText(new Date($('startIn').value).getTime()):value('startIn')==null?'—':value('startIn')+' '+t('blocks')],
  [edge?'dateLength':'length',value('periodBlocks')==null?'—':value('periodBlocks')+' '+(edge?(lang==='zh'?'分鐘':'min'):t('blocks'))],
  ['period',value('periods')??'—'],
  ...(edge?[['dateEnd',dateText(new Date($('startIn').value).getTime()+Number(value('periodBlocks'))*Number(value('periods'))*60000)]]:[])
 ]:[['minimum',ada(minimum)],['payment',t('memberRole')],['stakeKey',t('creatorRole')]];
 if(!creator&&active)preview.push(['balance',ada(member?.current)]);
 list('facts',preview);
 put('note',creator?(edge?'creatorInit':'eligibilityNote'):state?.paused?'paused':own?(own.redeemed?'usedBenefit':'readyBenefit'):'memberNote');
 put('hint',historical?'receiptNote':edge?(state?.canJoin?(meets?'minimumNote':'below'):state?.policy&&Number.isSafeInteger(state?.observedAtBlock)&&state.observedAtBlock>=state.lastOpeningBlock?'closed':proposal?'stepUnavailable':'noPlan'):finished||lastOpened?'closed':!terms?'noPlan':!meets?'below':'minimumNote');
 const m=$('member').querySelector('button.full'),c=$('creator').querySelector('button.full');
 m.disabled=locked||(!hosted&&!canJoin);
 c.disabled=locked||(!hosted&&(!canCreate||(edge?editingTerms||!!termsError():!['minAda','startIn','periodBlocks','periods'].every(x=>value(x)>0))));
 if(hosted){m.querySelector('[data-t]').textContent=t('proofJoin');c.querySelector('[data-t]').textContent=t('proofPlan');}
 for(const b of document.querySelectorAll('[data-action]')){
  const action=b.dataset.action;
  if(edge&&['register','delegate','settings'].includes(action)){
   b.hidden=action==='settings'?step!=='settings':step!=='stake'||(action==='register')===!!progress?.registered;
   b.disabled=locked||b.hidden||!active||(action==='settings'&&!!termsError());continue;
  }
  b.disabled=locked||!active||(edge&&action==='exit'&&pendingMember())||(state?.publicBeta&&action!=='exit')||(action==='exit'&&!edge&&!BigInt(member?.current??0))||
   (edge&&!['exit','register','delegate','settings'].includes(action))||(action==='redeem'&&(!own||own.redeemed||state?.paused===true))||
   (action==='settings'&&(!!state?.settings||!!ownSettings))||
   (['grant','rewards'].includes(action)&&(!terms||member?.payment!==terms.creator))||
   (action==='grant'&&(state?.paused||!/^addr_test1[0-9a-z]+$/.test($('memberAddress').value.trim())));
 }
 for(const tab of tabs){const on=tab.dataset.view===view;tab.classList.toggle('active',on);tab.setAttribute('aria-pressed',String(on));}
 $('notice').hidden=!receipt&&!error&&!locked;
 put('notice',error??(locked?'loading':receipt?.status==='included'?(edge&&receipt?.action==='publish'&&!exported?'stepWait':'successOther'):receipt?'submitted':'loading'));
 if(draft?.failureCode&&error)$('notice').textContent+=' ('+draft.failureCode+')';
 $('receipt').hidden=!receipt;
 if(receipt&&hash(receipt.hash))$('receiptLink').href='https://preprod.cardanoscan.io/transaction/'+receipt.hash;
 if(guided)renderPane({step,active,m,c,ownerAddr});
 if(draft)review();
 renderWait();
 if(guided){focusStep();organizeStep();showFunding();renderReuse();
 if(merchantCreation){put('goMember','merchantManageListing');$('memberInvite').hidden=true;$('copyInvite').hidden=true;}
 const history=['history','manage'].includes(pane)&&priorMember()&&verifiedHash===receipt.hash;
 $('pastRights').hidden=!history;
 if(history)rightsView($('pastRights'),receipt.action);
 if(pane==='publish'&&!error&&!editingTerms&&!exported&&receipt?.action==='consolidate'&&receipt.status==='included'&&receipt.owner===ownerAddr&&!funding)put('phaseText','combined');
 document.querySelector('.plan-heading h1').textContent=(view==='creator'?(exported?projectLabel(exported.plan.publicationTxHash):cleanName($('projectName').value)):(cleanName(proposal?.planName)||projectLabel(proposal?.plan?.publicationTxHash)))||'Studio Access';
 projectList();paintWallet();presentScreen();
 }syncMenu();
}
const dateText=ms=>Number.isFinite(ms)?new Date(ms).toLocaleString(lang==='zh'?'zh-TW':'en'): '—';
function review(){
 $('dialogPlan').textContent=(view==='creator'?(exported?projectLabel(exported.plan.publicationTxHash):cleanName($('projectName').value)):(cleanName(proposal?.planName)||projectLabel(proposal?.plan?.publicationTxHash)))||'Studio Access';
 const success=draft.kind==='success',old=draft.kind==='historical';
 const exiting=success&&draft.action==='exit';
 dialog.classList.toggle('farewell',exiting);
 $('again').hidden=$('cleanup').hidden=$('thanksBrand').hidden=$('homeNow').hidden=!exiting;
 const title=exiting?'thanks':success?(draft.action==='join'?'successJoin':draft.action==='publish'?'successPlan':'successOther'):old?'historical':titles[draft.action]??draft.action;
 put('review',txPresentation==='wallet'&&!success&&!old?'waitingWallet':txPresentation==='assembly'&&!success&&!old?'waitingAssembly':title);showResult(success,old);
 const busyReview=!success&&!old&&(txPresentation==='wallet'||txPresentation==='assembly');
 if(guided){
  const scene=success?(draft.action==='publish'?'published':draft.action==='join'&&memberConfirmed(session.current?.address)&&verifiedHash===receipt?.hash?'unlock':'chain'):old?'chain':busyReview?(txPresentation==='wallet'?'sign':'assembly'):draft.failure?'failure':({settings:'rules',publish:'publish',register:'register',delegate:'delegate',exit:'exit'})[draft.action]??'preview';
  dialog.dataset.stage=scene;
 }
 dialog.classList.toggle('awaiting',busyReview);
 if($('reviewProgress'))$('reviewProgress').hidden=!busyReview;
 put('reviewNote',busyReview?(txPresentation==='wallet'?'walletNext':'assemblyNext'):!success&&!old&&draft.failure?draft.failure:old?'receiptNote':success?(draft.action==='join'?'eligibilityNote':'badge'):'unsigned');

 list('summary',success||old?[['block',draft.block]]:[['fee',ada(draft.fee)],['tx',draft.txHash]]);
 if(!success&&!old&&draft.failureCode)$('reviewNote').textContent+=' ('+draft.failureCode+')';
 $('txDetails').hidden=success||old;
 $('txSummary').textContent=draft.summary??'';
 $('sign').hidden=success||old||hosted||!!state?.previewOnly;
 $('sign').disabled=locked||!!draft.blocked||(edge&&!draft.creator&&pendingMember());$('close').textContent=t(exiting?'stayHere':success||old?'done':'close');
 $('intent').hidden=true;$('rights').hidden=true;
 if(!busyReview&&!old&&!draft.failure){
  if(!success&&['register','delegate','settings','publish','consolidate','join','exit'].includes(draft.action)){
   $('intent').hidden=false;put('intent','why'+draft.action);
   if(draft.action==='exit'){
    $('intent').append(' '+t('sharedExit'));
    if(/^\d+$/.test(draft.principal))$('intent').prepend(t('exitTotal')+' '+ada(draft.principal)+' · ');
   }
   if(draft.action==='join')$('intent').prepend(draft.amount+' tADA · ');
   if(['register','delegate','consolidate','publish'].includes(draft.action)&&draft.summary)$('intent').append(' '+draft.summary);
   if(draft.action==='publish')$('intent').prepend(draft.minimum+' tADA · ');
  }
  if(success&&['join','exit'].includes(draft.action)&&receipt?.action===draft.action&&verifiedHash===receipt.hash&&receipt.owner===session.current?.address)rightsView($('rights'),draft.action);
  if(success&&['join','exit'].includes(draft.action)&&!$('rights').hidden){
   let row=$('rights').querySelector('.modal-balance');
   if(!row){row=document.createElement('div');row.className='modal-balance';$('rights').append(row)}
   row.textContent=t('walletCoinLabel')+' · '+$('walletCoin').textContent;
  }
  if(success&&draft.action==='publish')put('reviewNote','planLive');
 }
 if(exiting)put('reviewNote','returnSoon');
}
async function refresh(){
 if(hosted)return;
 const token=++epoch;
 try{
  let data,unavailable=false;
  if(edge){
   try{data=await api('/api/wallet-beta/status');}catch(e){unavailable=!!proposal||e?.status!==503||e?.readStatus!=='awaiting-active-plan';data={network:'preprod',canJoin:false};}
  }else data=await api('/api/state');
  if(token!==epoch)return;
  if(data.network!=='preprod')throw Error();
  queryFailed=unavailable;state=data;periods('memberPeriod');periods('creatorPeriod');member=null;
  if(edge){
   let identity;
   if(session.current)identity=await session.snapshot({identityOnly:true});
   if(token!==epoch)return;
   if(guided)memberGate=identity&&view==='member'&&proposal?{
    address:identity.changeAddress,policy:proposal.planPolicyId,issue:memberAccountIssue(identity)
   }:null;
   if(identity){
    const addr=identity.changeAddress;
    if(!receipt){
     const memberTx=stored('member-submitted',addr), creatorTx=stored('pending',addr);
     if(memberTx?.status==='included'&&memberTx.owner===addr&&memberTx.planPolicyId&&!policyReceipt(addr,memberTx.planPolicyId))keep('member-policy',addr+':'+memberTx.planPolicyId,memberTx);
     receipt=memberTx?.status==='pending'?memberTx:creatorTx?.status==='pending'?creatorTx:
      view==='creator'?(creatorTx?.action==='publish'&&!stored('plan',addr)?null:creatorTx):savedPolicy(addr,proposal?.planPolicyId)??(memberTx?.planPolicyId===proposal?.planPolicyId?memberTx:null);
    }
    if(guided&&view==='member'){await verifyHistory(token);if(token!==epoch)return;}
    if(view==='creator'){
     progress=null;stakeError=null;
     const localPlan=stored('plan',addr), settings=stored('settings',addr);
     try{
      const next=await api('/api/demo-creator',{action:'progress',wallet:identity,settings});
      if(token!==epoch)return;progress=next.network==='preprod'?next:null;
      if(progress&&error==='stepUnavailable')error=null;
      if(localPlan&&exported?.owner!==addr&&!(receipt?.status==='pending'&&receipt.action!=='publish')){
       const x=await api('/api/demo-creator',{action:'confirm',allowClosed:true,wallet:identity,plan:localPlan,settings});
       if(token!==epoch)return;
       const closed=x.verification?.canJoin===false&&x.verification.registryChecked===true&&!x.verification.paused&&x.verification.tip>=x.verification.lastOpening;
       if(x.network==='preprod'&&(closed||x.verification?.canJoin===true)&&x.plan?.publicationTxHash===localPlan.publicationTxHash&&/^[a-f0-9]{56}$/.test(x.planPolicyId)){
        const url=closed?planLink(JSON.stringify({network:'preprod',plan:x.plan,planPolicyId:x.planPolicyId})):usePlan(x);exported={closed,policy:x.planPolicyId,owner:addr,url,plan:x.plan};error=null;
        if(guided){const localStake=addressParts(addr)?.stake;if(localStake)keep('creator-wallet-stake',x.planPolicyId,localStake);}
        const published=stored('pending',addr);
        const confirmedReceipt={hash:x.plan.publicationTxHash,action:'publish',status:'included',owner:addr};
        if(!receipt?.memberSubmission)receipt=confirmedReceipt;
        if(!closed&&(!guided||pane==='publish')&&!stored('publish-celebrated',addr+':'+confirmedReceipt.hash)&&Number.isSafeInteger(x.verification.publicationBlock)&&!dialog.open){
         keep('publish-celebrated',addr+':'+confirmedReceipt.hash,true);
         draft={kind:'success',action:'publish',block:x.verification.publicationBlock};review();dialog.showModal();
        }
        if(published?.hash===confirmedReceipt.hash)keep('pending',addr,confirmedReceipt);
       }
      }
     }catch(e){
      if(token!==epoch)return;
      if(!progress)stakeError=/key\/key|dedicated.*account/i.test(e?.message??'')?'stakeUnsupported':'stakeMissing';
      error='stepUnavailable';
     }
    }
   }
   if(receipt?.status==='pending')pollLater();
   else if(view==='creator'&&identity&&((!progress&&stakeError!=='stakeUnsupported')||(receipt?.status==='included'&&receipt.owner===identity.changeAddress&&((receipt.action==='register'&&!progress?.registered)||(receipt.action==='delegate'&&!progress?.delegated)))||(stored('plan',identity.changeAddress)&&!exported)||(stored('settings',identity.changeAddress)&&!progress?.settingsConfirmed)))pollLater();
   status=identity?'connected':'noWallet';render();return;
  }
  if(demoActive()){
   const m=await api('/api/member',{role:managedRole,period:selected('memberPeriod')});
   if(token!==epoch)return;member=m;status=m.verified?'demoConnected':'demoEmpty';
   if(managedRole==='member')demoMemberAddress=m.address;
  }else if(state?.demoRoom){status='demoReady';}
  else if(session.current){const w=await session.snapshot({allowEmpty:true});const m=await api('/api/member',{wallet:w,period:selected('memberPeriod')});
   if(token!==epoch)return;member=m;status=w.utxos.length?'connected':'connectedEmpty';
  }else status='noWallet';
 }catch{if(token!==epoch)return;member=null;status='offline';if(edge){receipt=null;draft=null;progress=null;exported=null;}}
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
 if(guided&&action==='join'&&!memberMayJoin())return;
 if(locked||!actions.includes(action)||(edge&&['join','exit'].includes(action)&&pendingMember()))return;
 if(hosted){if(action==='publish'||action==='join')await verifyExample(action);return;}
 if(!session.current&&!demoActive())return;
 if(edge&&['settings','publish'].includes(action)){const issue=termsError();if(issue||editingTerms){if(issue)error=issue;render();return;}saveTerms();}
 locked=true;error=null;render();
 try{
  if(action==='publish'||action==='consolidate')funding=null;
  const actor=demoActive()?{role:managedRole}:{wallet:await session.snapshot({allowEmpty:['publish','consolidate','exit'].includes(action)})};
  if(edge){
   if(!['join','exit'].includes(action)){
    const c=await api('/api/demo-creator',{action,wallet:actor.wallet,settings:stored('settings',actor.wallet.changeAddress),minimum:value('minAda'),startAt:new Date($('startIn').value).getTime(),periodMinutes:value('periodBlocks'),periods:value('periods')});
    if(session.current?.address!==actor.wallet.changeAddress||view!=='creator')throw Error(t('badWallet'));
    if(['publish','consolidate'].includes(action)){
     funding=null;
     if(c.funding){
      if(c.network!=='preprod'||!/^addr_test1[a-z0-9]+$/.test(c.address)||!/^\d+$/.test(c.eligible))throw Error();
      if(c.funding==='ready')error='fundedReady';
      else funding={...c,owner:actor.wallet.changeAddress};
      return;
     }
     if(action==='consolidate'&&(c.network!=='preprod'||c.action!==action||!c.address?.startsWith('addr_test1')))throw Error();
    }
    if(!hash(c.txHash)||typeof c.unsignedCbor!=='string')throw Error(t('unsigned'));
    draft={txHash:c.txHash,tx:c.unsignedCbor,fee:c.feeLovelace,minimum:value('minAda'),summary:c.address??(c.estimatedStart?dateText(c.estimatedStart)+' → '+dateText(c.estimatedEnd)+' · '+t('dateEstimate'):c.pool??c.plan?.stakeAddress),action,creator:true,settings:c.settings,plan:c.plan,ownerAddr:actor.wallet.changeAddress};
    review();dialog.showModal();return;
   }
   if(guided&&action==='join'&&(actor.wallet.changeAddress!==memberGate?.address||memberAccountIssue(actor.wallet)))throw Error(t('switchUnverified'));
   const amount=value('amountAda');
   const out=await api('/api/wallet-beta/unsigned',{action,wallet:actor.wallet,lovelace:amount?String(BigInt(amount)*1_000_000n):null});
   if(!Number.isSafeInteger(out.expiresAtSlot)||out.expiresAtSlot<1||!hash(out.txHash)||out.action!==action||out.network!=='preprod'||typeof out.unsignedCbor!=='string'||typeof out.ticket!=='string')throw Error();
   draft={txHash:out.txHash,tx:out.unsignedCbor,fee:out.feeLovelace,summary:out.hybridAddress,principal:out.principalLovelace,amount,action,id:out.ticket,ownerAddr:actor.wallet.changeAddress,expiresAtSlot:out.expiresAtSlot,planPolicyId:proposal?.planPolicyId};
   review();dialog.showModal();return;
  }
  const p=await api('/api/build',{action,...actor,period:selected(action==='grant'?'creatorPeriod':'memberPeriod'),
   memberAddress:$('memberAddress').value.trim(),amountAda:value('amountAda'),minAda:value('minAda'),
   startIn:value('startIn'),periodBlocks:value('periodBlocks'),periods:value('periods')});
  if(!hash(p.txHash)||p.action!==action)throw Error();
  draft={...p,role:actor.role};review();dialog.showModal();
 }catch(e){error=e?.code==='already-funded'?'occupied':e?.code==='chain-position'?'checkFailed':e?.code==='no-funds'||e?.code==='unsupported-utxo'||/pure tADA|funded test UTxO|other assets or script data|no spendable outputs|no test UTxOs|no eligible wallet inputs/i.test(e?.message??'')?'fundingHelp':e.message||'offline';}
 finally{locked=false;render();}
}
let timer=null,tries=0;
let polling=0;
function pollLater(){
 clearTimeout(timer);timer=null;
 if(++tries<=12)timer=setTimeout(async()=>{
  timer=null;polling++;
  try{await check()}finally{polling--;paintBackground()}
 },8000);
 paintBackground();
}
function paintBackground(){
 if(!guided||!started)return;
 const addr=session.current?.address;
 const plan=view==='creator'&&addr&&!exported&&stored('plan',addr);
 const pending=receipt?.status==='pending';
 const syncing=view==='creator'&&addr&&(!progress||(!progress.settingsConfirmed&&stored('settings',addr))||
  (receipt?.status==='included'&&((receipt.action==='register'&&!progress.registered)||(receipt.action==='delegate'&&!progress.delegated))));
 const running=!!(timer||polling);
 const show=!dialog.open&&$('queryWait').hidden&&$('txWait').hidden&&
  (foreground?.folded||running&&(pending||plan||syncing));
 const badge=$('backgroundCheck');
 badge.hidden=!show;
 const label=show?t(pending?'backgroundTx':plan?'backgroundPlan':'backgroundRead'):'';
 if($('backgroundLabel').textContent!==label)$('backgroundLabel').textContent=label;
 if(!running&&!foreground&&tries>12&&plan&&!pending&&pane==='publish'&&progress&&(!error||error==='stepUnavailable'))put('phaseText','pausedPlan');
}
async function check(){
 if(hosted)return;
 if(!receipt||receipt.status!=='pending'){if(edge)await refresh();return;}
 const observed=receipt,{hash:tx,action}=observed;
 try{
  const expiry=observed.memberSubmission&&Number.isSafeInteger(observed.expiresAtSlot)?'?expires='+observed.expiresAtSlot:'';
  const r=edge?await api('/api/demo-receipt/'+tx+expiry):state?.publicBeta?await api('/api/receipt/'+tx):(await api('/api/receipts')).items.find(x=>x.txHash===tx);
  if(receipt!==observed)return;
  indexUnavailableFor=null;
  if(expiry&&r?.status==='expired'&&r.network==='preprod'&&r.txHash===tx){
   receipt={...observed,status:'expired'};
   keep('member-submitted',receipt.owner,receipt);error='windowExpired';return;
  }
  if(r?.status!=='included'||(guided&&r.network!=='preprod')||r.txHash!==tx||(!edge&&r.action!==action)||!Number.isSafeInteger(r.block)||r.block<1){pollLater();return;}
  receipt={...observed,status:'included',block:r.block};
  if(guided&&observed.memberSubmission){verifiedHash=tx;historicalRead=false;}
  if(guided&&pane==='review'&&action==='join'&&view==='member'&&memberMayJoin()&&receipt.owner===session.current?.address&&receipt.planPolicyId===proposal?.planPolicyId&&!stored('member-unlocked',tx)){
   keep('member-unlocked',tx,true);enteringCard=tx;
  }
  if(receipt.memberSubmission){
   keep('member-policy',receipt.owner+':'+receipt.planPolicyId,receipt);
   keep('member-receipt',receipt.hash,receipt);
   resetMemberUI();
  }
  if(receipt.owner)keep(receipt.memberSubmission?'member-submitted':'pending',receipt.owner,receipt);
  error=null;
  if(guided&&action==='exit'&&observed.memberSubmission&&['history','manage'].includes(pane)&&memberMayJoin()&&receipt.owner===session.current?.address&&receipt.planPolicyId===proposal?.planPolicyId&&!dialog.open&&!stored('exit-thanks',tx)){
   keep('exit-thanks',tx,true);draft={kind:'success',action,block:r.block};review();dialog.showModal();

  }
  if((action==='join'&&(!guided||pane==='review'&&memberConfirmed(session.current?.address)))||(action==='publish'&&!edge)){draft={kind:'success',action,block:r.block};review();if(!dialog.open)dialog.showModal();}
  await refresh();
 }catch{if(receipt===observed)indexUnavailableFor=tx;pollLater();}
 finally{render();}
}
$('sign').onclick=async()=>{
 if(locked||hosted||!draft||draft.kind||(!edge&&state?.previewOnly!==false))return;
 const p=draft;
 if(edge&&p.ownerAddr&&(blockedByReceipt(p.ownerAddr)||p.action==='publish'&&stored('plan',p.ownerAddr)||p.action==='join'&&savedPolicy(p.ownerAddr,p.planPolicyId)?.action==='join')){
  p.failure='receiptChanged';p.blocked=true;render();return;
 }
 if(guided&&p.action==='join'&&(!memberMayJoin()||p.planPolicyId!==proposal?.planPolicyId))return;
 if(edge&&p.action==='publish'&&termsError()){error=termsError();dialog.close();draft=null;render();return;}
 if(edge&&!p.creator&&pendingMember())return;
 locked=true;error=null;p.failure=null;txPresentation='wallet';render();
 let stage='sign';
 try{
  const signer=p.role?{role:p.role}:{witness:await session.sign(p.tx,{allowEmpty:p.action==='exit'})};
  if(p!==draft||edge&&blockedByReceipt(p.ownerAddr))throw Error(t('cannotSign'));
  let r;
  if(edge){
   stage='assembly';txPresentation='assembly';render();
   const active=session.current;
   if(!active||active.address!==p.ownerAddr||typeof active.api.submitTx!=='function')throw Error();
   if(typeof signer.witness!=='string'||!/^(?:[0-9a-f]{2}){1,8000}$/i.test(signer.witness))throw Object.assign(Error(),{code:'bad-witness'});
   const full=p.creator?{network:'preprod',txHash:p.txHash,signedCbor:mergeWitness(p.tx,signer.witness,p.txHash)}:await api('/api/wallet-beta/assemble',{ticket:p.id,witness:signer.witness});
   if(full.network!=='preprod'||full.txHash!==p.txHash||typeof full.signedCbor!=='string')throw Error();
   stage='sign';
   await session.snapshot({identityOnly:true});
   if(session.current!==active||p!==draft||blockedByReceipt(p.ownerAddr))throw Error();
   receipt={hash:p.txHash,action:p.action,status:'pending',owner:p.ownerAddr,expiresAtSlot:p.expiresAtSlot,planPolicyId:p.planPolicyId,memberSubmission:!p.creator};tries=0;
   if(p.action==='join')joinDisplay={hash:p.txHash,owner:p.ownerAddr,policy:p.planPolicyId,coin:p.principal??(/^[1-9][0-9]{0,13}$/.test(p.amount)?p.amount+'000000':null)};
   if(p.creator){
    const pendingKey='dyad-demo:pending:'+p.ownerAddr,prior=localStorage.getItem(pendingKey);
    localStorage.setItem(pendingKey,JSON.stringify(receipt));
    try{
    if(p.settings)localStorage.setItem('dyad-demo:settings:'+p.ownerAddr,JSON.stringify(p.settings));
    if(p.plan)localStorage.setItem('dyad-demo:plan:'+p.ownerAddr,JSON.stringify(p.plan));
    if(p.action==='publish'&&cleanName($('projectName').value))keep('project-name',p.txHash,cleanName($('projectName').value));
    }catch(e){if(prior===null)localStorage.removeItem(pendingKey);else localStorage.setItem(pendingKey,prior);throw e}
   }else{
    const previous=savedPolicy(p.ownerAddr,p.planPolicyId);
    if(previous)keep('member-policy',p.ownerAddr+':'+p.planPolicyId,previous);
    localStorage.setItem('dyad-demo:member-submitted:'+p.ownerAddr,JSON.stringify(receipt));
   }
   stage='submit';txPresentation='send';
   if(dialog.open)dialog.close();render();
   r={txHash:await active.api.submitTx(full.signedCbor),sessionSaved:true};
  }else{
   receipt={hash:p.txHash,action:p.action,status:'pending',owner:p.ownerAddr};tries=0;
   stage='submit';r=await api('/api/submit',{id:p.id,...signer});
  }
  if(r.txHash!==p.txHash)throw Error();
  error=!r.sessionSaved?'savedWarning':edge?'submitPending':null;
  if(dialog.open)dialog.close();pollLater();
 }catch(e){
  if(stage==='submit'){
   error='submitUnknown';if(dialog.open)dialog.close();pollLater();
  }else{
   if(receipt?.hash===p.txHash&&receipt?.status==='pending')receipt=null;
   const code=e?.code;
   error=stage==='sign'?([2,4001,-3].includes(code)?'signDeclined':'signFailed'):
    e?.status===409||code==='assembly-ticket'?'previewExpired':['bad-witness','witness-format','witness-mismatch','witness-incomplete'].includes(code)?'witnessRejected':code==='assembly-tip'?'assemblyTip':'assemblyFailed';
   const messages={'witness-format':'witnessEncoding','witness-mismatch':'witnessWrongBody','witness-incomplete':'witnessMissingKey','assembly-crypto':'witnessCryptoUnavailable'};
   p.failure=stage==='assembly'?(messages[code]??error):error;
   error=p.failure;
   const publicCodes=['witness-format','witness-mismatch','witness-incomplete','assembly-request','assembly-ticket','assembly-tip','assembly-witness','assembly-crypto','assembly-preview','preview-expired'];
   p.failureCode=publicCodes.includes(code)?code:null;
   p.blocked=error==='previewExpired';
  }
 }
 finally{txPresentation=null;locked=false;render();}
};
$('checkReceipt').onclick=()=>void foregroundRead(check,'loading',true);
$('collapseWait')?.addEventListener('click',()=>{
 if(receipt)collapsedReceipts.add(receipt.hash);
 render();
 $('notice').tabIndex=-1;
 $('notice').focus();
});
$('phaseIntro')?.addEventListener('animationend',()=>{$('phaseIntro').dataset.enter='false';});
$('manifestExport').onclick=e=>{if(edge){e.preventDefault();void foregroundRead(refresh,'loading',true);}};
$('copyInvite').onclick=async()=>{if(exported)try{await navigator.clipboard.writeText(exported.url);error='copied';render();}catch{ $('memberInvite').focus();}};
$('openInvite').onclick=()=>{
 try{
  const url=new URL($('inviteInput').value);
  if(![location.origin,'https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site'].includes(url.origin)||!['/demo','/demo.html'].includes(url.pathname)||!/^#plan=[A-Za-z0-9_-]{1,5000}$/.test(url.hash))throw Error();
  location.assign(location.origin+url.pathname+url.hash);
 }catch{error='invalidInvite';render();}
};
window.addEventListener('hashchange',()=>{if(merchantCreation)return;proposal=getProposal();syncRoleLayout();state=null;draft=null;memberGate=null;if(guided){view=proposal?'member':'creator';pane=proposal?'switch':'connect';memberManagement=false;progress=null;exported=null;verifiedHash=null;}void foregroundRead(refresh);});
function finishExperience(){
 if(!dialog.open||draft?.kind!=='success'||draft.action!=='exit')return;
 clearTimeout(returnTimer);
 session.disconnect();memberGate=null;draft=null;
 location.replace('/');
}
$('homeNow').onclick=finishExperience;
$('close').onclick=()=>{if(!locked)dialog.close();};
dialog.addEventListener('cancel',e=>{if(locked)e.preventDefault()});
dialog.addEventListener('close',()=>{clearTimeout(returnTimer);dialog.classList.remove('awaiting','farewell');draft=null;showResult(false,false);if(guided)render()});
function syncLanguage(){
 try{
  const saved=localStorage.getItem('dyad-language');
  if(saved&&saved!==lang){lang=language(saved);periods('memberPeriod');periods('creatorPeriod');render();}
 }catch{}
}
window.addEventListener('pageshow',e=>{if(e.persisted)syncLanguage()});
window.addEventListener('storage',e=>{if(e.key==='dyad-language')syncLanguage()});
$('language').onclick=()=>{lang=lang==='en'?'zh':'en';try{localStorage.setItem('dyad-language',lang)}catch{}periods('memberPeriod');periods('creatorPeriod');render()};
tabs.forEach(b=>b.onclick=()=>{if(!locked){
 view=b.dataset.view;
 if(guided){memberManagement=view==='member';memberGate=null;}
 if(edge){tries=0;void foregroundRead(refresh);}
 if(state?.demoRoom){member=null;error=null;status='demoReady';if(view==='creator'&&demoMemberAddress&&!$('memberAddress').value)$('memberAddress').value=demoMemberAddress;void refresh();}
 render();
}});
$('member').onsubmit=e=>{e.preventDefault();if(allowsAction('join'))void foregroundRead(()=>prepare('join'))};
$('creator').onsubmit=e=>{e.preventDefault();if(allowsAction('publish'))void foregroundRead(()=>prepare('publish'))};
for(const b of document.querySelectorAll('[data-action]'))b.onclick=()=>{if(allowsAction(b.dataset.action))void foregroundRead(()=>prepare(b.dataset.action))};
for(const i of document.querySelectorAll('input'))i.oninput=()=>{
 if(edge&&creatorFields.includes(i.id)){saveTerms();error=null;}
 render();
};
$('editDraft')?.addEventListener('click',()=>{if(!locked){editingTerms=true;render();}});
$('saveDraft')?.addEventListener('click',()=>{if(!locked&&!termsError()){saveTerms();editingTerms=false;render();}});
$('renewStart')?.addEventListener('click',()=>{if(!locked){setNewStart();saveTerms();error=null;render();}});
$('memberPeriod').onchange=()=>void refresh();
$('newSession').onclick=async()=>{if(locked||!confirm(t('newConfirm')))return;locked=true;render();
 try{await api('/api/new-session',{});await refresh();}catch(e){error=e.message;}finally{locked=false;render();}};
$('walletPicker').onfocus=walletOptions;
$('connect').onclick=async()=>{if(!started||locked)return;funding=null;walletOptions();locked=true;error=null;render();
 try{if(state?.demoRoom&&(view==='creator'||view==='member')){managedRole=view;await refresh();return;}
 resetMemberUI();if(edge){pane=view==='creator'?'connect':'switch';verifiedHash=null;historicalRead=false;memberGate=null;enteringCard=null;receipt=null;draft=null;progress=null;exported=null;tries=0;if(timer)clearTimeout(timer);timer=null;}
 await session.connect(window.cardano,$('walletPicker').value);emptyAccount=!!session.current?.empty;stakeError=null;if(edge)restoreTerms();if(!session.current)error=$('walletPicker').value?'badWallet':'noExtension';await foregroundRead(refresh);}finally{locked=false;render()}};
$('disconnect').onclick=()=>{session.disconnect();resetMemberUI();if(edge){pane=view==='creator'?'connect':'switch';verifiedHash=null;historicalRead=false;memberGate=null;enteringCard=null;restoreTerms();receipt=null;draft=null;progress=null;exported=null;if(timer)clearTimeout(timer);timer=null;}managedRole=null;error=null;void foregroundRead(refresh)};
if(guided){
 $('manualNext').onclick=()=>{const target=nextPane();if(target)moveTo(target)};
 $('backAmount').onclick=()=>{if(!locked&&!foreground&&pane==='review'&&!priorMember()&&!pendingMember())moveTo('amount')};
 $('manageExisting').onclick=()=>{if(!locked&&!foreground&&pane==='amount'&&memberMayJoin())moveTo('manage')};
 $('goMember').onclick=()=>{
  if(locked||foreground||pane!=='published'||exported?.closed||!exported||exported.owner!==session.current?.address)return;
  if(merchantCreation){
   const raw=JSON.stringify({network:'preprod',plan:exported.plan,planPolicyId:exported.policy});
   try{
    const active=session.current;
    sessionStorage.setItem('dyad-v2-returned-plan',raw);
    sessionStorage.setItem('dyad-v2-returned-wallet',JSON.stringify({
     provider:active.id,address:active.address,expires:Date.now()+120_000
    }));
   }catch{}
   location.assign('/v2/merchant');return;
  }
  roleChange=true;history.replaceState(null,'',exported.url);
  pane='switch';verifiedHash=null;historicalRead=false;
  session.disconnect();restoreTerms();memberGate=null;memberManagement=false;enteringCard=null;
  receipt=null;draft=null;progress=null;error=null;if(timer)clearTimeout(timer);timer=null;
  view='member';render();$('switchHeading').focus();void foregroundRead(refresh);
 };
 $('memberUnlocked').addEventListener('animationend',()=>{enteringCard=null;$('memberUnlocked').dataset.enter='false';});
}
const mark=document.createElement('div');mark.id='successMark';mark.className='success-mark';mark.hidden=true;mark.setAttribute('aria-hidden','true');
dialog.prepend(mark);
for(const progressMark of document.querySelectorAll('.progress-mark'))progressMark.append(halves());
$('publishBadge')?.append(halves('still'));
if(edge){setNewStart();setInterval(()=>{if(view==='creator'&&!locked)render();},5000);}
let creatorWalletResume;
if(merchantCreation)try{
 const key='dyad-v2-creator-wallet', raw=sessionStorage.getItem(key);
 sessionStorage.removeItem(key);
 if(raw?.length<500){
  const hint=JSON.parse(raw), now=Date.now();
  if(/^[\w.-]{1,80}$/.test(hint.provider??'') && /^00[a-f0-9]{112}$/.test(hint.address??'') &&
     Number.isSafeInteger(hint.expires) && hint.expires>now && hint.expires<=now+120_000) creatorWalletResume=hint;
 }
}catch{}
async function restoreRegisteredWallet(hint){
 locked=true;
 render();
 try{
  const extensions=window['cardano'];
  const provider=extensions?.[hint.provider];
  if(!Object.hasOwn(extensions??{},hint.provider)||typeof provider?.isEnabled!=='function'||!await provider.isEnabled()) throw Error();
  if(Date.now()>=hint.expires) throw Error();
  await session.connect(extensions,hint.provider);
  const identity=await session.snapshot({identityOnly:true});
  if(identity.networkId!==0||identity.changeAddress!==hint.address) throw Error();
  $('walletPicker').value=hint.provider;
  emptyAccount=!!session.current.empty;
  restoreTerms();
 }catch{
  session.disconnect();
  error='merchantWalletReconnect';
 }finally{
  locked=false;
 }
 await foregroundRead(refresh);
}
function startExperience(){
 started=true;$('prep').hidden=true;
 const main=document.querySelector('main.shell');main.hidden=false;
 walletOptions();periods('memberPeriod');periods('creatorPeriod');render();
 // Announce the step, not the entire app. Never focus the main layout container.
 if(guided){
  const title=pane==='switch'?$('switchHeading'):$('walletStart').querySelector('h1');
  title.tabIndex=-1;
  title.focus({preventScroll:true});
  if(window.scrollY>0)window.scrollTo(0,0);
 }
 if(creatorWalletResume){
  const hint=creatorWalletResume;
  creatorWalletResume=null;
  void restoreRegisteredWallet(hint);
 }else void foregroundRead(refresh);
}
$('beginDemo').onclick=()=>{if(!started)startExperience()};
if(started)startExperience();else render();
