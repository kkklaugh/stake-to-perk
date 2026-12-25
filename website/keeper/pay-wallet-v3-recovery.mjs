// Standalone user-owned recovery: no catalog, HMAC, keeper key, or submit path.
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createPayWalletChain,payWalletPolicyFor} from '../.work/off-chain/scripts/pay-wallet-chain.mjs';
import {createKoiosPreprodReads} from '../.work/off-chain/worker-beta/unsigned-preprod.ts';
import {assertAutopayWalletCosts} from '../.work/off-chain/scripts/autopay-chain.mjs';
import {walletIdentity} from '../core/scripts/evergreen-policy.mjs';
const require=createRequire(new URL('../../off-chain/package.json',import.meta.url));
const {cst,TxBuilder}=require('@meshsdk/core');
const timing=new TxBuilder({network:'preprod',evaluator:null});
const hex=(n,v)=>typeof v==='string'&&v.length===n&&/^[0-9a-f]+$/.test(v);
const decimal=v=>typeof v==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(v);
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const exactKeys=(o,keys)=>record(o)&&Object.keys(o).every(k=>keys.includes(k));
const fail=code=>{throw Error(code);};
const base='https://preprod.koios.rest/api/v1/';
// Only these fixed Preprod READ RPCs are required. No alternate origin, no
// redirect, no credentials, and deliberately no transaction submit RPC.
export function recoveryReadOnlyFetch(fetcher=fetch){return async(url,options={})=>{
 const parsed=new URL(url),method=(options.method??'GET').toUpperCase();
 const path=parsed.pathname.replace(/^\/api\/v1\//,'');
 const allowed=method==='GET'?['tip','epoch_params'].includes(path):method==='POST'&&['asset_utxos','tx_info','utxo_info','address_info'].includes(path);
 if(parsed.origin!=='https://preprod.koios.rest'||!parsed.pathname.startsWith('/api/v1/')||parsed.username||parsed.password||parsed.hash||!allowed||
    (path==='epoch_params'?(!/^\?_epoch_no=[0-9]+$/.test(parsed.search)):!!parsed.search))fail('recovery-read-only');
 return fetcher(parsed.href,{...options,redirect:'error',cache:'no-store',credentials:'omit'});
};}
const ref=i=>String(i.transactionId())+'#'+String(i.index());
const addr=s=>cst.serializeAddress({pubKeyHash:s.payment,stakeCredentialHash:s.stake},0);
const plain=o=>!o.amount().multiasset()?.size&&!o.datum()&&!o.scriptRef();
function validateReceipt(r){
 if(!exactKeys(r,['version','network','scheme','policy','scriptAddress','keeperPayment','walletId','openTxHash'])||r.version!==1||r.network!=='preprod'||r.scheme!=='dyad-pay-wallet-v3'||
    !hex(56,r.policy)||!hex(56,r.keeperPayment)||!hex(64,r.walletId)||!hex(64,r.openTxHash)||typeof r.scriptAddress!=='string')fail('recovery-receipt');
 const pin=payWalletPolicyFor(r.keeperPayment);
 if(pin.policy!==r.policy||pin.scriptAddress!==r.scriptAddress)fail('recovery-policy');
 return {...r};
}
function validateWallet(wallet,latest){
 if(!exactKeys(wallet,['networkId','changeAddress','utxos'])||wallet.networkId!==0||!Array.isArray(wallet.utxos))fail('recovery-wallet');
 const member=walletIdentity(wallet.changeAddress),destination=latest.state.refund;
 if(!member||member.payment!==latest.state.owner||member.payment!==destination.payment||member.stake!==destination.stake)fail('recovery-holder');
}
// Check the actual serialized transaction body against the independently
// located NFT and original payout address, not blindly against quote JSON.
export function assertSmartWalletRecoveryBody(packet,latest,receipt,cbor=packet?.summary?.unsignedCbor){
 const summary=packet?.summary,preview=packet?.preview;
 if(!summary||!preview||packet.version!==1||packet.walletId!==receipt.walletId||packet.openTxHash!==receipt.openTxHash||packet.policy!==receipt.policy||packet.fromTx!==latest.txHash||
    preview.network!=='preprod'||summary.network!=='preprod'||summary.scheme!==receipt.scheme||summary.action!=='close'||summary.policy!==receipt.policy||summary.walletId!==receipt.walletId||
    !hex(64,preview.txHash)||summary.txHash!==preview.txHash||typeof cbor!=='string'||cbor.length>500_000||!/^(?:[0-9a-f]{2})+$/.test(cbor))fail('recovery-preview');
 const tx=cst.Transaction.fromCbor(cbor),body=tx.body(),inputs=body.inputs().values(),outputs=body.outputs(),mint=body.mint(),signers=body.requiredSigners()?.values()??[];
 const {txHash,outputIndex}=latest.utxo.input,destination=addr(latest.state.refund),fee=body.fee(),ttl=body.ttl(),lower=body.validityStartInterval();
 if(tx.isValid()!==true||String(tx.getId())!==preview.txHash||!Number.isSafeInteger(lower)||!Number.isSafeInteger(ttl)||ttl<=lower||ttl-lower>120||ttl!==preview.expiresAtSlot||
    ttl!==summary.expiresAtSlot||lower!==summary.validFromSlot||inputs.length!==1||ref(inputs[0])!==txHash+'#'+outputIndex||outputs.length!==1||!plain(outputs[0])||
    outputs[0].toCore().address!==destination||mint?.size!==1||mint.get(receipt.policy+receipt.walletId)!==-1n||signers.length!==1||signers[0].toCore()!==latest.state.owner||
    body.withdrawals()?.size||body.certs()?.size()||body.referenceInputs()?.size()||body.update()||body.votingProcedures()||body.proposalProcedures()?.size()||body.donation()||
    typeof latest.coin!=='bigint'||fee<=0n||fee>1_000_000n||latest.coin<=fee||outputs[0].amount().coin()!==latest.coin-fee||
    summary.balanceBeforeLovelace!==String(latest.coin)||summary.balanceAfterLovelace!=='0'||summary.refundLovelace!==String(latest.coin-fee)||
    summary.collateralReturnAddress!==destination||!decimal(summary.collateralInputLovelace))fail('recovery-preview');
 if(!body.collateralReturn()||!plain(body.collateralReturn())||tx.auxiliaryData?.())fail('recovery-preview');
 const cost=assertAutopayWalletCosts(body,{collateralInputLovelace:BigInt(summary.collateralInputLovelace),returnAddress:destination});
 if(Object.entries(cost).some(([k,v])=>summary[k]!==v))fail('recovery-preview');
 const [collateral]=body.collateral().values();
 return {txHash:preview.txHash,collateralRef:ref(collateral),collateralLovelace:summary.collateralInputLovelace,recipient:destination,feeLovelace:String(fee),refundLovelace:String(latest.coin-fee),ttl};
}
export function createSmartWalletRecovery(receipt,{fetcher=fetch,now=Date.now,protocolSnapshot}={}){
 const r=validateReceipt(receipt),safeFetch=recoveryReadOnlyFetch(fetcher),reads=createKoiosPreprodReads(safeFetch);
 const tip=async()=>{
  const res=await safeFetch(base+'tip',{signal:AbortSignal.timeout(8000)});
  if(!res.ok)fail('recovery-provider');
  const rows=await res.json(),row=Array.isArray(rows)&&rows.length===1?rows[0]:null;
  if(!row||!hex(64,row.hash)||![row.abs_slot,row.block_no,row.epoch_no,row.block_time].every(n=>Number.isSafeInteger(n)&&n>=0)||row.block_time*1000>now()+15000||row.block_time*1000<now()-75000)fail('recovery-provider');
  return {slot:row.abs_slot,height:row.block_no,epoch:row.epoch_no,blockTime:row.block_time};
 };
 const chain=createPayWalletChain({tip,now,fetcher:safeFetch,reads,protocolSnapshot,recoveryOnly:true,keeperPayment:r.keeperPayment,expectedPolicy:r.policy,expectedAddress:r.scriptAddress});
 async function locate(){
  const found=await chain.locateCurrent(r),{head,latest}=found;
  if(!latest?.confirmed||latest.closed||!latest.utxo||latest.state.walletId!==r.walletId||latest.state.owner!==latest.state.refund.payment)fail('recovery-state');
  return {head,latest};
 }
 async function checkCollateral(body){
  const live=(await reads.utxos([body.recipient])).get(body.recipient)??[];
  const matching=live.filter(x=>x.input.txHash+'#'+x.input.outputIndex===body.collateralRef);
  if(matching.length!==1)fail('recovery-collateral');
  const u=matching[0].output;
  if(u.address!==body.recipient||u.amount.length!==1||u.amount[0].unit!=='lovelace'||u.amount[0].quantity!==body.collateralLovelace||u.dataHash||u.plutusData||u.scriptHash||u.scriptRef)fail('recovery-collateral');
 }
 async function quote(wallet){
  const {head,latest}=await locate();validateWallet(wallet,latest);
  const {preview,summary}=await chain.quote('close',{wallet,head,latest});
  const packet={version:1,walletId:r.walletId,openTxHash:r.openTxHash,policy:r.policy,fromTx:latest.txHash,preview,summary};
  const checked=assertSmartWalletRecoveryBody(packet,latest,r);await checkCollateral(checked);
  if(checked.ttl<=timing.slotAt(now())+15)fail('recovery-expired');
  return packet;
 }
 async function assemble(packet,witness){
  const {head,latest}=await locate();
  const expected=assertSmartWalletRecoveryBody(packet,latest,r);
  if(expected.ttl<=Math.max(head.slot,timing.slotAt(now()))+15)fail('recovery-expired');
  await checkCollateral(expected);
  const signed=await chain.assemble(packet.preview,witness);
  if(signed.txHash!==expected.txHash)fail('recovery-preview');
  // Recheck actual signed bytes as well; the witness may not change body.
  assertSmartWalletRecoveryBody(packet,latest,r,signed.signedCbor);
  if(expected.ttl<=timing.slotAt(now())+10)fail('recovery-expired');
  return {network:'preprod',action:'close',walletId:r.walletId,txHash:signed.txHash,signedCbor:signed.signedCbor,expiresAtSlot:expected.ttl,feeLovelace:expected.feeLovelace,refundLovelace:expected.refundLovelace};
 }
 return {quote,assemble};
}
async function cli(){
 if(process.env.VERCEL_ENV)fail('recovery-local-only');
 let raw='';for await(const c of process.stdin){raw+=c.toString('utf8');if(raw.length>400_000)fail('recovery-input');}
 const input=JSON.parse(raw),op=process.argv[2];
 if(op==='quote'?!exactKeys(input,['receipt','wallet']):op==='assemble'?!exactKeys(input,['receipt','packet','witness']):true)fail('recovery-input');
 const recovery=createSmartWalletRecovery(input.receipt),out=op==='quote'?await recovery.quote(input.wallet):await recovery.assemble(input.packet,input.witness);
 process.stdout.write(JSON.stringify(out)+'\n');
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 try{await cli();}catch(error){const code=error.code??error.message;process.stderr.write(/^(?:recovery-[a-z-]{3,40}|wallet-[a-z-]{3,40}|no-funds|unverified-wallet|witness-(?:format|incomplete|mismatch))$/.test(code)?code+'\n':'recovery-unavailable\n');process.exitCode=1;}
}
