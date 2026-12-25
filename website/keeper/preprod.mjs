import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import {assertAutopayWalletCosts,assertMemberFeeChargeBody,createAutopayChain,decodeVault,memberFeeScheme,chargeValiditySlots,chargeQuoteMarginSlots} from '../.work/off-chain/scripts/autopay-chain.mjs';
import {createKoiosPreprodReads} from '../.work/off-chain/worker-beta/unsigned-preprod.ts';
import {selectConfirmedKeeperCollateral} from './collateral.mjs';

const require=createRequire(new URL('../../off-chain/package.json',import.meta.url));
const {cst,TxBuilder}=require('@meshsdk/core');
const {blake2b}=require('@noble/hashes/blake2b');
const base='https://preprod.koios.rest/api/v1/';
const timeout=8000;
const hexId=/^[0-9a-f]{64}$/;
const timing=new TxBuilder({network:'preprod',evaluator:null});

function witness(privateKey,raw,hash) {
  return 'a10081825820'+raw.toString('hex')+'5840'+sign(null,Buffer.from(hash,'hex'),privateKey).toString('hex');
}

export function keeperKey(bytes) {
  const privateKey=createPrivateKey(bytes);
  if (privateKey.asymmetricKeyType!=='ed25519') throw Error('keeper-key-format');
  const raw=createPublicKey(privateKey).export({type:'spki',format:'der'}).subarray(-32);
  const payment=Buffer.from(blake2b(raw,{dkLen:28})).toString('hex');
  // A dedicated, unregistered test address. Reuse this public key hash in its
  // stake component to obtain a CIP-30 base address without a second secret.
  const address=cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:payment},0);
  return {address,payment,changeAddress:'00'+payment+payment,witness:hash=>witness(privateKey,raw,hash)};
}

export function assertRecoveryBody(packet,latest,policy,refundLovelace) {
  const tx=cst.Transaction.fromCbor(packet.summary.unsignedCbor);
  const body=tx.body();
  const mint=body.mint();
  const {txHash,outputIndex}=latest.utxo.input;
  const {payment,stake}=latest.state.refund;
  const refundAddress=cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:stake},0);
  const refunds=body.outputs().filter(out=>out.toCore().address===refundAddress &&
    !out.amount().multiasset()?.size && out.amount().coin()===refundLovelace);
  const summary=packet.summary;
  let cost;
  try {
    const candidate=summary.collateralReturnAddress;
    const raw=cst.deserializeAddress(candidate).toBytes();
    // The original payment signer may use a base address with a different
    // stake credential, but cannot change the collateral refund payment key.
    if (raw.length!==114 || !raw.startsWith('00') || raw.slice(2,58)!==payment ||
        !/^[0-9]{1,20}$/.test(summary.collateralInputLovelace??'')) throw Error('recovery-address');
    cost=assertAutopayWalletCosts(body,{collateralInputLovelace:BigInt(summary.collateralInputLovelace),
      returnAddress:candidate});
    if (Object.entries(cost).some(([name,value])=>summary[name]!==value) ||
        body.outputs().some(out=>![candidate,refundAddress].includes(out.toCore().address) || out.amount().multiasset()?.size))
      throw Error('recovery-cost');
  } catch { throw Error('recovery-preview'); }
  if (summary.network!=='preprod'||summary.action!=='cancel'||summary.vaultId!==latest.state.vaultId||
      summary.txHash!==packet.preview.txHash||summary.refundLovelace!==String(refundLovelace)||
      String(tx.getId())!==packet.preview.txHash || body.ttl()!==packet.preview.expiresAtSlot ||
      !body.inputs().values().some(input=>String(input.transactionId())===txHash && input.index()===BigInt(outputIndex)) ||
      mint?.size!==1 || mint.get(policy+latest.state.vaultId)!==-1n || refunds.length!==1) throw Error('recovery-preview');
}

