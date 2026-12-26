import {blake2b} from '@noble/hashes/blake2b';
import {
  applyParamsToScript,collateral,cst,deserializeDatum,guard,mConStr0,mConStr1,mPubKeyAddress,
  mint,output,outputReference,resolveScriptHash,serializeData,spend,TxBuilder,validity
} from '@meshsdk/core';
import {assembleWalletWitness,chainCoin,createKoiosPreprodReads,decodeWallet,parseProtocol,verifiedJoinInputs}
  from '../worker-beta/unsigned-preprod.ts';
import {classifyAutopayFunding} from './autopay-funding.mjs';
import {autopayCode,memberFeeAutopayCode} from './autopay-blueprint.mjs';
import {hash28,hash32,index,merchantId,tiers,validTierLovelace,walletIdentity} from './evergreen-policy.mjs';

export const scheme = 'dyad-autopay-v1';
export const memberFeeScheme = 'dyad-autopay-member-fee-v2';
export const periodNormal = 2_592_000_000;
export const periodTest = 300_000;
export const reserve = 5_000_000n;
export const maxCycles = 6;
// Testnet safety budget: separate successful network fee and phase-2 collateral loss.
export const maxNetworkFee = 1_000_000n;
export const maxCollateralRisk = 2_000_000n;
const depth = 6;
const validitySlots = 90;
export const chargeValiditySlots = 120;
export const chargeQuoteMarginSlots = 50;
const base = 'https://preprod.koios.rest/api/v1/';
const conflict = code => Object.assign(Error(code),{code});
const matches = (pattern,value) => typeof value==='string' && pattern.test(value);
const addressFor = ({payment,stake}) => cst.serializeAddress({pubKeyHash:payment,stakeCredentialHash:stake},0);
const addressData = ({payment,stake}) => mPubKeyAddress(payment,stake);
const paymentRemaining = state => (BigInt(state.cycles)-BigInt(state.paid))*BigInt(state.amount);
const vaultValue = state => reserve+paymentRemaining(state)+BigInt(state.feeRemaining??0);
const cancelValue = vaultValue;

export function vaultIdFor({txHash,outputIndex}) {
  const bytes=serializeData(outputReference(txHash,outputIndex),'JSON');
  return Buffer.from(blake2b(Buffer.from(bytes,'hex'),{dkLen:32})).toString('hex');
}

function datum(state) {
  const terms=mConStr0([
    state.member,addressData(state.refund),addressData(state.merchant),state.shop,state.tier,
    BigInt(state.amount),state.cycles,state.firstDue,state.expiresAt,state.tag
  ]);
  return mConStr0([terms,state.vaultId,state.paid,state.nextDue,...(state.feeRemaining===undefined?[]:[BigInt(state.feeRemaining)])]);
}

function fields(value,n) {
  if (Number(value?.constructor)!==0 || !Array.isArray(value.fields) || value.fields.length!==n) throw Error('datum');
  return value.fields;
}

function bytes(value,pattern) {
  if (!matches(pattern,value?.bytes)) throw Error('datum');
  return value.bytes;
}

function integer(value) {
  const number=Number(value?.int);
  if (!index(number)) throw Error('datum');
  return number;
}

function decodeAddress(value) {
  const [payment,stake]=fields(value,2);
  return {payment:bytes(fields(payment,1)[0],hash28),stake:bytes(fields(fields(fields(stake,1)[0],1)[0],1)[0],hash28)};
}

