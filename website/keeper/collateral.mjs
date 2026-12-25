// Read-only keeper collateral selection. A single six-block-confirmed plain ADA
// UTxO funds only phase-2 collateral, never an ordinary input or merchant fee.
const hash32=/^[a-f0-9]{64}$/;
const decimal=/^(0|[1-9][0-9]{0,19})$/;
const safe=n=>Number.isSafeInteger(n)&&n>=0;
const ref=(tx,index)=>`${tx}#${index}`;
export const minimumKeeperCollateral=5_000_000n;
export async function selectConfirmedKeeperCollateral({address,reads,query,head}){
 if(typeof address!=='string'||!address.startsWith('addr_test1')||!safe(head?.height)||!safe(head?.slot))throw Error('keeper-collateral-head');
 const inputs=(await reads.utxos([address])).get(address)??[];
 const candidates=inputs.filter(({input,output})=>hash32.test(input?.txHash??'')&&safe(input?.outputIndex)&&output?.address===address&&output.amount?.length===1&&output.amount[0].unit==='lovelace'&&decimal.test(output.amount[0].quantity??'')&&BigInt(output.amount[0].quantity)>=minimumKeeperCollateral&&!output.dataHash&&!output.plutusData&&!output.scriptRef&&!output.scriptHash).sort((a,b)=>{
 const x=BigInt(a.output.amount[0].quantity),y=BigInt(b.output.amount[0].quantity);return x<y?-1:x>y?1:ref(a.input.txHash,a.input.outputIndex).localeCompare(ref(b.input.txHash,b.input.outputIndex));}).slice(0,8);
 if(!candidates.length)return null;
 const refs=candidates.map(x=>ref(x.input.txHash,x.input.outputIndex)),hashes=[...new Set(candidates.map(x=>x.input.txHash))];
 if(new Set(refs).size!==refs.length)throw Error('keeper-collateral-index');
 const [transactions,outputs]=await Promise.all([query('tx_info',{_tx_hashes:hashes,_inputs:false,_assets:true,_scripts:true}),query('utxo_info',{_utxo_refs:refs,_extended:false})]);
 if(!Array.isArray(transactions)||transactions.length!==hashes.length||new Set(transactions.map(x=>x?.tx_hash)).size!==hashes.length||transactions.some(x=>!hashes.includes(x?.tx_hash))||!Array.isArray(outputs)||outputs.length!==refs.length||new Set(outputs.map(x=>ref(x?.tx_hash,x?.tx_index))).size!==refs.length||outputs.some(x=>!refs.includes(ref(x?.tx_hash,x?.tx_index))))throw Error('keeper-collateral-index');
 for(const candidate of candidates){
  const {input,output}=candidate,tx=transactions.find(x=>x.tx_hash===input.txHash),unspent=outputs.find(x=>x.tx_hash===input.txHash&&x.tx_index===input.outputIndex);
  if(!tx||!safe(tx.block_height)||tx.block_height>head.height||head.height-tx.block_height<6||!safe(tx.absolute_slot)||tx.absolute_slot>head.slot||!Array.isArray(tx.plutus_contracts)||tx.plutus_contracts.some(x=>x.valid_contract!==true)||!Array.isArray(tx.outputs)||unspent?.is_spent!==false)continue;
  const actual=tx.outputs.filter(x=>x?.tx_index===input.outputIndex);
  if(actual.length!==1)continue;
  const out=actual[0];
  if(out.payment_addr?.bech32!==address||String(out.value)!==output.amount[0].quantity||!Array.isArray(out.asset_list)||out.asset_list.length!==0||out.datum_hash||out.inline_datum||out.reference_script)continue;
  return candidate;
 }
 return null;
}