export function createPreprodLedger({period,version,fetcher=fetch,now=Date.now}) {
  const request=async(path,options={})=>fetcher(base+path,{...options,cache:'no-store',
    redirect:'error',signal:AbortSignal.timeout(timeout)});
  const reads=createKoiosPreprodReads((url,options)=>fetcher(url,{...options,redirect:'error'}));
  const chain=createAutopayChain({period,version,reads,now,fetcher:(url,options)=>fetcher(url,{...options,redirect:'error'}),
    tip:async()=>{
      const res=await request('tip');
      if (!res.ok) throw Error('keeper-index');
      const rows=await res.json();
      const row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
      if (!row || ![row.abs_slot,row.block_no,row.epoch_no,row.block_time].every(n=>Number.isSafeInteger(n)&&n>=0) ||
          row.block_time*1000>now()+15_000 || row.block_time*1000<now()-75_000) throw Error('keeper-index');
      return {slot:row.abs_slot,height:row.block_no,epoch:row.epoch_no,blockTime:row.block_time};
    }});
  return {chain,reads,request};
}

export function createPreprodKeeper({key,period=300_000,fetcher=fetch,now=Date.now}) {
  const {chain,reads,request}=createPreprodLedger({period,version:memberFeeScheme,fetcher,now});

  const query=async(path,input)=>{
    const response=await request(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)});
    if(!response.ok)throw Error('keeper-collateral-index');const rows=await response.json();if(!Array.isArray(rows))throw Error('keeper-collateral-index');return rows;
  };
  const collateralFor=head=>selectConfirmedKeeperCollateral({address:key.address,reads,query,head});
  const refId=input=>String(input.transactionId())+'#'+String(input.index());
  async function prepare(row,latest,head) {
    if (!key) throw Error('keeper-key-required');
    const chosen=await collateralFor(head);if(!chosen)throw Error('keeper-collateral-unavailable');
    const {input,output}=chosen,collateralInputLovelace=BigInt(output.amount[0].quantity),expectedCollateralRef=input.txHash+'#'+input.outputIndex;
    const utxo=cst.TransactionUnspentOutput.fromCore([{txId:input.txHash,index:input.outputIndex},{address:output.address,value:{coins:collateralInputLovelace}}]).toCbor();
    // The wallet snapshot intentionally contains only the confirmed collateral.
    // None of this ADA can become a normal input or change in a successful charge.
    const wallet={networkId:0,changeAddress:key.changeAddress,utxos:[utxo]};
    const {summary,preview}=await chain.quote('charge',{wallet,vaultId:row.vaultId,latest,head});
    const body=cst.Transaction.fromCbor(summary.unsignedCbor).body(),fee=body.fee();
    const costs=assertAutopayWalletCosts(body,{collateralInputLovelace,expectedCollateralRef,returnAddress:key.address});
    const vaultRef=latest.utxo.input.txHash+'#'+latest.utxo.input.outputIndex;
    const vaultCoin=BigInt(latest.utxo.output.amount.find(x=>x.unit==='lovelace').quantity),amount=BigInt(latest.state.amount);
    if(chain.terms.scheme!=='dyad-autopay-member-fee-v2'||chain.terms.feePayer!=='member-vault'||chain.terms.feeBudgetPerCycleLovelace!=='1000000'||typeof latest.state.feeRemaining!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(latest.state.feeRemaining))throw Error('keeper-member-fee-scope');
    const feeRemaining=BigInt(latest.state.feeRemaining),remaining=amount*BigInt(latest.state.cycles-latest.state.paid);
    if(feeRemaining<fee||summary.scheme!==chain.terms.scheme||summary.feePayer!==chain.terms.feePayer||summary.feeRemainingLovelace!==String(feeRemaining)||summary.remainingLovelace!==String(remaining)||summary.feeBudgetLovelace!==String(BigInt(latest.state.cycles)*1_000_000n))throw Error('keeper-member-fee-summary');
    const merchantAddress=cst.serializeAddress({pubKeyHash:latest.state.merchant.payment,stakeCredentialHash:latest.state.merchant.stake},0);
    const normal=body.inputs().values(),outputs=body.outputs();
    const merchant=outputs.filter(out=>out.toCore().address===merchantAddress&&out.amount().coin()===amount&&!out.amount().multiasset()?.size);
    const continuation=outputs.filter(out=>out.toCore().address===latest.utxo.output.address&&out.amount().coin()===vaultCoin-amount-fee&&out.amount().multiasset()?.size===1&&out.amount().multiasset()?.get(chain.terms.policy+row.vaultId)===1n);
    if(summary.network!=='preprod'||summary.action!=='charge'||summary.vaultId!==row.vaultId||Object.entries(costs).some(([name,value])=>summary[name]!==value)||fee<1n||fee>1_000_000n||normal.length!==1||refId(normal[0])!==vaultRef||vaultRef===expectedCollateralRef||outputs.length!==2||merchantAddress===key.address||merchant.length!==1||continuation.length!==1||body.mint()?.size)throw Error('keeper-member-fee-body');
    const inline=continuation[0].datum()?.asInlineData();if(!inline)throw Error('keeper-member-fee-datum');
    const after=decodeVault(inline.toCbor(),period,memberFeeScheme);
    const immutable=({paid,nextDue,feeRemaining,...terms})=>JSON.stringify(terms);
    if(after.paid!==latest.state.paid+1||after.feeRemaining!==String(feeRemaining-fee)||immutable(after)!==immutable(latest.state))throw Error('keeper-member-fee-datum');
    const lower=body.validityStartInterval(),upper=body.ttl();
    if(!Number.isSafeInteger(lower)||!Number.isSafeInteger(upper)||lower!==summary.validFromSlot||upper!==summary.expiresAtSlot||
       lower<head.slot||upper<=lower||upper-lower>chargeValiditySlots||upper<=chain.wallSlot()+chargeQuoteMarginSlots)
      throw Error('keeper-quote-stale');
    assertMemberFeeChargeBody(body,latest,chain.terms.policy,chain.terms.scriptAddress,period,timing.timeAt(upper));
    const assembled=await chain.assemble(preview,key.witness(summary.txHash));
    return {txHash:assembled.txHash,signedCbor:assembled.signedCbor,validFromSlot:lower,validUntil:upper,feeLovelace:String(fee)};
  }

  async function submit(cbor,expectedHash) {
    const tx=cst.Transaction.fromCbor(cbor);
    const body=tx.body(),ttl=body.ttl(),lower=body.validityStartInterval(),current=timing.slotAt(now());
    const normal=body.inputs().values(),collateral=body.collateral()?.values()??[],outputs=body.outputs(),fee=body.fee(),risk=body.totalCollateral(),returned=body.collateralReturn();
    // Retrying persisted bytes must still be a charge under this exact new policy,
    // never a legacy transaction or a transfer funded by the keeper wallet.
    const continuation=outputs.filter(out=>out.toCore().address===chain.terms.scriptAddress&&out.amount().multiasset()?.size===1&&[...out.amount().multiasset()].some(([asset,quantity])=>String(asset).startsWith(chain.terms.policy)&&String(asset).length===120&&quantity===1n));
    if(!key||chain.terms.scheme!==memberFeeScheme||normal.length!==1||collateral.length!==1||refId(normal[0])===refId(collateral[0])||outputs.length!==2||continuation.length!==1||outputs.some(out=>out.toCore().address===key.address)||body.mint()?.size||typeof fee!=='bigint'||fee<1n||fee>1_000_000n||typeof risk!=='bigint'||risk<1n||risk>2_000_000n||!returned||returned.toCore().address!==key.address||returned.amount().multiasset()?.size)throw Error('keeper-member-fee-retry');
    if (!hexId.test(expectedHash)||String(tx.getId())!==expectedHash || !Number.isSafeInteger(ttl)||!Number.isSafeInteger(lower)||ttl<=lower||ttl-lower>chargeValiditySlots||lower>current+15||ttl<=current+10)
      throw Error('keeper-submit-expired');
    const response=await request('submittx',{method:'POST',headers:{'content-type':'application/cbor'},body:Buffer.from(cbor,'hex')});
    if (!response.ok) throw Error('keeper-submit');
    const responseBody=(await response.text()).trim();
    if (responseBody.length>128) throw Error('keeper-submit');
    let hash;
    try { hash=JSON.parse(responseBody); } catch { hash=responseBody; }
    if (hash!==expectedHash) throw Error('keeper-submit');
    return hash;
  }

  async function funded() {
    if (!key) return false;
    return !!await collateralFor(await chain.clock());
  }
  return {chain,prepare,submit,funded,keeperPayment:key?.payment??null};
}
