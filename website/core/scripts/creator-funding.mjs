// Only called after the CIP-30 snapshot and confirmed pure outputs have been intersected.
export async function fundingPreview(action,client,address,output){
 const payer=await client.payer();
 if(payer.changeAddress!==address||!address.startsWith('addr_test1'))throw Error('Unexpected Preprod change address.');
 let total=0n,ready=false;
 const refs=new Set();
 for(const u of payer.utxos){
  const ref=u.txHash+'#'+u.outputIndex;
  if(refs.has(ref)||u.address!==address||Object.keys(u.value).length!==1||typeof u.value.lovelace!=='bigint'||u.value.lovelace<=0n)throw Error('Ineligible funding input.');
  refs.add(ref);
  total+=u.value.lovelace;
  ready ||= u.value.lovelace>=10000000n;
 }
 const info={network:'preprod',address,eligible:String(total)};
 if(total<=10000000n)return {...info,funding:'low'};
 if(ready)return action==='publish'?null:{...info,funding:'ready'};
 if(action!=='consolidate')return {...info,funding:'split'};
 // The target and amount are fixed. All remaining change goes to the same payer.
 try{
  const built=await client.builder.build(output({address,value:{lovelace:10000000n},label:'Self transfer'}),{payer});
  if(built.fee<=0||BigInt(built.fee)>1000000n||BigInt(built.fee)+10000000n>total)throw Error();
  return {...info,action:'consolidate',unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:String(built.fee)};
 }catch{return {...info,funding:'manual'}}
}