export function decodeVault(cbor,period,version=scheme) {
  if (![scheme,memberFeeScheme].includes(version)) throw Error('datum-version');
  const v2=version===memberFeeScheme;
  const [terms,id,paid,nextDue,feeRemaining]=fields(deserializeDatum(cbor),v2?5:4);
  const [member,refund,merchant,shop,tier,amount,cycles,firstDue,expiresAt,tag]=fields(terms,10);
  const state={
    member:bytes(member,hash28),refund:decodeAddress(refund),merchant:decodeAddress(merchant),
    shop:bytes(shop,merchantId),tier:integer(tier),amount:String(amount?.int),cycles:integer(cycles),
    firstDue:integer(firstDue),expiresAt:integer(expiresAt),tag:bytes(tag,hash32),vaultId:bytes(id,hash32),
    paid:integer(paid),nextDue:integer(nextDue),...(v2?{feeRemaining:String(integer(feeRemaining))}:{})
  };
  if (state.refund.payment!==state.member || state.merchant.payment===state.member || !tiers[state.tier] ||
      !validTierLovelace(state.amount) || state.cycles<1 || state.cycles>maxCycles || state.paid>state.cycles ||
      state.expiresAt!==state.firstDue+state.cycles*period || state.nextDue<state.firstDue ||
      (state.paid===0 && state.nextDue!==state.firstDue) || state.nextDue>state.expiresAt+period || (v2&&(BigInt(state.feeRemaining)>BigInt(state.cycles)*maxNetworkFee || BigInt(state.feeRemaining)<BigInt(state.cycles-state.paid)*maxNetworkFee || (state.paid===0&&BigInt(state.feeRemaining)!==BigInt(state.cycles)*maxNetworkFee)))) throw Error('datum');
  return state;
}

export function vaultTag(mac,policy,state) {
  return mac(state.feeRemaining===undefined?scheme:memberFeeScheme,JSON.stringify([
    'preprod',policy,state.vaultId,state.member,state.refund.payment,state.refund.stake,state.merchant.payment,
    state.merchant.stake,state.shop,state.tier,state.amount,state.cycles,state.firstDue,state.expiresAt
  ])).toString('hex');
}

/**
 * Inspect the actual serialized transaction body, not the quote's claimed fee.
 * Reject implicit/full collateral consumption, collateral selected from a normal
 * spending input, and any collateral change not returned to the member/keeper.
 */
export function assertAutopayWalletCosts(body,{collateralInputLovelace,expectedCollateralRef,returnAddress,collateralPercent}) {
  const fee=body.fee(), risk=body.totalCollateral(), returned=body.collateralReturn();
  const refs=body.collateral()?.values()??[];
  const refId=input=>String(input.transactionId())+'#'+String(input.index());
  const normalRefs=new Set(body.inputs().values().map(refId));
  if (typeof fee!=='bigint'||fee<1n||fee>maxNetworkFee||
      typeof risk!=='bigint'||risk<1n||risk>maxCollateralRisk||
      typeof collateralInputLovelace!=='bigint'||collateralInputLovelace<reserve||
      refs.length!==1||(expectedCollateralRef!==undefined && refId(refs[0])!==expectedCollateralRef)||
      normalRefs.has(refId(refs[0]))||!returned||returned.toCore().address!==returnAddress||
      returned.amount().multiasset()?.size||typeof returned.amount().coin()!=='bigint'||
      returned.amount().coin()<1n||risk+returned.amount().coin()!==collateralInputLovelace)
    throw conflict('autopay-fee-budget');
  if (collateralPercent!==undefined && (!Number.isSafeInteger(collateralPercent)||collateralPercent<=0||
      risk<(fee*BigInt(collateralPercent)+99n)/100n)) throw conflict('autopay-fee-budget');
  return {feeLovelace:String(fee),collateralAtRiskLovelace:String(risk),
    collateralReturnLovelace:String(returned.amount().coin()),collateralReturnAddress:returnAddress,
    collateralInputLovelace:String(collateralInputLovelace)};
}

