import {discoverWallets,WalletSession} from "/wallet.mjs";
const $=id=>document.getElementById(id),session=new WalletSession();
let state=null,member=null,preview=null,busy=false,connecting=false,refreshId=0,view="member";
const messages={connected:"Wallet connected. Checking Preprod…",empty:"Connected. No ordinary test ADA found; you can still look up a previous stake.","wrong-network":"Please switch your wallet to Preprod, then reconnect.",denied:"Connection declined. You can try again whenever you’re ready.",missing:"No wallet found. Install or open Typhon or another CIP-30 wallet, then select Find wallets.",error:"Could not connect. Open your wallet and try again.",cancelled:"Connection cancelled."};
const ada=x=>x==null?"—":(Number(x)/1_000_000).toLocaleString(undefined,{maximumFractionDigits:6})+" tADA";
const actionNames={join:"Support the creator",exit:"Withdraw your stake",redeem:"Redeem your perk",grant:"Grant a member perk",register:"Register and delegate",delegate:"Change delegation",settings:"Set up membership rules",publish:"Publish membership plan",pause:"Propose pause",unpause:"Propose resume","apply-settings":"Apply membership rule change",rewards:"Withdraw staking rewards"};
const actionDescriptions={join:"Your stake goes to an address only you can spend from. The creator gets delegation and any staking reward rights, not control of your funds.",exit:"All your confirmed staked ADA returns to your own wallet, less the network fee. No creator approval is needed.",redeem:"Redeem one granted perk for this period. Your principal is not spent.",grant:"Issue one perk based on the member’s confirmed balance at the opening block.",register:"Register your dedicated stake credential and delegate to a Preprod pool.",delegate:"Update your dedicated stake credential’s pool delegation.",settings:"Set up the rules governing perk grants and redemptions. These rules cannot block member withdrawals.",publish:"Create an immutable plan using your chosen minimum stake and period schedule.",pause:"Propose pausing perk grants and redemptions; member withdrawals remain available.",unpause:"Propose reopening perk grants and redemptions.","apply-settings":"Apply the confirmed proposed change.",rewards:"Withdraw the confirmed rewards available to your stake credential."};
async function api(path,body){const r=await fetch(path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||"Request failed");return j;}
function wallets(){const old=$("wallets").value,items=discoverWallets(window.cardano);$("wallets").replaceChildren();for(const w of items){const o=document.createElement("option");o.value=w.id;o.textContent=w.name;$("wallets").append(o);}if(!items.length){const o=document.createElement("option");o.value="";o.textContent="No wallet";$("wallets").append(o);}else if(items.some(w=>w.id===old))$("wallets").value=old;}
function report(text,tone="info",scroll=false){const el=$("result");el.hidden=!text;el.textContent=text;el.dataset.tone=tone;if(scroll&&text)el.scrollIntoView({block:"nearest",behavior:"smooth"});}
function clear(){preview=null;$("preview").hidden=true;}
function setView(next){if(!["member","creator","proof"].includes(next)||view===next)return;view=next;clear();report("");for(const panel of document.querySelectorAll("[data-panel]"))panel.hidden=panel.dataset.panel!==view;for(const b of document.querySelectorAll("[data-view]")){const active=b.dataset.view===view;b.classList.toggle("active",active);b.setAttribute("aria-pressed",String(active));}render();}
function periodsFor(id,count){const el=$(id),last=el.value;const n=Math.max(1,Math.min(12,count||1));if(el.options.length!==n){el.replaceChildren();for(let i=0;i<n;i++){const o=document.createElement("option");o.value=String(i);o.textContent=`Period ${i+1}`;el.append(o);}el.value=Number(last)<n?last:"0";}}
function addProof(stat,value,label){const box=document.createElement("div"),strong=document.createElement("strong"),span=document.createElement("span");box.className="proof-stat";strong.textContent=value;span.textContent=label;box.append(strong,span);stat.append(box);}
function renderProof(e){const stats=$("proofSummary"),links=$("proofLinks");stats.replaceChildren();links.replaceChildren();if(!e){const p=document.createElement("p");p.className="muted";p.textContent="No confirmed demonstration record is loaded.";stats.append(p);return;}
 if(e.principal!=null)addProof(stats,ada(e.principal),"Member stake in real demo");
 if(e.independentVerification?.principalReturned!=null)addProof(stats,ada(e.independentVerification.principalReturned),"Returned to member, after fee");
 if(e.period1?.status==="below-minimum")addProof(stats,ada(e.period1.snapshot?.balance),"Next opening after exit · not renewed");
 for(const [k,title] of [["stakeRegistrationDelegationTx","Stake setup"],["settingsTx","Rules published"],["joinTx","Member joined"],["grantTx","Perk granted"],["redeemTx","Perk redeemed"],["exitTx","Stake withdrawn"]]){if(typeof e[k]!=="string"||!/^[a-f0-9]{64}$/i.test(e[k]))continue;const a=document.createElement("a");a.textContent=title+" ↗";a.href="https://preprod.cardanoscan.io/transaction/"+e[k];a.target="_blank";a.rel="noopener noreferrer";links.append(a);}
}
function render(){
 const connected=!!session.current,plan=state?.plan,registry=state?.registry,stake=state?.stakeStatus,tip=state?.tip?.height;
 periodsFor("period",plan?.terms.periods);periodsFor("creatorPeriod",plan?.terms.periods);
 const creator=!!(member?.payment&&plan&&member.payment===plan.terms.creator),period=Number($("period").value),hasTip=Number.isFinite(tip);
 const closed=!!(plan&&hasTip&&tip>=plan.terms.firstHeight+plan.terms.periods*plan.terms.periodBlocks);
 const eligible=member?.eligibility,entry=registry?.entitlements?.find(e=>e.member===member?.payment&&Number(e.period)===period);
 $("disconnect").hidden=!connected;$("disconnect").disabled=busy;
 $("connect").textContent=connecting?"Connecting…":connected?"Reconnect":"Connect wallet";
 $("connect").disabled=busy||connecting;
 $("wallets").disabled=busy||connecting;$("walletRefresh").disabled=busy||connecting;
 $("accountDetails").hidden=!connected||!$("account").textContent;
 $("networkBadge").textContent=state?.previewOnly?"Preprod · Preview only":"Preprod · Test ADA";
 $("newPlan").hidden=Boolean(plan);$("newSession").hidden=!plan;$("sessionHint").hidden=!plan;$("sessionHint").textContent=closed?"The example has ended. Start a fresh local session to create your own plan.":"A plan is already selected. Start another only after returning any member test stake; on-chain plans are not deleted.";$("settingsActions").hidden=!state?.settings;
 const own=member?.ownStake;$("creatorSetupStatus").textContent=connected?(own?.known?(own.registered&&own.pool?"Creator stake account: registered and delegated.":"Creator stake account: registration or delegation still needed."):"Creator stake status unconfirmed. Refresh after the certificate is indexed.")+" "+(state?.settingsStatus==="live"?"Membership rules confirmed.":state?.settings?"Rules awaiting confirmation.":"Membership rules not created yet."):"Connect a dedicated Preprod creator account first.";
 $("settingsStatus").textContent=state?.settings?("Rules "+state.settingsStatus+" · "+(state.paused===true?"perks paused":state.paused===false?"perks open":"status unknown")+(state.pendingSettings?" · pending change":"")):"";
 $("planMinimum").textContent=plan?ada(plan.terms.minimum):"—";
 $("planStatus").textContent=plan?(closed?"Completed testnet plan":!registry?"Waiting for plan confirmation":hasTip&&tip<plan.terms.firstHeight?"Upcoming membership plan":"Membership plan · "+plan.terms.periods+" periods"):state?"No plan published yet":"Checking the testnet plan…";
 $("planNotice").hidden=!closed&&state?.paused!==true;
 $("planNotice").textContent=closed?(state?.previewOnly?"This demo plan is complete. Stake previews remain available; no new perk will be earned.":"This plan has finished. A creator must publish a new plan for new memberships; you can still withdraw any existing funds."):"New perk grants and redemptions are temporarily paused. You can still withdraw your funds yourself.";
 $("creatorPlanStatus").textContent=plan?((closed?"This plan has completed":registry?"Plan published and confirmed":"Plan awaiting confirmation")+". "+ada(plan.terms.minimum)+" minimum, "+plan.terms.periods+" periods."+(connected&&!creator&&member?.payment?" Connected wallet is not this plan’s creator.":"")):"Start a new plan with your dedicated creator wallet.";
 $("planDetails").textContent=plan?"Plan NFT: "+state.scripts?.policyId+"\nRegistry: "+state.scripts?.stateAddress+"\nMinimum: "+ada(plan.terms.minimum)+"\nFirst opening block: "+plan.terms.firstHeight+" · "+plan.terms.periods+" periods of "+plan.terms.periodBlocks+" blocks\nCreator payment key: "+plan.terms.creator+"\nPlan stake key: "+plan.terms.stake+"\nStake address: "+plan.stakeAddress:"No plan selected.";
 $("memberDetails").textContent=member?.hybrid?"Membership address: "+member.hybrid+"\nPrincipal payment key: "+member.rights.principalPaymentKey+"\nCreator stake key: "+member.rights.delegationRewardsStakeKey:connected?"Refresh to check your address once a plan is published.":"Connect your wallet to see your own membership address.";
 $("currentBalance").textContent=ada(member?.current);
 $("balanceHint").textContent=member?.current!=null?"Your current balance, not past eligibility.":connected?"Waiting for confirmed membership funds.":"Connect your wallet to check your balance.";
 const amount=Number($("amountAda").value),minimum=plan?Number(plan.terms.minimum)/1e6:0;
 $("amountHint").textContent=plan?(amount<minimum?`At least ${ada(plan.terms.minimum)} at the opening is required to earn a perk.`:`${ada(plan.terms.minimum)} minimum at each period opening.`):"The creator’s plan sets the minimum.";
 $("eligibility").textContent=!connected?"Connect your wallet to see your eligibility.":!eligible?"Checking your membership…":eligible.status==="eligible"?"You met the minimum at this period’s opening.":eligible.status==="below-minimum"?"You did not meet the minimum at this period’s opening.":eligible.status==="expired"?"There is no such membership period.":"Waiting for a verified opening balance.";
 $("perkStatus").textContent=entry?.redeemed?"Perk already redeemed ✓":entry?"Perk ready to redeem":eligible?.status==="eligible"?"Eligible · waiting for the creator to grant access":eligible?.status==="below-minimum"?"Not eligible for this period":connected&&!registry?"Registry not yet confirmed":"One perk per eligible period.";
 $("opening").textContent=eligible?.snapshot?"Source: "+eligible.snapshot.source+"\nOpening block #"+eligible.snapshot.point.height+" · epoch "+eligible.snapshot.point.epoch+"\nBlock hash: "+eligible.snapshot.point.hash+"\nOpening balance: "+ada(eligible.snapshot.balance):eligible?.reason||"";
 const ownEntries=registry?.entitlements?.filter(e=>e.member===member?.payment)||[];
 $("entitlements").textContent=ownEntries.length?ownEntries.map(e=>"Period "+(Number(e.period)+1)+" · "+(e.redeemed?"Redeemed once":"Granted")+" · block #"+e.height).join("\n"):connected?"No confirmed member perks.":"";
 $("rewards").textContent=stake?.known?`${ada(stake.availableRewards)} confirmed available rewards. ${stake.registered&&stake.pool?"Stake registered and delegated.":"Stake delegation not yet confirmed."}`:"Stake account and rewards not yet confirmed.";
 const e=state?.evidence;renderProof(e);
 $("evidence").textContent=e?["Actual Preprod public demonstration",...["stakeRegistrationDelegationTx","settingsTx","joinTx","grantTx","redeemTx","exitTx"].filter(k=>e[k]).map(k=>k+": "+e[k]),"Reward withdrawal: "+(e.rewardWithdrawalTx||e.rewardWithdrawal||"not verified")].join("\n"):"No public subscription deployment evidence loaded.";
 for(const b of document.querySelectorAll("[data-action]")){
  const action=b.dataset.action,needsPlan=["join","exit","grant","redeem","rewards"].includes(action);
  b.disabled=busy||connecting||!connected||(needsPlan&&!plan)||(action!=="exit"&&session.current?.empty)||(action==="settings"&&!!state?.settings)||(action==="publish"&&(!state?.settings||!!plan))||(action==="exit"&&member?.current==="0")||(action==="join"&&(!Number.isSafeInteger(amount)||amount<2||(closed&&!state?.previewOnly)))||(action==="redeem"&&(!entry||entry.redeemed||state?.paused===true))||(action==="grant"&&state?.paused===true);
 }
 for(const id of ["amountAda","period","creatorPeriod","memberAddress","minAda","startIn","periodBlocks","periods","refresh","refreshCreator"])$(id).disabled=busy||connecting;
 $("sign").hidden=state?.previewOnly!==false;$("sign").disabled=busy||!preview;$("newSession").disabled=busy||connecting;
}
async function refresh(){
 const id=++refreshId;let nextMember=null;
 try{
  const nextState=await api("/api/state");if(id!==refreshId)return;state=nextState;
  periodsFor("period",state?.plan?.terms.periods);
  if(session.current){const snap=await session.snapshot({allowEmpty:true});nextMember=await api("/api/member",{wallet:snap,period:Number($("period").value)});if(id!==refreshId)return;if(session.current){session.current.empty=snap.utxos.length===0;$("walletStatus").textContent=nextMember.verified?"Connected · Preprod confirmed":session.current.empty?"Connected · no ordinary test ADA found":"Connected · waiting for Preprod confirmation";$("account").textContent=nextMember.address+"\nPreprod UTxOs: "+(nextMember.verified?"confirmed":"not verified / empty testnet");}}
  else $("account").textContent="";
  if(id===refreshId)member=nextMember;
 }catch(e){if(id!==refreshId)return;member=null;$("account").textContent="";if(!session.current)$("walletStatus").textContent="Reconnect your Preprod wallet to continue.";report(e.message,"error");}
 if(id===refreshId)render();
}
for(const b of document.querySelectorAll("[data-view]"))b.onclick=()=>{if(!busy)setView(b.dataset.view);};
$("walletRefresh").onclick=wallets;
$("connect").onclick=async()=>{if(connecting||busy)return;clear();report("");member=null;refreshId++;connecting=true;$("walletStatus").textContent="Approve the connection in your wallet…";render();const c=await session.connect(window.cardano,$("wallets").value);$("walletStatus").textContent=messages[c.state]||messages.error;connecting=false;render();if(session.current)await refresh();};
$("disconnect").onclick=()=>{session.disconnect();refreshId++;member=null;clear();report("");$("account").textContent="";$("walletStatus").textContent="Wallet disconnected. Connect when you’re ready.";render();};
$("refresh").onclick=$("refreshCreator").onclick=()=>{clear();render();refresh();};$("period").onchange=()=>{clear();member=null;render();refresh();};for(const id of ["amountAda","memberAddress","minAda","startIn","periodBlocks","periods"])$(id).oninput=()=>{clear();render();};$("creatorPeriod").onchange=()=>{clear();render();};
$("newSession").onclick=async()=>{if(!confirm("Start a fresh local plan session? Existing on-chain plans and balances remain unchanged. Keep the server running until any test stake is returned."))return;clear();report("");try{await api("/api/new-session",{});await refresh();}catch(e){report(e.message,"error",true);}};
$("cancel").onclick=()=>{clear();report("Preview closed. No transaction submitted.");render();};
for(const b of document.querySelectorAll("[data-action]"))b.onclick=async()=>{
 if(busy||!session.current)return;busy=true;clear();render();report("Preparing your unsigned transaction…");
 const action=b.dataset.action,active=session.current;
 try{
  const p=await api("/api/build",{action,wallet:await session.snapshot({allowEmpty:action==="exit"}),period:Number($(action==="grant"?"creatorPeriod":"period").value),memberAddress:$("memberAddress").value,amountAda:$("amountAda").value,minAda:$("minAda").value,startIn:$("startIn").value,periodBlocks:$("periodBlocks").value,periods:$("periods").value});
  if(session.current!==active)throw Error("Wallet changed. Reconnect before proceeding.");
  preview=p;$("preview").hidden=false;$("previewAction").textContent=actionNames[p.action]||"Review transaction";$("previewFee").textContent="Network fee: "+ada(p.fee);$("previewDescription").textContent=(actionDescriptions[p.action]||"")+(p.action==="join"?` Amount: ${Number($("amountAda").value).toLocaleString()} tADA.`:"");
  $("previewDetails").textContent="Transaction: "+p.txHash+"\n"+p.summary;
  $("previewNote").textContent=p.previewOnly?"Preview only · No signature or submission":"Check the details before approving with your Preprod wallet.";
  report("");$("preview").scrollIntoView({block:"start",behavior:"smooth"});
 }catch(e){report(e.message,"error",true);}finally{busy=false;render();}
};
$("sign").onclick=async()=>{
 if(!preview||busy||state?.previewOnly!==false)return;const p=preview;busy=true;render();
 try{const witness=await session.sign(p.tx,{allowEmpty:p.action==="exit"});if(preview!==p)throw Error("Preview cancelled");const r=await api("/api/submit",{id:p.id,witness});if(p.action==="join"&&member)$("memberAddress").value=member.address;clear();report("Submitted to Preprod. Waiting for confirmation: "+r.txHash);await refresh();}
 catch(e){report(e?.message||"Wallet declined or could not sign. Nothing is signed automatically.","error",true);}
 finally{busy=false;render();}
};
wallets();render();refresh();
