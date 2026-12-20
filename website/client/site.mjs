const total=document.querySelector('#balance');
const message=document.querySelector('#state');
const button=document.querySelector('#refresh');
const fmt=new Intl.NumberFormat('en-US');
let working=false;
function format(n){const value=BigInt(n);const rest=(value%1000000n).toString().padStart(6,'0').replace(/0+$/,'');return fmt.format(value/1000000n)+(rest?'.'+rest:'');}
function utc(t){return new Intl.DateTimeFormat(zh?'zh-TW':'en-GB',{timeZone:'UTC',dateStyle:'medium',timeStyle:'short'}).format(new Date(t))+' UTC';}
async function refresh() {
 if(working)return;working=true;result=null;showStatus();button.disabled=true;
 try {
  const response=await fetch('/api/stake-exchange',{signal:AbortSignal.timeout(19000)});
  const j=await response.json();
  if(!response.ok||j.network!=='preprod'||j.status!=='verified'||!/^[0-9]{1,31}$/.test(j.lovelace??'')||!Number.isSafeInteger(j.observedTipBlock)) {
   total.textContent='—';
   result={last:j.lastVerifiedAt};
  } else {
   utc(j.observedAt);
   total.textContent=format(j.lovelace);result={time:j.observedAt,tip:j.observedTipBlock};
  }
 } catch {total.textContent='—';result={};}
 finally{working=false;button.disabled=false;showStatus();}
}
const translations={
 "From a plan to a membership":"從方案到會員",
 "Browse the directory":"開啟商家目錄",
 "Browse creators":"逛商家",
 "Choose a plan":"選方案",
 "Stake for membership":"質押換會員",
 "Merchant overview":"商家總覽",
 "Open a storefront to see what the creator offers.":"查看商家提供的方案。",
 "Plan terms":"方案規則",
 "Minimum stake and subscription periods":"最低質押額與訂閱期數",
 "Check the terms and availability before you connect.":"連接錢包前先查看規則與開放狀態。",
 "Your spending key":"你的支付憑證",
 "Creator staking rights":"創作者的質押權",
 "Your payment credential keeps control of the principal.":"本金仍由你的支付憑證控制。",
 "How does a membership unlock?":"訂閱後，網站怎麼開門？",
 "See how a creator can check membership with Dyad while keeping content on their own site.":"看看創作者如何透過 Dyad 核對會員資格，內容仍留在自己的網站。",
 "Try the access demo":"體驗會員門禁",

 "Creator API":"創作者 API",
 "Bring membership to your site":"把會員方案放上你的網站",
 "Publish a plan, share an invitation and display public terms with the read-only API.":"發布方案、分享邀請，並用唯讀 API 顯示公開方案條款。",
 "Creator guide":"創作者教學",
 "Creator walkthrough":"創作者操作步驟",
 "Set up your wallet":"連接創作者錢包",
 "Set the terms":"設定金額與期程",
 "Publish and share":"發布並分享邀請",
 "Read the API":"讀取公開 API",
 "Display a plan card":"顯示方案卡片",
 "Create a Preprod plan →":"前往 Preprod 建立方案 →",
 "Walkthrough only · No transactions":"操作示意 · 不會送出交易",
 "Previous step":"上一步",
 "Next step":"下一步",
 "Try the read-only API":"試用唯讀 API",
 "Only this site’s public Preprod example is listed. It has ended. Plans you create stay accessible by invitation and are not added here.":"這裡只列出本站已結束的 Preprod 公開範例。你建立的方案仍透過邀請連結分享，不會自動列入清單。",
 "Integration guide & code":"串接方法與範例程式碼",
 "From your server, fetch the list and use the 56-character policy ID to read one plan. Browser requests are same-origin. No wallet or API key is needed for these reads.":"從你的伺服器讀取清單，再用 56 碼的政策 ID 查詢單一方案。瀏覽器僅支援同源請求。讀取公開資料不需要連接錢包或提供 API 金鑰。",
 "The service checks the plan NFT and registry terms against Preprod. The schedule uses blocks. Status alone cannot establish whether someone can join, access content or claim a perk.":"服務會在 Preprod 核對方案 NFT 和鏈上條款。期程以區塊為準，status 只代表期程狀態，不能用來判定能否加入、讀取會員內容或領取福利。",
 "400 · Invalid ID. 404 · Plan not listed. 405 · Use GET. 503 · Verification unavailable, retry later.":"400 · ID 格式錯誤。404 · 未列出此方案。405 · 請用 GET。503 · 暫時無法核對，請稍後重試。",
 "For your own plan, copy the full invitation after publication and paste it into your site’s membership button. Keep the #plan= part intact.":"要分享自己的方案，請在發布完成後複製邀請連結，貼到網站的訂閱按鈕，完整保留 #plan= 與後面的內容。",
  "On-chain dashboard": "鏈上儀表板",
  "Roadmap": "發展路線",
  "Cardano Preprod": "Cardano Preprod 測試網",
  "Support creators.": "支持創作者。",
  "Keep your ADA.": "掌握自己的 ADA。",
  "A membership backed by staking rights. You keep control of your principal; the creator gets control of delegation and any rewards from the plan’s staking credential.": "用質押權取得會員資格。你保有本金支配權，創作者管理方案質押憑證的委託與相關獎勵。",
  "Start Preprod experience": "開始 Preprod 體驗",
  "Watch the demo": "觀看示範",
  "Preprod dashboard": "Preprod 儀表板",
  "Refresh": "重新整理",
  "Cumulative subscription volume": "累計訂閱體驗金額",
  "Checking Cardano Preprod…": "正在查詢 Cardano Preprod…",
  "Try without a wallet": "免錢包體驗",
  "View recorded transactions": "查看交易紀錄",
  "See the full interaction": "觀看完整操作",
  "Set up a plan, preview it live, then switch to the member’s side.": "建立方案並即時預覽，再切換到會員端。",
  "31-second demo": "31 秒示範",
  "Download MP4": "下載 MP4",
  "The video shows a recorded walkthrough. Open the Preprod app to connect a testnet wallet and submit transactions.": "這是預錄示範。進入 Preprod 後即可連接測試網錢包並送出交易。",
  "One address, two rights": "一個地址，兩種權利",
  "Member": "會員",
  "You control the ADA.": "你掌控 ADA。",
  "Your payment credential controls spending. You can exit without the creator’s approval.": "付款憑證決定誰能動用本金。你可以自行退出，無需創作者同意。",
  "Creator": "創作者",
  "You control the stake.": "你管理質押。",
  "Set the membership threshold and offer a perk. Your staking credential controls delegation and any associated rewards.": "設定會員門檻並提供福利。你的質押憑證管理委託與相關獎勵。",
  "Recorded Preprod transactions": "Preprod 交易紀錄",
  "Review the completed test run on Cardanoscan.": "前往 Cardanoscan 核對已完成的測試流程。",
  "Testnet receipts": "測試網回執",
  "Join": "加入",
  "Grant": "發放福利",
  "Redeem": "兌換福利",
  "Exit": "退出",
  "From ADA staking to subscriptions anyone can use.": "從 ADA 質押走向人人可用的訂閱服務。",
  "Phase 1": "第一階段",
  "Current Focus": "目前重點",
  "Use Cardano’s native dual credentials to separate spending from staking.": "使用 Cardano 原生雙憑證，分開管理付款權與質押權。",
  "Keep control of your ADA and use staking rewards for memberships and subscriptions.": "自己掌握 ADA，用質押獎勵取得會員資格與訂閱服務。",
  "Finish end-to-end Preprod testing before moving toward Mainnet.": "先完成 Preprod 端到端測試，再評估主網上線。",
  "Phase 2": "第二階段",
  "Planned": "規劃中",
  "Expand to Cardano native tokens, starting with stablecoins.": "從穩定幣開始，擴展到 Cardano 原生代幣。",
  "Research established DeFi protocols such as Liqwid for their existing infrastructure and security controls.": "研究 Liqwid 等成熟 DeFi 協定的基礎設施與安全機制。",
  "Explore separating rights to principal and yield without Dyad taking custody.": "探索如何分離本金與收益權，讓使用者自行保管資產。",
  "Study automated yield settlement and merchant payments.": "研究收益自動結算與商家付款。",
  "Phase 3": "第三階段",
  "Future": "未來方向",
  "Beyond Crypto": "走出加密貨幣圈",
  "Sign up or sign in with Google and get a non-custodial wallet of your own.": "透過 Google 註冊或登入，取得自己掌管的錢包。",
  "Enable card top-ups and fiat deposits and withdrawals for stablecoins only. No ADA top-ups.": "僅為穩定幣提供刷卡儲值與法幣出入金，不支援 ADA 儲值。",
  "Make Dyad usable without prior crypto experience.": "讓沒有加密貨幣經驗的人也能使用 Dyad。",
  "Own your assets. Spend your yield.": "掌握資產，運用收益。",
  "Hide the complexity, not the ownership.": "簡化操作，保留所有權。",
  "View source on GitHub ↗": "在 GitHub 查看原始碼 ↗",
  "Cardano Testnet · test ADA only": "Cardano 測試網 · 僅使用測試 ADA",
  "Refresh subscription total": "更新累計金額",
  "Dyad product demonstration": "Dyad 產品操作示範",
  "A Cardano Preprod demo of creator memberships powered by staking rights, not a payment of principal.": "在 Cardano Preprod 上使用質押權取得會員資格，自己掌管本金。",
  "Join transaction on Cardanoscan": "在 Cardanoscan 查看加入交易",
  "Grant transaction on Cardanoscan": "在 Cardanoscan 查看發放福利交易",
  "Redeem transaction on Cardanoscan": "在 Cardanoscan 查看兌換福利交易",
  "Exit transaction on Cardanoscan": "在 Cardanoscan 查看退出交易"
};
const toggle=document.querySelector('#language');
let zh=false,result=null;
const labels=[];
const nodes=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(nodes.nextNode()){
 const node=nodes.currentNode, original=node.data, key=original.trim();
 if(Object.hasOwn(translations,key))labels.push(()=>{node.data=zh?original.replace(key,translations[key]):original;});
}
for(const attr of ['title','aria-label','content']){
 for(const node of document.querySelectorAll('['+attr+']')){
  const key=node.getAttribute(attr);
  if(Object.hasOwn(translations,key))labels.push(()=>node.setAttribute(attr,zh?translations[key]:key));
 }
}
function showStatus(){
 if(!result)message.textContent=zh?'正在查詢 Cardano Preprod…':'Checking Cardano Preprod…';
 else if('tip' in result)message.textContent=(zh?'已核對於 ':'Checked ')+utc(result.time)+(zh?' · 節點最新區塊 #':' · node tip #')+fmt.format(result.tip);
 else message.textContent=(zh?'暫時無法取得鏈上資料。':'Chain data temporarily unavailable.')+(Number.isFinite(Date.parse(result.last))?(zh?' 上次核對於 ':' Last verified ')+utc(result.last):'');
}
const updateGuide=guide();
function applyLanguage(value){
 zh=value==='zh';
 document.documentElement.lang=zh?'zh-Hant':'en';
 toggle.textContent=zh?'EN':'中文';
 toggle.setAttribute('aria-label',zh?'Switch to English':'切換中文');
 labels.forEach(update=>update());
 updateGuide();
 showStatus();
}
function syncLanguage(){
 let value=navigator.language.startsWith('zh')?'zh':'en';
 try{value=localStorage.getItem('dyad-language')??value;}catch{}
 applyLanguage(value);
}
toggle.onclick=()=>{applyLanguage(zh?'en':'zh');try{localStorage.setItem('dyad-language',zh?'zh':'en');}catch{}};
window.addEventListener('pageshow',e=>{if(e.persisted)syncLanguage()});
window.addEventListener('storage',e=>{if(e.key==='dyad-language')syncLanguage()});
syncLanguage();
button.addEventListener('click',refresh);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
if(document.visibilityState!=='hidden')refresh();
setInterval(()=>{if(!document.hidden)refresh()},60000);

