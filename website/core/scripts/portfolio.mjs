// Read-only discovery. Matches do not grant membership or authorize transactions.
const key=/^[a-f0-9]{56}$/, hash=/^[a-f0-9]{64}$/;
export async function portfolio(req){
 const reply=(o,status=200)=>Response.json(o,{status,headers:{'Cache-Control':'no-store'}});
 if(req.method!=='POST'||req.headers.get('origin')!==new URL(req.url).origin||!req.headers.get('content-type')?.includes('application/json'))return reply({},403);
 const {keys,offset}=await req.json().catch(()=>null)??{};
 if(!Array.isArray(keys)||!keys.length||keys.length>25||!keys.every(k=>typeof k==='string'&&key.test(k))||!Number.isSafeInteger(offset)||offset<0||offset>1000000)return reply({},400);
 async function read(path,body){
  const r=await fetch('https://preprod.koios.rest/api/v1/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(16000)});
  if(!r.ok)throw Error();
  const rows=await r.json();if(!Array.isArray(rows))throw Error();return rows;
 }
 try{
  const rows=await read('credential_txs?limit=16&offset='+offset,{_payment_credentials:keys});
  const ids=rows.slice(0,16).map(x=>x.tx_hash);
  if(rows.length>16||!ids.every(h=>hash.test(h)))throw Error();
  const txs=ids.length?await read('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true}):[];
  if(!ids.every(id=>txs.some(x=>x.tx_hash===id)))throw Error();
  const items=[];
  for(const tx of txs){
   if(!ids.includes(tx.tx_hash)||tx.valid_contract===false||!(tx.block_height>0))continue;
   for(const asset of tx.assets_minted??[]){
    if(!key.test(asset.policy_id)||asset.asset_name!=='706c616e'||asset.quantity!=='1')continue;
    const out=tx.outputs.find(o=>o.asset_list?.some(a=>a.policy_id===asset.policy_id&&a.asset_name===asset.asset_name&&a.quantity==='1'));
    const datum=out?.inline_datum?.value;
    const f=datum?.fields?.[0]?.fields;
    if(datum?.constructor!==0||f?.length!==6||!keys.includes(f[0].bytes)||!key.test(f[1].bytes)||!tx.inputs.some(i=>i.payment_addr?.cred===f[0].bytes))continue;
    if(!f.slice(2).every(i=>Number.isSafeInteger(i.int)&&i.int>0)||f[5].int>12||f[4].int>10000)continue;
    items.push({tx:tx.tx_hash,policy:asset.policy_id,creator:f[0].bytes,minimum:String(f[2].int),periods:f[5].int,block:tx.block_height});
   }
  }
  return reply({items,more:rows.length===16});
 }catch{return reply({},503)}
}
