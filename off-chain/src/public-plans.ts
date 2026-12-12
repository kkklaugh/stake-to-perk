import type {PlanManifest, PlanState} from "./subscription.js";

const idPattern=/^[0-9a-f]{56}$/;
type ChainView={registry:PlanState;blockHeight:number};
type PlanReader={manifest:PlanManifest;id:string;read:()=>Promise<ChainView>};
type Reply={status:number;body:unknown};

/** This is a local public projection, not a wallet, an entitlement check, or a general chain indexer. */
export async function publicPlans(method:string|undefined,path:string,source:PlanReader|undefined):Promise<Reply|undefined>{
 if(path!=="/v1/plans"&&!path.startsWith("/v1/plans/"))return;
 const failure=(status:number,code:string,message:string):Reply=>({status,body:{error:{code,message}}});
 if(method!=="GET")return failure(405,"method_not_allowed","Use GET to read plans.");
 const list=path==="/v1/plans",id=path.slice("/v1/plans/".length);
 if(!list&&!idPattern.test(id))return failure(400,"invalid_plan_id","Use a 56-character lowercase hexadecimal plan policy ID.");
 if(!source||(!list&&source.id!==id))return list?{status:200,body:{network:"preprod",plans:[]}}:failure(404,"plan_not_found","Plan not published by this server.");
 try{
  const {registry,blockHeight}=await source.read();
  const {minimum,firstHeight,periodBlocks,periods}=registry.terms;
  if(!Number.isSafeInteger(blockHeight)||blockHeight<1)throw Error("Invalid chain tip");
  const endHeight=firstHeight+periodBlocks*periods;
  const status=blockHeight<firstHeight?"upcoming":blockHeight<endHeight?"active":"ended";
  const nextIndex=blockHeight<firstHeight?0:Math.floor((blockHeight-firstHeight)/periodBlocks)+1;
  // Explicit allowlist: never serialize registry rows, wallet data, keys or infrastructure config.
  const plan={
    id:source.id,network:"preprod",status,observedAtBlock:blockHeight,
    minimumLovelace:minimum,firstOpeningBlock:firstHeight,endBlockExclusive:endHeight,
    blocksPerPeriod:periodBlocks,periodCount:periods,
    nextOpeningBlock:nextIndex<periods?firstHeight+nextIndex*periodBlocks:null,
    publicationTxHash:source.manifest.publicationTxHash,
  };
  return {status:200,body:list?{network:"preprod",plans:[plan]}:plan};
 }catch{
  return failure(503,"preprod_unavailable","The plan registry or chain tip could not be confirmed. Retry later.");
 }
}