// Creator walkthrough. The animation never calls a wallet or the transaction API.
function guide(){
 const root=document.querySelector('#creator-api');
 if(!root)return ()=>{};
 const el=id=>document.getElementById(id);
 const steps=Array.from(root.querySelectorAll('.guide-steps button'));
 const player=root.querySelector('.guide-player');
 const reduced=window.matchMedia?.('(prefers-reduced-motion: reduce)');
 const choose=(en,tw)=>zh?tw:en;
 const labels=[
 ['Open the Preprod experience. Connect a dedicated creator account with test ADA, then approve registration and delegation only if prompted.','進入 Preprod 體驗，連接已領取測試幣的創作者帳戶。依提示完成註冊與委託，已完成的步驟可直接繼續。'],
 ['Choose a minimum, local start time, period length and count. Review Settings in your wallet. The terms take effect when you publish.','填寫最低質押額、當地開始時間、每期長度和期數。首次使用時核對並簽署 Settings，金額與期程會在發布時生效。'],
 ['Preview the terms and fee. Sign in your wallet and wait for confirmation. Copy the invitation to your site’s membership button, including #plan=.','預覽條款與費用，在錢包簽名。等方案上鏈確認後，複製完整邀請連結，貼到自己網站的訂閱按鈕，保留 #plan= 後的內容。'],
 ['For a public example, select Read example below. GET /v1/plans returns the list. Use a policy ID to request details. Your private invitation stays separate.','想了解公開資料怎麼串接？按下方「讀取範例」，用 GET /v1/plans 取得清單，再以政策 ID 查詢詳情。私人邀請不會列入清單。'],
 ['Render the returned fields. This public example has ended. Show its minimum and hide the join button. For your own offer, use the invitation from step 3.','將回傳欄位放入方案卡。這個公開範例已截止，因此顯示門檻並隱藏加入按鈕。要讓會員加入你的方案，請使用第 3 步的邀請連結。']
 ];
 let at=0,playing=false,done=false,timer,remaining=6500,since,readState='',data=null,copyState='';
 const row=(a,b)=>'<div class="mini-row"><span>'+a+'</span><b>'+b+'</b></div>';
 const pill=(a,b)=>'<span class="mini-pill"><span>'+a+'</span><span>'+b+'</span></span><i class="mini-pointer"></i>';
 let displayedStep, guideMotion;
 function draw(){
  if(displayedStep!=null&&displayedStep!==at&&!reduced?.matches){
   guideMotion?.cancel();
   guideMotion=player.animate?.([{opacity:.45,transform:'translateY(9px)'},{opacity:1,transform:'none'}],{duration:340,easing:'ease-out'});
  }
  displayedStep=at;
  const scenes=[
   '<strong>Stake to Perk</strong>'+row(choose('Creator account','創作者帳戶'),'Preprod · A')+pill(choose('Connect wallet','連接錢包'),choose('Connected','已連接')),
   '<strong>Studio Access</strong>'+row(choose('Minimum','最低質押額'),'500 tADA')+row(choose('Schedule','期程'),choose('240 min × 12','240 分鐘 × 12'))+pill(choose('Preview plan','預覽方案'),choose('Review in wallet','在錢包核對')),
   '<strong>'+choose('Published on Preprod','方案已在 Preprod 發布')+'</strong>'+row(choose('Invitation','邀請連結'),'/demo#plan=…')+pill(choose('Copy invitation','複製邀請連結'),choose('Link copied ✓','已複製連結 ✓')),
   '<strong>GET /v1/plans</strong>'+['{','  "minimumLovelace": "5000000",','  "status": "ended",','  "nextOpeningBlock": null','}'].map((v,i)=>'<code class="mini-field" style="--delay:'+(0.35+i*.46)+'s">'+v+'</code>').join(''),
   '<strong>'+choose('Public example','公開範例')+'</strong>'+row(choose('Minimum','最低質押額'),'5 tADA')+row(choose('Periods','期數'),'2')+'<span class="mini-pill mini-end">'+choose('Ended · No further openings','已結束 · 無下次開放時間')+'</span>'
  ];
  steps.forEach((s,i)=>{if(at===i)s.setAttribute('aria-current','step');else s.removeAttribute('aria-current')});
  el('guide-number').textContent='0'+(at+1)+' / 05';
  el('guide-scene').innerHTML='<div class="mini">'+scenes[at]+'</div>';
  el('guide-text').textContent=choose(...labels[at]);
  el('guide-back').disabled=at===0;el('guide-next').disabled=at===steps.length-1;
  controls();
 }
 function controls(){
  player.toggleAttribute('data-paused',!playing);
  el('guide-play').textContent=playing?choose('Pause','暫停'):done?choose('Replay','重新播放'):remaining<6500?choose('Resume','繼續播放'):choose('Play walkthrough','播放操作教學');
 }
 function schedule(){
  clearTimeout(timer);since=performance.now();
  timer=setTimeout(()=>{
   remaining=6500;
   if(at===steps.length-1){playing=false;done=true;controls();return}
   at++;draw();schedule();
  },remaining);
 }
 function pause(){
  if(!playing)return;
  remaining=Math.max(0,remaining-(performance.now()-since));clearTimeout(timer);playing=false;controls();
 }
 function jump(i){
  clearTimeout(timer);at=i;done=false;remaining=6500;
  playing=!reduced?.matches;draw();if(playing)schedule();
 }
 el('guide-play').onclick=()=>{
  if(playing)return pause();
  if(done){at=0;done=false;draw()}
  playing=true;controls();schedule();
 };
 steps.forEach((s,i)=>s.onclick=()=>jump(i));
 el('guide-back').onclick=()=>jump(at-1);
 el('guide-next').onclick=()=>jump(at+1);
 document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
 reduced?.addEventListener?.('change',pause);
 function resultText(){
  const out=el('api-result');out.hidden=!readState;
  el('api-run').disabled=readState==='loading';
  el('api-run').textContent=readState==='loading'?choose('Checking…','核對中…'):choose('Read example','讀取範例');
  el('api-copy').textContent=copyState==='ok'?choose('Copied ✓','已複製 ✓'):copyState==='select'?choose('Select code below','請選取下方程式碼'):choose('Copy code','複製程式碼');
  if(readState==='success'){
   const state={upcoming:choose('Upcoming','尚未開始'),active:choose('In progress','期程進行中'),ended:choose('Ended','已結束')};
   out.textContent=['Preprod',state[data.status],choose('Minimum ','最低額 ')+format(data.minimumLovelace)+' tADA',choose('Periods ','期數 ')+data.periodCount,choose('Block #','核對區塊 #')+fmt.format(data.observedAtBlock)].join('  ·  ');
  }else out.textContent=readState==='loading'?choose('Checking the registry and chain tip…','正在核對鏈上方案與最新區塊…'):readState==='error'?choose('Unable to verify the example. Try again later.','暫時無法核對範例，請稍後再試。'):'';
 }
 el('api-run').onclick=async()=>{
  if(readState==='loading')return;
  pause();readState='loading';resultText();
  try{
   const res=await fetch('/v1/plans',{signal:AbortSignal.timeout(20000)});
   if(!res.ok)throw Error();
   const json=await res.json(),item=json.plans?.[0];
   if(json.network!=='preprod'||item?.network!=='preprod'||!['upcoming','active','ended'].includes(item.status)||!/^\d+$/.test(item.minimumLovelace)||!Number.isSafeInteger(item.periodCount)||!Number.isSafeInteger(item.observedAtBlock))throw Error();
   data=item;readState='success';
  }catch{data=null;readState='error'}
  resultText();
 };
 el('api-copy').onclick=async()=>{
  try{await navigator.clipboard.writeText(el('api-code').textContent);copyState='ok'}
  catch{copyState='select';const range=document.createRange();range.selectNodeContents(el('api-code'));const selection=getSelection();selection.removeAllRanges();selection.addRange(range)}
  resultText();
 };
 return ()=>{draw();resultText()};
}
