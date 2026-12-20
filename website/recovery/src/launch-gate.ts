import {findSettingsUtxo,type PerkProvider} from "./contract.js";
import {planState,stakeAddress,stakeStatus,type PlanManifest,type Terms} from "./subscription.js";
import {decodeSettings} from "./settings.js";
import type {PreprodHistory} from "./snapshot.js";

export function planWindow(t:Pick<Terms,"firstHeight"|"periodBlocks"|"periods">,tip:number){
 const lastOpening=t.firstHeight+(t.periods-1)*t.periodBlocks;
 const end=t.firstHeight+t.periods*t.periodBlocks;
 if(!Number.isSafeInteger(tip)||tip<1||!Number.isSafeInteger(lastOpening)||!Number.isSafeInteger(end)||
  t.firstHeight<1||t.periodBlocks<1||t.periods<1)throw Error("Invalid chain window.");
 return {lastOpening,end,canJoin:tip<lastOpening,status:tip>=end?"ended":tip>=lastOpening?"final-period-open":"joining"} as const;
}
export async function launchGate(provider:PerkProvider,history:PreprodHistory,manifest:PlanManifest,expectedPolicy?:string){
 if(!/^[a-f0-9]{64}$/.test(manifest.publicationTxHash)||manifest.stakeAddress!==stakeAddress(manifest.terms.stake))throw Error("Invalid publication manifest.");
 const [tip,published]=await Promise.all([history.tip(),history.receiptHeights([manifest.publicationTxHash])]);
 const publicationBlock=published.get(manifest.publicationTxHash);
 if(!publicationBlock||tip.height-publicationBlock<2)throw Error("Plan publication is not yet two blocks deep.");
 const window=planWindow(manifest.terms,tip.height);
 if(!window.canJoin)return {network:"preprod",publicationBlock,tip:tip.height,canJoin:false,status:window.status,lastOpening:window.lastOpening,end:window.end,registryChecked:false};
 const [registry,stake,setting]=await Promise.all([
  planState(provider,"preprod",manifest),stakeStatus(provider,manifest.terms.stake),findSettingsUtxo(provider,manifest.settings)
 ]);
 if(expectedPolicy&&registry.scripts.policyId!==expectedPolicy)throw Error("Unexpected plan policy ID.");
 if(!stake.known||!stake.registered||!stake.pool)throw Error("Plan stake credential is not registered and delegated.");
 if(!setting?.output.plutusData)throw Error("Settings not confirmed.");
 const paused=decodeSettings(setting.output.plutusData).state.paused;
 return {network:"preprod",planPolicy:registry.scripts.policyId,publicationBlock,tip:tip.height,paused,canJoin:!paused,status:window.status,lastOpening:window.lastOpening,end:window.end,registryChecked:true};
}
