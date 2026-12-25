import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import {assertAutopayWalletCosts,createAutopayChain,chargeValiditySlots,chargeQuoteMarginSlots} from '../.work/off-chain/scripts/autopay-chain.mjs';
import {createKoiosPreprodReads} from '../.work/off-chain/worker-beta/unsigned-preprod.ts';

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

export function createPreprodLedger({period,fetcher=fetch,now=Date.now}) {
  const request=async(path,options={})=>fetcher(base+path,{...options,cache:'no-store',
    redirect:'error',signal:AbortSignal.timeout(timeout)});
  const reads=createKoiosPreprodReads((url,options)=>fetcher(url,{...options,redirect:'error'}));
  const chain=createAutopayChain({period,reads,now,fetcher:(url,options)=>fetcher(url,{...options,redirect:'error'}),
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
  const {chain,reads,request}=createPreprodLedger({period,fetcher,now});

  async function prepare(row,latest,head) {
    if (!key) throw Error('keeper-key-required');
    const inputs=(await reads.utxos([key.address])).get(key.address)??[];
    const utxos=inputs.filter(({output})=>output.amount.length===1&&output.amount[0].unit==='lovelace' &&
      !output.dataHash&&!output.plutusData&&!output.scriptRef&&!output.scriptHash)
      .sort((a,b)=>Math.sign(Number(BigInt(b.output.amount[0].quantity)-BigInt(a.output.amount[0].quantity))))
      .slice(0,12).map(({input,output})=>cst.TransactionUnspentOutput.fromCore([
        {txId:input.txHash,index:input.outputIndex},
        {address:output.address,value:{coins:BigInt(output.amount[0].quantity)}}
      ]).toCbor());
    const wallet={networkId:0,changeAddress:key.changeAddress,utxos};
    const {summary,preview}=await chain.quote('charge',{wallet,vaultId:row.vaultId,latest,head});
    const body=cst.Transaction.fromCbor(summary.unsignedCbor).body();
    const collateral=body.totalCollateral();
    const returned=body.collateralReturn();
    const fee=BigInt(summary.feeLovelace);
    if (summary.network!=='preprod'||summary.action!=='charge'||summary.vaultId!==row.vaultId||
        fee<1n || fee>1_000_000n || typeof collateral!=='bigint' || collateral<1n || collateral>2_000_000n ||
        !returned || returned.toCore().address!==key.address ||
        collateral+returned.amount().coin()!==BigInt(summary.collateralInputLovelace)) throw Error('keeper-fee-budget');
    const lower=body.validityStartInterval(),upper=body.ttl();
    if(!Number.isSafeInteger(lower)||!Number.isSafeInteger(upper)||lower!==summary.validFromSlot||upper!==summary.expiresAtSlot||
       lower<head.slot||upper<=lower||upper-lower>chargeValiditySlots||upper<=chain.wallSlot()+chargeQuoteMarginSlots)
      throw Error('keeper-quote-stale');
    const assembled=await chain.assemble(preview,key.witness(summary.txHash));
    return {txHash:assembled.txHash,signedCbor:assembled.signedCbor,validFromSlot:lower,validUntil:upper,feeLovelace:summary.feeLovelace};
  }

  async function submit(cbor,expectedHash) {
    const tx=cst.Transaction.fromCbor(cbor);
    const ttl=tx.body().ttl(),lower=tx.body().validityStartInterval(),current=timing.slotAt(now());
    if (!hexId.test(expectedHash)||String(tx.getId())!==expectedHash || !Number.isSafeInteger(ttl)||!Number.isSafeInteger(lower)||ttl<=lower||ttl-lower>chargeValiditySlots||lower>current+15||ttl<=current+10)
      throw Error('keeper-submit-expired');
    const response=await request('submittx',{method:'POST',headers:{'content-type':'application/cbor'},body:Buffer.from(cbor,'hex')});
    if (!response.ok) throw Error('keeper-submit');
    const body=(await response.text()).trim();
    if (body.length>128) throw Error('keeper-submit');
    let hash;
    try { hash=JSON.parse(body); } catch { hash=body; }
    if (hash!==expectedHash) throw Error('keeper-submit');
    return hash;
  }

  async function funded() {
    if (!key) return false;
    const inputs=(await reads.utxos([key.address])).get(key.address)??[];
    const amounts=inputs.filter(({output})=>output.amount.length===1&&output.amount[0].unit==='lovelace'&&!output.dataHash&&!output.plutusData&&!output.scriptRef&&!output.scriptHash).map(({output})=>BigInt(output.amount[0].quantity)).sort((a,b)=>a>b?-1:a<b?1:0);
    return amounts.length>=2&&amounts[1]>=5_000_000n&&amounts[0]>=6_000_000n;
  }
  return {chain,prepare,submit,funded,keeperPayment:key?.payment??null};
}
