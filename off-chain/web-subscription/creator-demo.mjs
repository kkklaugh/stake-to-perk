const $=id=>document.getElementById(id);
const label={upcoming:"Not yet open",active:"Within the membership period",ended:"This demonstration plan has ended"};
function formatStake(lovelace){
 const value=BigInt(lovelace);
 const fraction=(value%1000000n).toString().padStart(6,"0").replace(/0+$/,"");
 return (value/1000000n).toLocaleString()+(fraction?"."+fraction:"")+" tADA";
}
async function load(){
 $("plan-reload").disabled=true;
 $("plan-data").hidden=true;
 $("plan-message").textContent="Checking Preprod…";
 try {
  const response=await fetch("/v1/plans",{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error("Plan unavailable.");
  const {plans:[plan]}=await response.json();
  if(!plan){$("plan-message").textContent="No public plan is published on this server.";return;}
  $("plan-message").textContent=label[plan.status]??"Plan status unavailable";
  $("plan-minimum").textContent=formatStake(plan.minimumLovelace);
  $("plan-block").textContent=plan.observedAtBlock.toLocaleString();
  $("plan-next").textContent=plan.nextOpeningBlock?.toLocaleString()??"None scheduled";
  $("plan-data").hidden=false;
 }catch{
  $("plan-message").textContent="Could not confirm the Preprod plan. Try refreshing.";
 }finally{$("plan-reload").disabled=false;}
}
$("plan-reload").addEventListener("click",load);
load();