// Independent serialized-body validation; never trust quote summary or builder's selected input list.
export function assertMemberFeeChargeBody(body,latest,policy,address,period,upperTime){
  const prior=latest.state,ref=latest.utxo.input,fee=body.fee(),inputs=body.inputs().values();
  if (inputs.length!==1||String(inputs[0].transactionId())!==ref.txHash||inputs[0].index()!==BigInt(ref.outputIndex)||
      fee<1n||fee>maxNetworkFee||BigInt(prior.feeRemaining)<fee||body.mint()?.size||body.withdrawals()?.size||
      body.certs()?.size()||body.referenceInputs()?.size()||body.update()||body.votingProcedures()||body.proposalProcedures()?.size()||body.donation()||
      body.outputs().length!==2) throw conflict('autopay-fee-budget');
  const [pay,next]=body.outputs(),assets=next.amount().multiasset();
  const expected={...prior,paid:prior.paid+1,nextDue:upperTime+period,feeRemaining:String(BigInt(prior.feeRemaining)-fee)};
  if(pay.toCore().address!==addressFor(prior.merchant)||pay.amount().coin()!==BigInt(prior.amount)||
      pay.amount().multiasset()?.size||pay.datum()||pay.scriptRef()||next.toCore().address!==address||next.scriptRef()||
      assets?.size!==1||assets.get(policy+prior.vaultId)!==1n||next.amount().coin()!==vaultValue(expected)||
      !next.datum()?.asInlineData()||JSON.stringify(decodeVault(next.datum().asInlineData().toCbor(),period,memberFeeScheme))!==JSON.stringify(expected))
    throw conflict('autopay-fee-budget');
  return true;
}

