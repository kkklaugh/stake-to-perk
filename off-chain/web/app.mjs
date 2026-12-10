import { discoverWallets, paymentKeyFromHex, WalletSession } from "/wallet.mjs";
const $ = id => document.getElementById(id);
const session = new WalletSession();
let preview = null, state = null, busy = false;

async function req(path, body) {
  const res = await fetch(path, body === undefined ? {} : {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Request failed");
  return data;
}
const walletMessages = {
  connected:"Connected to testnet. Preprod UTxOs will be checked before every preview.",
  empty:"Wallet is empty. Fund a Preprod test wallet; no transaction can be built yet.",
  denied:"Wallet connection refused. You can connect again when ready.",
  "wrong-network":"Wrong network. Switch the wallet to Preprod testnet and reconnect.",
  missing:"Wallet not detected. Install or open a CIP-30 test wallet.",
  cancelled:"Connection cancelled.", error:"Wallet connection failed. Reconnect and retry.",
};
function loadWallets() {
  const existing = $("wallets").value;
  const items = discoverWallets(window.cardano);
  $("wallets").replaceChildren();
  for (const item of items) {
    const choice = document.createElement("option");
    choice.value = item.id; choice.textContent = item.name; $("wallets").append(choice);
  }
  if (!items.length) { const opt = document.createElement("option"); opt.value=""; opt.textContent="No wallet detected"; $("wallets").append(opt); }
  else if (items.some(i => i.id === existing)) $("wallets").value=existing;
}
function clearPreview() { preview=null; $("preview").hidden=true; }
function render() {
  const wallet=session.current;
  $("disconnect").disabled=!wallet;
  const funded=Boolean(wallet && !wallet.empty);
  if (!state) return;
  $("chainStatus").textContent=state.settings ? (state.settingsStatus === "live" ? "Settings active · " + (state.paused ? "claims paused" : "claims open") : "Settings not yet confirmed / provider unavailable.") : "No Settings deployment loaded. Initialize with a test wallet.";
  $("settingsDetails").textContent=state.settings ? "Settings NFT policy: "+state.settings.policyId+"\nSettings address: "+state.settings.address : "";
  $("setup").hidden=Boolean(state.settings);
  $("issue").hidden=state.settingsStatus!=="live" || Boolean(state.ticket);
  $("ticketDetails").textContent=state.ticket ? "Issue: "+state.ticket.issueTxHash+"\nPolicy: "+state.policyId+"\nValidator: "+state.validatorAddress+"\nEligible payment key: "+state.ticket.memberKeyHash : "";
  const eligible=Boolean(wallet && state.ticket && paymentKeyFromHex(wallet.address)===state.ticket.memberKeyHash);
  $("ticketStatus").textContent=state.ticket ? (
    state.claimed ? "Claim confirmed. This one-time pass is consumed." :
    state.claimTxHash ? "Claim submitted; waiting for chain confirmation." :
    state.ticketLive ? (eligible ? "Eligible member · one unclaimed creator perk." : "Live ticket · connect the designated eligible wallet.") :
    "Ticket is not live; waiting for issuance or chain refresh."
  ) : "No test ticket issued in this session.";
  if(state.claimTxHash) $("ticketDetails").textContent+="\nClaim: "+state.claimTxHash;
  document.querySelectorAll("button[data-action]").forEach(b=>b.disabled=busy||!funded);
  $("claim").disabled=busy||!funded||!state.ticketLive||!eligible||state.paused||Boolean(state.claimTxHash);
  $("sign").disabled=busy||!preview;
}
async function refresh() {
  try { state=await req("/api/state"); render(); } catch(e){ $("chainStatus").textContent=e.message; }
}
$("refreshWallets").onclick=loadWallets;
$("connect").onclick=async()=> {
  clearPreview(); $("walletStatus").textContent="Waiting for wallet approval…";
  const result=await session.connect(window.cardano,$("wallets").value);
  $("walletStatus").textContent=walletMessages[result.state];
  render(); await refresh();
};
$("disconnect").onclick=()=> {session.disconnect(); clearPreview(); $("walletStatus").textContent="Disconnected."; render();};
$("refreshState").onclick=refresh;
$("cancel").onclick=()=> {clearPreview(); render(); $("result").textContent="Preview cancelled; no transaction submitted.";};
document.querySelectorAll("button[data-action]").forEach(b=>b.onclick=async()=>{
  if(busy)return;
  const action=b.dataset.action;
  if(action==="issue"&&!$("attest").checked){ $("result").textContent="Confirm demo eligibility first.";return;}
  busy=true; clearPreview(); render(); $("result").textContent="Checking Preprod UTxOs and building unsigned transaction…";
  try{
    preview=await req("/api/build",{action,wallet:await session.snapshot(),memberAddress:$("member").value.trim(),attest:$("attest").checked});
    $("preview").hidden=false;
    $("previewDetails").textContent="Action: "+preview.action+"\nTransaction: "+preview.txHash+"\nFee (test lovelace): "+preview.fee+"\n"+preview.summary;
    $("result").textContent="Unsigned preview ready. No signature or submission yet.";
  }catch(e){$("result").textContent=e.message;}
  finally{busy=false;render();}
});
$("sign").onclick=async()=>{
  if(!preview||busy)return;
  busy=true; render(); const current=preview;
  try{
    $("result").textContent="Review and approve in your testnet wallet…";
    const witness=await session.sign(current.tx);
    if(current!==preview) throw new Error("Preview cancelled.");
    const result=await req("/api/submit",{id:current.id,witness});
    clearPreview();
    $("result").textContent="Submitted to Preprod (not yet confirmed): "+result.txHash;
    await refresh();
  }catch(e){$("result").textContent=e?.message||"Wallet signature refused or submission failed. Reconnect if needed.";}
  finally{busy=false;render();}
};
loadWallets(); refresh();
