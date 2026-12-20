import {readExampleRegistry} from './creator-runtime.mjs';
// Only the public example in kkklaugh/stake-to-perk/deployments/preprod-subscription.json.
// Never select a plan from a browser header or a private invitation.
import {planPolicyId as id,plan as manifest} from './example.mjs';
let recent,inFlight;
async function verified(){
 if(recent&&recent.until>Date.now())return recent.plan;
 if(inFlight)return inFlight;
 inFlight=readExampleRegistry(manifest).then(({id:checked,terms,height})=>{
  if(checked!==id||!Number.isSafeInteger(height)||height<1)throw Error();
  const {minimum,firstHeight,periodBlocks,periods}=terms;
  const end=firstHeight+periodBlocks*periods;
  const next=height<firstHeight?0:Math.floor((height-firstHeight)/periodBlocks)+1;
  const plan={id,network:'preprod',status:height<firstHeight?'upcoming':height<end?'active':'ended',
   observedAtBlock:height,minimumLovelace:minimum,firstOpeningBlock:firstHeight,endBlockExclusive:end,
   blocksPerPeriod:periodBlocks,periodCount:periods,nextOpeningBlock:next<periods?firstHeight+next*periodBlocks:null,
   publicationTxHash:manifest.publicationTxHash};
  recent={until:Date.now()+30000,plan};return plan;
 }).finally(()=>{inFlight=null});
 return inFlight;
}
export async function plans(req,path){
 const fail=(status,code,message)=>Response.json({error:{code,message}},{status,headers:{'cache-control':'no-store',allow:'GET'}});
 if(req.method!=='GET')return fail(405,'method_not_allowed','Use GET.');
 const list=path==='/v1/plans',key=path.slice(10);
 if(!list&&!/^[0-9a-f]{56}$/.test(key))return fail(400,'invalid_plan_id','Expected a 56-character lowercase hex policy ID.');
 if(!list&&key!==id)return fail(404,'plan_not_found','Plan not published here.');
 try{
  const plan=await verified();
  const v2 = new URL(req.url).searchParams.get('view') === 'v2';
  const lastOpening = plan.endBlockExclusive - plan.blocksPerPeriod;
  const canJoin = plan.status === 'active' && plan.observedAtBlock < lastOpening;
  const entry = v2 && canJoin ? {...plan,
   subscriptionPath:'/demo#plan='+Buffer.from(JSON.stringify({network:'preprod',plan:manifest,planPolicyId:id})).toString('base64url')
  } : plan;
  return Response.json(list?{network:'preprod',plans:[entry]}:entry,{headers:{'cache-control':'public, max-age=15','x-content-type-options':'nosniff'}});
 }catch{return fail(503,'preprod_unavailable','Unable to verify the plan. Retry later.')}
}
