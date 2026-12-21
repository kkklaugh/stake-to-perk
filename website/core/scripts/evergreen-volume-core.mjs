import {getTier,hash28,hash32,index,network,version} from './evergreen-policy.mjs';

// The V2 native dual-credential deployment began on 2026-12-21.
// Conservative lower bound: Preprod block 5553700, before the first V2 receipt.
export const evergreenStartBlock=5553700;
export function evergreenVolumeFromTransactions(transactions,owners,{hybridAddress,stakeAddress,paymentAt},tip){
  const merchant=new Map(owners.map(owner=>[owner.payment+':'+owner.stake,owner]));
  const seen=new Set();
  let lovelace=0n,count=0;
  for(const tx of transactions){
    if(!hash32.test(tx?.tx_hash??'')||!index(tx.block_height)||tx.block_height>tip-2||tx.block_height<evergreenStartBlock||seen.has(tx.tx_hash))continue;
    seen.add(tx.tx_hash);
    const msg=tx.metadata?.['674']?.msg;
    if(!Array.isArray(msg)||![5,10].includes(msg.length)||msg[0]!==version||msg[1]!==network||!hash28.test(msg[2])||!hash28.test(msg[3]))continue;
    const owner=merchant.get(msg[2]+':'+msg[3]),tier=getTier(msg[4]);
    if(!owner||!tier||tx.valid_contract===false||tx.collateral_inputs?.length||tx.plutus_contracts?.length||tx.assets_minted?.length||!tx.inputs?.length)continue;
    const payment=paymentAt(tx.inputs[0].payment_addr?.bech32);
    if(!hash28.test(payment??'')||payment===owner.payment||tx.inputs.some(row=>paymentAt(row.payment_addr?.bech32)!==payment||row.stake_addr===stakeAddress(owner.stake)))continue;
    const hybrid=hybridAddress(payment,owner.stake);
    const outputs=tx.outputs?.filter(row=>row.payment_addr?.bech32===hybrid);
    if(outputs?.length!==1)continue;
    const [out]=outputs;
    if(out.tx_hash!==tx.tx_hash||!index(out.tx_index)||out.value!==tier.lovelace||out.datum_hash||out.inline_datum||out.reference_script||!Array.isArray(out.asset_list)||out.asset_list.length)continue;
    lovelace+=BigInt(out.value);count++;
  }
  return {lovelace:lovelace.toString(),count};
}
