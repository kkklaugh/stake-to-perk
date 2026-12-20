const copy={
 mode:['唯讀','Read only'],title:['商家總覽','Merchant overview'],refresh:['重新查詢','Refresh'],
 plan:['公開方案','Public plan'],min:['最低質押額','Minimum stake'],periods:['總期數','Periods'],
 duration:['每期區塊數','Blocks per period'],block:['查證區塊','Verified at block'],
 proof:['查看發布交易 ↗','Publication transaction ↗'],
 members:['會員人數','Members'],income:['實收質押獎勵','Rewards received'],unknown:['未驗證','Unverified'],
 memberInfo:['目前只核對方案規則。仍需核對會員加入、退出及各期資格，才能統計有效會員。','Counting active members requires verified joins, exits and eligibility for each period.'],
 incomeInfo:['尚未核對各期質押快照、獎勵入帳及提領紀錄。會員本金不計入收益。','Stake snapshots, reward credits and withdrawals are unverified. Member principal is excluded.'],
 note:['僅顯示公開測試方案。此頁不連接錢包，也不變更會員權限。','Public test plan only. This page does not connect to wallets or change access.'],
 loading:['查詢中','Checking'],failed:['無法查證','Unavailable'],empty:['未列出方案','No plan listed'],
 active:['進行中','Active'],ended:['已結束','Ended'],upcoming:['尚未開始','Upcoming'],
 loadingInfo:['正在核對 Preprod 公開方案。','Checking the public plan on Preprod.'],
 failedInfo:['暫時無法核對方案資料，請稍後重新查詢。','We could not verify the plan. Try again shortly.'],
 emptyInfo:['公開清單目前沒有提供方案。','The public listing returned no plans.'],
 activeInfo:['方案仍在進行。能否加入須另行核對開放區塊。','The plan is running. Joining depends on the opening block.'],
 endedInfo:['最後一期已結束，無法再加入此方案。','The final period has ended. This plan is closed to new members.'],
 upcomingInfo:['尚未到第一期的開放區塊。','The first opening block has not been reached.']
};
const byId=id=>document.getElementById(id);
let locale=0, state='loading', plan;
function sync(){
 try{locale=localStorage.getItem('dyad-language')==='en'?1:0}catch{}
 render();
}
const t=k=>copy[k][locale];
function render(){
 document.documentElement.lang=locale?'en':'zh-Hant';
 document.title=t('title')+' · Stake to Perk';
 byId('lang').textContent=locale?'中文':'EN';
 document.querySelectorAll('[data-k]').forEach(el=>el.textContent=t(el.dataset.k));
 byId('status').textContent=t(state);
 byId('message').textContent=t(state+'Info');
 byId('refresh').setAttribute('aria-disabled',String(state==='loading'));
 byId('facts').hidden=!plan;
 if(!plan){byId('tx').removeAttribute('href');return}
 const fmt=new Intl.NumberFormat(document.documentElement.lang,{maximumFractionDigits:6});
 byId('min').textContent=fmt.format(Number(plan.minimumLovelace)/1e6)+' tADA';
 byId('periods').textContent=fmt.format(plan.periodCount);
 byId('duration').textContent=fmt.format(plan.blocksPerPeriod);
 byId('height').textContent=t('block')+' #'+fmt.format(plan.observedAtBlock);
 byId('tx').href='https://preprod.cardanoscan.io/transaction/'+plan.publicationTxHash;
}
function checked(data){
 if(data?.network!=='preprod'||!Array.isArray(data.plans))throw Error();
 if(!data.plans.length)return null;
 const p=data.plans[0];
 const positive=n=>Number.isSafeInteger(n)&&n>0;
 if(data.plans.length!==1||p?.network!=='preprod'||!(/^[a-f0-9]{56}$/).test(p.id)||
    !(/^[a-f0-9]{64}$/).test(p.publicationTxHash)||!(/^[1-9][0-9]*$/).test(p.minimumLovelace)||
    ![Number(p.minimumLovelace),p.firstOpeningBlock,p.observedAtBlock,p.periodCount,p.blocksPerPeriod,p.endBlockExclusive].every(positive)||
    p.endBlockExclusive!==p.firstOpeningBlock+p.periodCount*p.blocksPerPeriod||
    p.status!==(p.observedAtBlock<p.firstOpeningBlock?'upcoming':p.observedAtBlock<p.endBlockExclusive?'active':'ended'))throw Error();
 return p;
}
async function refresh(){
 plan=null;
 state='loading';
 render();
 try{
  const res=await fetch('/v1/plans',{credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(20000)});
  if(!res.ok)throw Error();
  plan=checked(await res.json());
  state=plan?.status??'empty';
 }catch{state='failed'}
 render();
}
byId('lang').onclick=()=>{
 locale=1-locale;
 try{localStorage.setItem('dyad-language',locale?'en':'zh')}catch{}
 render();
};
byId('refresh').onclick=()=>{if(state!=='loading')refresh()};
window.addEventListener('storage',e=>{if(e.key==='dyad-language')sync()});
sync();
refresh();
