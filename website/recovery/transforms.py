p='scripts/creator-runtime.mjs'
s=open(p).read().replace('let c=await Ala(r.wallet,o,a),A=new Jwe','''let c;try{c=await Ala(r.wallet,o,a)}catch(issue){
 if(["publish","consolidate","funding"].includes(r.action)&&/other assets or script data|other addresses|no spendable outputs/i.test(issue.message))
 return t$({network:"preprod",funding:"manual",address:o,eligible:"0"});
 throw issue
}let A=new Jwe''').replace('if(r.action==="publish"||r.action==="consolidate")','if(["publish","consolidate","funding"].includes(r.action))')
open(p,'w').write(s)
p='scripts/creator-runtime.mjs'
s=open(p).read().replace('if(!u.canJoin)return{network:"preprod",publicationBlock:o,tip:a.height,canJoin:!1,status:u.status,lastOpening:u.lastOpening,end:u.end,registryChecked:!1};','').replace('paused:h,canJoin:!h,status:u.status','paused:h,canJoin:u.canJoin&&!h,status:u.status').replace('if(!d.canJoin||!d.registryChecked','if((!d.canJoin&&!(r.allowClosed===true&&!d.paused&&d.tip>=d.lastOpening))||!d.registryChecked')
s=s.replace('settingsConfirmed:g})','settingsConfirmed:g,...r.cleanup===true?{rewardLovelace:/^[0-9]+$/.test(h[0]?.rewards_available??"")?String(h[0].rewards_available):null}:{}})')
open(p,'w').write(s)
p='scripts/wallet-beta-runtime.mjs'
s=open(p).read()
k='let A=await c.tip(),l;if(u.action==="join"){'
assert s.count(k)==1
s=s.replace(k,'''let A=await c.tip(),l;
if(u.action==="position"||u.action==="join"){
 const identity=await U$n(u.wallet,false),address=M$n(identity.paymentHash,e.plan);
 if(address===identity.address)ea("same-role","Use an ordinary change address.");
 let rows;
 try{
  const response=await fetch("https://preprod.koios.rest/api/v1/address_utxos",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({_addresses:[address]}),signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw Error();
  rows=await response.json();
  if(!Array.isArray(rows))throw Error();
 }catch{ea("chain-position","Preprod position unavailable.")}
 if(u.action==="position")return Hv({network:"preprod",policy:e.policy,occupied:rows.length>0});
 if(rows.length)ea("already-funded","Check the existing position before joining again.");
}
if(u.action==="join"){''')
open(p,'w').write(s)
p='scripts/creator-runtime.mjs'
s=open(p).read().replace('identity:u}=await cla(r.wallet);if(r.action==="progress")','identity:u}=await cla(r.wallet);if(r.action==="confirm"||r.action==="progress")a._axiosInstance.defaults.adapter="fetch";if(r.action==="progress")')
open(p,'w').write(s)
p='scripts/wallet-beta-runtime.mjs'
s=open(p).read().replace('let A=await c.tip(),l;\nif(u.action==="position"', 'let l;\nif(u.action==="position"').replace('if(u.action==="join"){if(!await e.verifiedJoin(A))','const A=await c.tip();if(u.action==="join"){if(!await e.verifiedJoin(A))')
open(p,'w').write(s)
p='scripts/creator-runtime.mjs'
s=open(p).read()
marker='if(r.action==="register"||r.action==="delegate"){let l=await s.latest'
assert s.count(marker)==1
s=s.replace(marker,'if(["publish","consolidate","funding"].includes(r.action)){const result=await dyadFundingPreview(r.action,A,o,WW);if(result)return t$(result)}'+marker)
open(p,'w').write(s+"\nimport {fundingPreview as dyadFundingPreview} from './creator-funding.mjs';\n")
