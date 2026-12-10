import {discoverWallets,WalletSession} from "/wallet.mjs";
const $=id=>document.getElementById(id),session=new WalletSession();
let state=null,member=null,preview=null,busy=false;
const messages={connected:"Testnet connected; checking Preprod UTxOs.",empty:"Testnet connected; ordinary wallet reports no UTxOs. Hybrid funds can still be queried for exit.","wrong-network":"Switch to Preprod; mainnet disabled.",denied:"Connection refused; no signing.",missing:"No injected wallet. Install/open Typhon or another CIP-30 test wallet.",error:"Wallet connection failed.",cancelled:"Connection cancelled."};
const ada=x=>x==null?"unavailable":(Number(x)/1_000_000).toLocaleString(undefined,{maximumFractionDigits:6})+" tADA";
async function api(path,body){const r=await fetch(path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw Error(j.error||"Request failed");return j;}
function wallets(){const old=$("wallets").value,items=discoverWallets(window.cardano);$("wallets").replaceChildren();for(const w of items){const o=document.createElement("option");o.value=w.id;o.textContent=w.name;$("wallets").append(o);}if(!items.length){const o=document.createElement("option");o.value="";o.textContent="No wallet detected";$("wallets").append(o);}else if(items.some(w=>w.id===old))$("wallets").value=old;}
function clear(){preview=null;$("preview").hidden=true;}
function render(){
 const connected=!!session.current,plan=state?.plan,registry=state?.registry,stake=state?.stakeStatus;
 $("disconnect").disabled=!connected;
 $("networkBadge").textContent=state?.previewOnly?"PREPROD · PREVIEW ONLY":"PREPROD · TEST ADA ONLY";
 $("newPlan").hidden=Boolean(plan);
 $("settingsActions").hidden=!state?.settings;
 $("settingsStatus").textContent=state?.settings?("Settings "+state.settingsStatus+" · "+(state.paused===true?"entitlements paused":state.paused===false?"entitlements open":"unknown")+(state.pendingSettings?" · pending change":"")+"; principal exit is independent."):"";
 $("planStatus").textContent=plan?"Published plan"+(registry?" · confirmed registry":" · registry pending"):"No plan loaded; creator can publish.";
 $("planDetails").textContent=plan?"Plan NFT: "+state.scripts?.policyId+"\nRegistry: "+state.scripts?.stateAddress+"\nMinimum: "+ada(plan.terms.minimum)+"\nFirst opening block: "+plan.terms.firstHeight+" · "+plan.terms.periods+" periods of "+plan.terms.periodBlocks+" blocks\nCreator payment key: "+plan.terms.creator+"\nPlan stake key: "+plan.terms.stake+"\nStake address: "+plan.stakeAddress:"";
 $("memberDetails").textContent=member?.hybrid?"Hybrid address: "+member.hybrid+"\nCurrent balance (not eligibility): "+ada(member.current)+"\nPrincipal payment key: "+member.rights.principalPaymentKey+"\nCreator stake key: "+member.rights.delegationRewardsStakeKey:connected?"Connect/refresh to derive address after plan publication.":"Connect the member's independent account.";
 const eligible=member?.eligibility;
 $("eligibility").textContent=eligible?("Opening eligibility: "+eligible.status+(eligible.reason?" · "+eligible.reason:"")):"Pending until confirmed opening snapshot.";
 $("opening").textContent=eligible?.snapshot?"Source: "+eligible.snapshot.source+"\nOpening #"+eligible.snapshot.point.height+" · epoch "+eligible.snapshot.point.epoch+"\nBlock hash: "+eligible.snapshot.point.hash+"\nOpening balance: "+ada(eligible.snapshot.balance):"";
 $("entitlements").textContent=registry?.entitlements?.length?registry.entitlements.map(e=>"Period "+e.period+" · "+e.member+" · "+(e.redeemed?"Redeemed once":"Granted")+" · block #"+e.height).join("\n"):"No confirmed entitlements.";
 $("rewards").textContent=stake?.known?"Stake registration: "+(stake.registered?"confirmed":"not registered")+" · pool "+(stake.pool||"not yet observed")+" · actual available rewards "+ada(stake.availableRewards):"Stake account/rewards not yet confirmed.";
 const e=state?.evidence;
 $("evidence").textContent=e?["Confirmed public deployment evidence (actual Preprod)",...["stakeRegistrationDelegationTx","settingsTx","joinTx","grantTx","redeemTx","exitTx"].filter(k=>e[k]).map(k=>k+": "+e[k]),"Reward withdrawal: "+(e.rewardWithdrawalTx||e.rewardWithdrawal||"not verified")].join("\n"):"No public subscription deployment evidence loaded.";
 for(const b of document.querySelectorAll("[data-action]")){
  const action=b.dataset.action;
  const needsPlan=["join","exit","grant","redeem","rewards"].includes(action);
  b.disabled=busy||!connected||(needsPlan&&!plan)||(action!=="exit"&&session.current?.empty)||(action==="settings"&&!!state?.settings)||(action==="publish"&&(!state?.settings||!!plan))||(action==="exit"&&member?.current==="0");
 }
 $("sign").hidden=Boolean(state?.previewOnly);$("sign").disabled=busy||!preview;$("newSession").disabled=busy;
}
async function refresh(){
 try{
  state=await api("/api/state");
  if(session.current){member=await api("/api/member",{wallet:await session.snapshot({allowEmpty:true}),period:Number($("period").value)});$("account").textContent=member.address+"\nPreprod UTxOs: "+(member.verified?"confirmed":"not verified / empty testnet");}
  else member=null;
 }catch(e){$("result").textContent=e.message;}render();
}
$("walletRefresh").onclick=wallets;
$("connect").onclick=async()=>{clear();member=null;$("walletStatus").textContent="Waiting for connection approval…";const c=await session.connect(window.cardano,$("wallets").value);$("walletStatus").textContent=messages[c.state]||messages.error;await refresh();};
$("disconnect").onclick=()=>{session.disconnect();member=null;clear();$("account").textContent="";$("walletStatus").textContent="Disconnected.";render();};
$("refresh").onclick=refresh;$("period").onchange=refresh;
$("newSession").onclick=async()=>{if(!confirm("Reset only this local session? Existing on-chain plan remains unchanged."))return;clear();await api("/api/new-session",{});await refresh();};
$("cancel").onclick=()=>{clear();$("result").textContent="Preview cancelled. No submission.";render();};
for(const b of document.querySelectorAll("[data-action]"))b.onclick=async()=>{
 if(busy)return;busy=true;clear();render();$("result").textContent="Reading chain and building unsigned preview…";
 const action=b.dataset.action;
 try{
  preview=await api("/api/build",{action,wallet:await session.snapshot({allowEmpty:action==="exit"}),period:Number($("period").value),memberAddress:$("memberAddress").value,amountAda:$("amountAda").value,minAda:$("minAda").value,startIn:$("startIn").value,periodBlocks:$("periodBlocks").value,periods:$("periods").value});
  $("preview").hidden=false;$("previewDetails").textContent="Action: "+preview.action+"\nTx: "+preview.txHash+"\nFee: "+ada(preview.fee)+"\n"+preview.summary;
  $("previewNote").textContent=preview.previewOnly?"Preview only: server blocks submission. No signature requested.":"Review and explicitly approve only using a separate Preprod wallet.";
  $("result").textContent="Unsigned preview ready.";
 }catch(e){$("result").textContent=e.message;}finally{busy=false;render();}
};
$("sign").onclick=async()=>{
 if(!preview||busy||state?.previewOnly)return;const p=preview;busy=true;render();
 try{const witness=await session.sign(p.tx,{allowEmpty:p.action==="exit"});if(preview!==p)throw Error("Preview cancelled");const r=await api("/api/submit",{id:p.id,witness});if(p.action==="join"&&member)$("memberAddress").value=member.address;clear();$("result").textContent="Submitted to Preprod, confirmation pending: "+r.txHash;await refresh();}
 catch(e){$("result").textContent=e?.message||"Wallet refused or cannot sign this input. No automatic signing.";}
 finally{busy=false;render();}
};
wallets();refresh();