export function createAutopayChain({period,version=scheme,tip,mac,now:clockNow=Date.now,fetcher=fetch,reads=createKoiosPreprodReads(fetcher),protocolSnapshot}) {
  if (![periodNormal,periodTest].includes(period)) throw Error('period');
  if (![scheme,memberFeeScheme].includes(version)) throw Error('policy-version');
  const v2=version===memberFeeScheme;
  const code=applyParamsToScript(v2?memberFeeAutopayCode:autopayCode,[BigInt(period)]);
  const script={code,version:'V3'};
  const policy=resolveScriptHash(code,'V3');
  const timing=new TxBuilder({network:'preprod',evaluator:null});
  const address=timing.scriptAddress(script);
  const newPins={
    [periodTest]:'ee21cdcc7d09dc0198c0683282f8f41196a94168aa06da8162b02934',
    [periodNormal]:'314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b'
  };
  const legacyPins={
    [periodTest]:'a5b0b29a507bb148450acf5be1f40cc14278dfe2d0cc0effc624a60b',
    [periodNormal]:'427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c'
  };
  if(policy!==(v2?newPins:legacyPins)[period]) throw Error('autopay-policy-pin');
  const feeTerms=v2?{feePayer:'member-vault',feeBudgetPerCycleLovelace:String(maxNetworkFee)}:{};
  const terms={scheme:version,...feeTerms,periodMs:period,minCycles:1,maxCycles,reserveLovelace:String(reserve),scriptAddress:address,policy,
    testMode:period===periodTest,confirmationBlocks:depth};

  async function request(path,body) {
    const response=await fetcher(base+path,{cache:'no-store',signal:AbortSignal.timeout(8000),
      ...(body?{method:'POST',body:JSON.stringify(body),headers:{'content-type':'application/json'}}:{})});
    if (!response.ok) throw Error('index');
    const rows=await response.json();
    if (!Array.isArray(rows)) throw Error('index');
    return rows;
  }

  async function getProtocol(epoch) {
    if (protocolSnapshot) return protocolSnapshot(epoch);
    const rows=await request('epoch_params?_epoch_no='+epoch);
    const params=parseProtocol(rows,epoch);
    const costModels=['PlutusV1','PlutusV2','PlutusV3'].map(language=>rows[0].cost_models?.[language]);
    if (costModels.some(model=>!Array.isArray(model)||model.length<100||model.length>400||
      !model.every(Number.isSafeInteger))) throw Error('cost-models');
    return {params,costModels};
  }

  async function clock() {
    const head=await tip();
    const now=timing.timeAt(head.slot);
    if (!index(head.slot) || !index(head.height) || !index(head.epoch) || now!==head.blockTime*1000) throw Error('tip');
    return {...head,now};
  }

  const wallSlot=()=>timing.slotAt(clockNow());

  function readOutput(row,vaultId,txHash) {
    const asset=row.asset_list?.find(asset=>asset.policy_id===policy && asset.asset_name===vaultId);
    if (!asset) return null;
    if (row.payment_addr?.bech32!==address || row.asset_list.length!==1 || String(asset.quantity)!=='1' ||
        !index(row.tx_index) || row.reference_script || !row.inline_datum) throw Error('vault-output');
    const data=row.inline_datum.bytes??serializeData(row.inline_datum.value,'JSON');
    const state=decodeVault(data,period,version);
    if (state.vaultId!==vaultId || String(row.value)!==String(vaultValue(state))) throw Error('vault-output');
    return {state,utxo:{input:{txHash,outputIndex:row.tx_index},
      output:{address,amount:[{unit:'lovelace',quantity:String(row.value)},{unit:policy+vaultId,quantity:'1'}],plutusData:data}}};
  }

  async function observe(vaultId,knownHead) {
    const head=knownHead??await clock();
    const events=await request('asset_txs?_asset_policy='+policy+'&_asset_name='+vaultId+'&_history=true&limit=9');
    if (!events.length) return {head,entries:[],latest:null};
    if (events.length>maxCycles+2 ||
        events.some(row=>!matches(hash32,row?.tx_hash)) || new Set(events.map(row=>row.tx_hash)).size!==events.length) throw Error('vault-history');
    const ids=events.map(row=>row.tx_hash);
    const records=await request('tx_info',{_tx_hashes:ids,_inputs:true,_assets:true,_scripts:true});
    if (records.length!==ids.length || new Set(records.map(row=>row.tx_hash)).size!==ids.length ||
        records.some(row=>!ids.includes(row.tx_hash)||!Array.isArray(row.plutus_contracts)||
          !row.plutus_contracts.some(contract=>contract.script_hash===policy)||
          row.plutus_contracts.some(contract=>contract.valid_contract!==true)||!index(row.block_height)||
          row.block_height>head.height||!index(row.absolute_slot)||row.absolute_slot>head.slot)) throw Error('vault-history');

    // Follow the unique minted thread by its spent out refs, including successive transactions in one block.
    let previous=null;
    const entries=[];
    while (records.length) {
      const expected=previous?.utxo?.input;
      const matchesPrevious=row=>Array.isArray(row.inputs) && (previous===null ?
        row.assets_minted?.some(asset=>asset.policy_id===policy&&asset.asset_name===vaultId&&String(asset.quantity)==='1') :
        expected && row.inputs.some(input=>input.tx_hash===expected.txHash && input.tx_index===expected.outputIndex));
      const found=records.filter(matchesPrevious);
      if (found.length!==1) throw Error('vault-history');
      const [row]=found;
      records.splice(records.indexOf(row),1);
      if (!Array.isArray(row.outputs)) throw Error('vault-history');
      const contents=row.outputs.map(out=>readOutput(out,vaultId,row.tx_hash)).filter(Boolean);
      const closed=contents.length===0;
      const next=contents[0]??null;
      if (contents.length>1 || (previous===null && (!next || next.state.paid!==0)) ||
          (previous && (closed ?
            !row.assets_minted?.some(asset=>asset.policy_id===policy&&asset.asset_name===vaultId&&String(asset.quantity)==='-1') :
            row.absolute_slot<previous.slot || row.block_height<previous.block ||
            next.state.tag!==previous.state.tag || next.state.paid!==previous.state.paid+1))) throw Error('vault-history');
      if (closed && records.length) throw Error('vault-history');
      const payment=previous!==null && !closed;
      if (payment) {
        // An increment is not revenue evidence unless the decoded immutable
        // terms still match and the actual indexed tx paid the contracted
        // merchant; the reserve/output to self never counts as an installment.
        const termsOf=({paid,nextDue,feeRemaining,...terms})=>JSON.stringify(terms);
        if (termsOf(next.state)!==termsOf(previous.state)) throw Error('vault-history');
        const recipient=addressFor(previous.state.merchant);
        const credited=row.outputs.filter(out=>out.payment_addr?.bech32===recipient).reduce((sum,out)=>{
          if (typeof out.value!=='string' || !/^(0|[1-9][0-9]{0,19})$/.test(out.value)) throw Error('vault-payment');
          return sum+BigInt(out.value);
        },0n);
        if (credited<BigInt(previous.state.amount)) throw Error('vault-payment');
        if(v2){
          const fee=BigInt(previous.state.feeRemaining)-BigInt(next.state.feeRemaining);
          if(fee<1n||fee>maxNetworkFee||String(row.fee)!==String(fee)||credited!==BigInt(previous.state.amount)||
             row.inputs.length!==1||row.outputs.length!==2)throw Error('vault-fee-evidence');
        }
      }
      previous={closed,payment,state:next?.state??previous.state,utxo:next?.utxo??null,
        txHash:row.tx_hash,slot:row.absolute_slot,block:row.block_height,confirmed:head.height-row.block_height>=depth,...(v2&&payment?{networkFee:String(BigInt(previous.state.feeRemaining)-BigInt(next.state.feeRemaining))}:{})};
      entries.push(previous);
    }
    return {head,entries,latest:previous};
  }

  function display(vaultId,observation) {
    const {head,entries,latest}=observation;
    if (!latest) return {vaultId,scheme:version,...feeTerms,state:'awaiting-index',eligible:false,paidUntil:null};
    const {state,closed,confirmed,txHash,block}=latest;
    const paid=entries.findLast(entry=>entry.confirmed && entry.payment);
    const paidUntil=paid?.state.nextDue??null;
    const now=Math.max(head.now,clockNow());
    const eligible=paidUntil!==null && paidUntil>now;
    const status=!confirmed?'pending-confirmation':closed?'cancelled':
      state.paid===state.cycles?'completed':now>=state.expiresAt?'expired':now>=state.nextDue?'due':state.paid===0?'funded':'active';
    return {vaultId,scheme:version,...feeTerms,state:status,eligible,paidUntil,txHash,block,confirmed,shop:state.shop,tier:tiers[state.tier].id,
      lovelace:state.amount,cycles:state.cycles,remainingCycles:closed?0:state.cycles-state.paid,
      paidCycles:state.paid,firstDue:state.firstDue,nextDue:closed||state.paid===state.cycles?null:state.nextDue,
      expiresAt:state.expiresAt,reserveLovelace:String(reserve),
      remainingLovelace:closed?'0':String(paymentRemaining(state)),
      ...(v2?{feeRemainingLovelace:closed?'0':state.feeRemaining,networkFeePaidLovelace:String(entries.filter(e=>e.confirmed&&e.payment).reduce((total,e)=>total+BigInt(e.networkFee),0n))}:{}),refundableLovelace:closed?'0':String(cancelValue(state))};
  }

  async function payerInputs(wallet,collateralOnly=false,depositLovelace=null) {
    const payer=await decodeWallet(wallet,true);
    const inputs=(await verifiedJoinInputs(reads,payer,address)).filter(u=>cst.deserializeAddress(u.output.address)
      .toBytes().slice(2,58)===payer.paymentHash);
    inputs.sort((a,b)=>chainCoin(a)>chainCoin(b)?-1:chainCoin(a)<chainCoin(b)?1:0);
    const coin=inputs.findLast(u=>chainCoin(u)>=reserve);
    if(depositLovelace!==null){
      const fundingIssue=classifyAutopayFunding(inputs.map(chainCoin),{collateralLovelace:reserve,depositLovelace});
      if(fundingIssue)throw conflict(fundingIssue);
    }
    if (!coin || (!collateralOnly&&inputs.length<2)) throw conflict('autopay-collateral');
    const available=collateralOnly?[]:inputs.filter(u=>u!==coin);
    return {payer,available,coin};
  }

  const makeVaultOutput = state => output({address,value:{lovelace:vaultValue(state),[policy+state.vaultId]:1n},
    datum:{type:'inline',data:datum(state)}});

  async function quote(action,{wallet,offer,shop,cycles,vaultId,latest,head}) {
    // Complete provider-heavy wallet/protocol reads before starting a keeper charge's
    // short validity window. Member open/cancel retain their existing 90-slot path.
    // The caller has already verified the complete asset history/current vault.
    // Independently re-check that exact confirmed out-ref is still unspent,
    // in parallel with wallet and protocol reads (a successor must spend it).
    const [{payer,available,coin},{params,costModels}]=await Promise.all([
      payerInputs(wallet,v2&&action==='charge',action==='open'?reserve+BigInt(cycles)*(BigInt(offer.lovelace)+(v2?maxNetworkFee:0n)):null),getProtocol(head.epoch),action==='charge'?verifyUnspent(latest):null]);
    const builder=new TxBuilder({network:'preprod',params,costModels});
    let quoteHead=head;
    if(action==='charge') {
      // The final provider round trip anchors validity; no remote read follows
      // until after local transaction construction/evaluation.
      quoteHead=await clock();
      if(quoteHead.epoch!==head.epoch||quoteHead.slot<head.slot)throw conflict('autopay-state-changed');
    }
    const lower=quoteHead.slot,upper=action==='charge'?
      Math.min(lower+chargeValiditySlots,timing.slotAt(latest.state.expiresAt)):lower+validitySlots;
    if(action==='charge'&&(upper<=lower||upper<=wallSlot()+chargeQuoteMarginSlots))throw conflict('autopay-quote-stale');
    let state,parts,chargeParts;
    if (action==='open') {
      const seed=available[0];
      const refund=walletIdentity(wallet.changeAddress),merchant=walletIdentity(shop.address);
      const firstDue=timing.timeAt(upper+90);
      state={member:payer.paymentHash,refund,merchant,shop:shop.id,tier:tiers.findIndex(t=>t.id===offer.id),
        amount:offer.lovelace,cycles,firstDue,expiresAt:firstDue+cycles*period,vaultId:vaultIdFor(seed.input),paid:0,nextDue:firstDue,...(v2?{feeRemaining:String(BigInt(cycles)*maxNetworkFee)}:{})};
      state.tag=vaultTag(mac,policy,state);
      const {txHash,outputIndex}=seed.input;
      parts=[spend.pubKey({utxo:seed}),guard.pubKey({keyHash:payer.paymentHash}),
        mint.plutus({script,redeemer:{data:{type:'JSON',content:{constructor:0,fields:[outputReference(txHash,outputIndex)]}}},
          assets:{[state.vaultId]:1n}}),makeVaultOutput(state)];
    } else {
      state=latest.state;
      if (state.vaultId!==vaultId) throw Error('vault-id');
      const unlock=spend.plutus({script,utxo:latest.utxo,datum:'inline',redeemer:{data:action==='cancel'?mConStr1([]):mConStr0([])}});
      if (action==='cancel') {
        if (state.member!==payer.paymentHash) throw conflict('autopay-holder');
        parts=[unlock,guard.pubKey({keyHash:payer.paymentHash}),mint.plutus({script,redeemer:{data:mConStr1([])},
          assets:{[vaultId]:-1n}}),output({address:addressFor(state.refund),value:{lovelace:cancelValue(state)}})];
      } else {
        if (state.paid>=state.cycles || quoteHead.now<state.nextDue || timing.timeAt(upper)>state.expiresAt) throw conflict('autopay-not-due');
        const next={...state,paid:state.paid+1,nextDue:timing.timeAt(upper)+period};
        parts=[unlock,output({address:addressFor(state.merchant),value:{lovelace:BigInt(state.amount)}}),makeVaultOutput(next)];
        if(v2)chargeParts=fee=>{
          if(fee<1n||fee>maxNetworkFee||fee>BigInt(state.feeRemaining))throw conflict('autopay-fee-budget');
          return [unlock,parts[1],makeVaultOutput({...next,feeRemaining:String(BigInt(state.feeRemaining)-fee)})];
        };
      }
    }

    let built;
    try {
      const baseParts=[validity({invalidBefore:lower,invalidHereafter:upper}),collateral({utxo:coin})];
      const options={payer:{changeAddress:payer.address,utxos:available},topUpCollateral:false};
      if(chargeParts){
        // Start below the minimum; Mesh evaluates the real fee-matched datum and
        // returns the minimum from the final balanced body, including scripts and
        // collateral witness. Retry strictly increasing, within the signed cap.
        let fee=1n;
        for(let attempt=0;attempt<12;attempt++){
          try{built=await builder.build([...baseParts,...chargeParts(fee)],{...options,fee});break;}
          catch(error){
            const minimum=error?.details?.minFee;
            if(error?.code!=='FEE_TOO_LOW'||typeof minimum!=='bigint'||minimum<=fee)throw error;
            if(minimum>maxNetworkFee)throw conflict('autopay-fee-budget');
            fee=minimum;
          }
        }
        if(!built)throw conflict('autopay-fee-budget');
        assertMemberFeeChargeBody(cst.Transaction.fromCbor(built.tx).body(),latest,policy,address,period,timing.timeAt(upper));
      }else built=await builder.build([...baseParts,...parts],options);
    } catch (error) {
      if (error?.code==='INSUFFICIENT_COLLATERAL') throw conflict('autopay-collateral');
      if (error?.code==='INSUFFICIENT_FUNDS') throw conflict('no-funds');
      throw error;
    }
    const costs=assertAutopayWalletCosts(cst.Transaction.fromCbor(built.tx).body(),{
      collateralInputLovelace:chainCoin(coin), expectedCollateralRef:coin.input.txHash+'#'+coin.input.outputIndex,
      returnAddress:payer.address, collateralPercent:params.collateralPercent
    });
    if (costs.feeLovelace!==String(built.fee)) throw conflict('autopay-fee-budget');
    if(action==='charge'&&upper<=wallSlot()+chargeQuoteMarginSlots)throw conflict('autopay-quote-stale');
    const preview={network:'preprod',txHash:built.txHash,expiresAtSlot:upper,previewRecord:built.toJSON()};
    return {state,preview,summary:{action,scheme:version,...feeTerms,network:'preprod',vaultId:state.vaultId,unsignedCbor:built.tx,txHash:built.txHash,
      expiresAtSlot:upper,validFromSlot:lower,...costs,periodMs:period,
      lovelace:state.amount,cycles:state.cycles,firstDue:state.firstDue,expiresAt:state.expiresAt,
      reserveLovelace:String(reserve),
      ...(v2?{paymentPrincipalLovelace:String(BigInt(state.cycles)*BigInt(state.amount)),
        feeBudgetLovelace:String(BigInt(state.cycles)*maxNetworkFee),feeRemainingLovelace:state.feeRemaining,
        remainingLovelace:String(paymentRemaining(state))}:{}),depositLovelace:action==='open'?String(vaultValue(state)):null,
      refundLovelace:action==='cancel'?String(cancelValue(state)):null}};
  }

  async function verifyUnspent(latest) {
    const ref=latest?.utxo?.input;
    if(!latest?.confirmed||!matches(hash32,ref?.txHash)||!index(ref?.outputIndex))throw conflict('autopay-state-changed');
    // Koios utxo_info returns both spent and unspent outputs; require the
    // explicit unspent flag, never infer it from the presence of an old output.
    const rows=await request('utxo_info',{_utxo_refs:[ref.txHash+'#'+ref.outputIndex],_extended:false});
    if(rows.length!==1||rows[0].tx_hash!==ref.txHash||rows[0].tx_index!==ref.outputIndex||rows[0].is_spent!==false)
      throw conflict('autopay-state-changed');
    return true;
  }
  async function verifyAbsent(openTxHash) {
    if (!matches(hash32,openTxHash)) throw Error('vault-history');
    const records=await request('tx_info',{_tx_hashes:[openTxHash],_inputs:true,_assets:true,_scripts:true});
    // Successful inclusion, invalid inclusion, or malformed/incomplete data
    // are not proof that the asset history is absent. Keep it blocked.
    if (records.length!==0) throw Error('vault-history');
  }
  return {terms,clock,wallSlot,observe,display,quote,verifyAbsent,verifyUnspent,authentic:state=>vaultTag(mac,policy,state)===state.tag,assemble:assembleWalletWitness};
}
