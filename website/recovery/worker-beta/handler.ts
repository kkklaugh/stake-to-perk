import {KoiosProvider} from "@meshsdk/core";
import {planState,stakeAddress,stakeStatus,getPlanScripts,type PlanManifest} from "../src/subscription.js";
import {PreprodHistory} from "../src/snapshot.js";
import {findSettingsUtxo} from "../src/contract.js";
import {decodeSettings} from "../src/settings.js";
import {makeBetaAPI,type RuntimeConfig} from "./router.js";
import {createKoiosPreprodReads} from "./unsigned-preprod.js";

type Env={DYAD_BETA_ORIGIN?:string;DYAD_BETA_PLAN?:string;DYAD_BETA_PREVIEW_SECRET?:string};
function config(env:Env):RuntimeConfig|undefined{
 if(!env.DYAD_BETA_ORIGIN||!env.DYAD_BETA_PLAN||!env.DYAD_BETA_PREVIEW_SECRET)return;
 const site=new URL(env.DYAD_BETA_ORIGIN);
 if(site.protocol!=="https:"||site.origin!==env.DYAD_BETA_ORIGIN||!/^[a-f0-9]{64}$/i.test(env.DYAD_BETA_PREVIEW_SECRET))return;
 const document=JSON.parse(env.DYAD_BETA_PLAN) as {network:string;plan:PlanManifest;planPolicyId:string};
 if(document.network!=="preprod"||!document.plan||!/^[a-f0-9]{56}$/.test(document.planPolicyId))return;
 const p=document.plan,t=p.terms;
 if(getPlanScripts(p,"preprod").policyId!==document.planPolicyId||p.stakeAddress!==stakeAddress(t.stake)||
    !/^[a-f0-9]{64}$/.test(p.publicationTxHash))return;
 const provider=new KoiosProvider("preprod",undefined as unknown as string),history=new PreprodHistory();
 const previewKey=Uint8Array.from(env.DYAD_BETA_PREVIEW_SECRET.match(/../g)??[],x=>parseInt(x,16));
 return {origin:site.origin,key:previewKey,policy:document.planPolicyId,
  plan:{network:"preprod",creatorPaymentHash:t.creator,stakeHash:t.stake,minimumLovelace:t.minimum,lastOpeningHeight:t.firstHeight+(t.periods-1)*t.periodBlocks},
  async verifiedJoin(tip){
   if(tip.height>=t.firstHeight+(t.periods-1)*t.periodBlocks)return false;
   const [visible,stake,settings,receipts]=await Promise.all([
    planState(provider,"preprod",p),stakeStatus(provider,t.stake),findSettingsUtxo(provider,p.settings),history.receiptHeights([p.publicationTxHash])
   ]);
   const block=receipts.get(p.publicationTxHash);
   return visible.scripts.policyId===document.planPolicyId&&stake.known&&stake.registered&&!!stake.pool&&!!settings?.output.plutusData&&
    !decodeSettings(settings.output.plutusData).state.paused&&typeof block==="number"&&tip.height-block>=2;
  }
 };
}
export default {async fetch(req:Request,env:Env){
 let options:RuntimeConfig|undefined;
 try{options=config(env);}catch{}
 return makeBetaAPI(createKoiosPreprodReads,options)(req);
}};
