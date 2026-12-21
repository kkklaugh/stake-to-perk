import {Serialization} from "@cardano-sdk/core";
import {HexBlob} from "@cardano-sdk/util";
import {blake2b} from "@noble/hashes/blake2b";
import {
  TxBuilder, castProtocol, cst, deserializeAddress, output, spend, validity,
  type BuiltTxJSON, type Protocol, type UTxO,
} from "@meshsdk/core";

export type ChainTip = {height:number; slot:number; epoch:number};
export interface PreprodReads {
  tip():Promise<ChainTip>;
  protocol(epoch:number):Promise<Protocol>;
  utxos(addresses:readonly string[]):Promise<Map<string,UTxO[]>>;
}
export type PlanWindow = {
  network:"preprod"; creatorPaymentHash:string; stakeHash:string;
  minimumLovelace:string; lastOpeningHeight:number;
};
/** supplied ONLY by a trusted server-side resolver after checking registry + delegation */
export type JoinPlan = PlanWindow & { joinVerified: true };
export type Cip30Snapshot = {networkId:0; changeAddress:string; utxos?:string[]};
export type Preview = {
 network:"preprod"; action:"join"|"exit"; unsignedCbor:string; txHash:string;
 feeLovelace:string; principalLovelace:string; hybridAddress:string;
 paymentHash:string; expiresAtSlot:number; previewRecord:BuiltTxJSON;
};

export class WorkerBuildError extends Error {
 constructor(readonly code:string,message:string){super(message);this.name="WorkerBuildError";}
}
function fail(code:string,message:string):never{throw new WorkerBuildError(code,message);}
const MAX_WALLET_UTXOS=32, MAX_WALLET_BYTES=64_000, MAX_QUERY_ADDRESSES=8, MAX_LIVE_UTXOS=64;
const MAX_PRINCIPAL=1_000_000_000_000n;
const hash28=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{56}$/.test(x);
const hash32=(x:unknown):x is string=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x);
const hex=(x:unknown,max:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=max&&!(x.length%2)&&/^[0-9a-f]+$/i.test(x);
const integer=(v:unknown,min:number,max:number):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const decimal=(v:unknown):v is string=>typeof v==="string"&&/^(0|[1-9][0-9]{0,19})$/.test(v);
const ref=(hash:string,index:number)=>hash+"#"+index;

export function parsePreprodKey(address:string){
 if(typeof address!=="string"||address.length>150||!address.startsWith("addr_test1")||address!==address.toLowerCase())
  fail("wallet-network","Expected a Cardano testnet key address.");
 let info:ReturnType<typeof deserializeAddress>;
 try{info=deserializeAddress(address);}catch{fail("wallet-address","Invalid Cardano testnet address.");}
 if(!hash28(info.pubKeyHash)||info.scriptHash)
  fail("wallet-address","A payment key address is required.");
 return {address,paymentHash:info.pubKeyHash,stakeHash:info.stakeCredentialHash};
}

function validatePlan(p:PlanWindow){
 if(p?.network!=="preprod"||!hash28(p.creatorPaymentHash)||!hash28(p.stakeHash)||
    !decimal(p.minimumLovelace)||BigInt(p.minimumLovelace)<2_000_000n||BigInt(p.minimumLovelace)>MAX_PRINCIPAL||
    !integer(p.lastOpeningHeight,1,Number.MAX_SAFE_INTEGER))
  fail("plan-configuration","Invalid pinned Preprod plan.");
 return p;
}
function hybridFor(member:string,p:PlanWindow){
 if(member===p.creatorPaymentHash)fail("same-role","Use a separate member payment credential.");
 return cst.serializeAddress({pubKeyHash:member,stakeCredentialHash:p.stakeHash},0);
}

export function parseTip(rows:unknown):ChainTip {
 const r=Array.isArray(rows)&&rows.length===1?rows[0]:null;
 if(!r||!integer(r.block_no,1,Number.MAX_SAFE_INTEGER)||
    !integer(r.abs_slot,1,100_000_000_000-180)||!integer(r.epoch_no,0,Number.MAX_SAFE_INTEGER))
  fail("chain-data","Unverifiable Preprod tip.");
 return {height:r.block_no,slot:r.abs_slot,epoch:r.epoch_no};
}
export function parseProtocol(rows:unknown,epoch:number):Protocol{
 const r=Array.isArray(rows)&&rows.length===1?rows[0]:null;
 const critical=["min_fee_a","min_fee_b","coins_per_utxo_size","max_tx_size","max_val_size"];
 if(!r||r.epoch_no!==epoch||critical.some(k=>!integer(Number(r[k]),1,Number.MAX_SAFE_INTEGER)))
  fail("chain-data","Unverifiable protocol parameters for the observed Preprod epoch.");
 return castProtocol({
  epoch,
  minFeeA:r.min_fee_a,minFeeB:r.min_fee_b,maxBlockSize:r.max_block_size,maxTxSize:r.max_tx_size,
  maxBlockHeaderSize:r.max_bh_size,keyDeposit:r.key_deposit,poolDeposit:r.pool_deposit,
  decentralisation:r.decentralisation,minPoolCost:r.min_pool_cost,priceMem:r.price_mem,priceStep:r.price_step,
  maxTxExMem:r.max_tx_ex_mem,maxTxExSteps:r.max_tx_ex_steps,maxBlockExMem:r.max_block_ex_mem,maxBlockExSteps:r.max_block_ex_steps,
  maxValSize:r.max_val_size,collateralPercent:r.collateral_percent,maxCollateralInputs:r.max_collateral_inputs,
  coinsPerUtxoSize:r.coins_per_utxo_size,minFeeRefScriptCostPerByte:r.min_fee_ref_script_cost_per_byte,
 });
}
export function parseAddressInfo(rows:unknown,addresses:readonly string[]):Map<string,UTxO[]>{
 if(!Array.isArray(rows)||rows.length!==addresses.length||new Set(addresses).size!==addresses.length)
   fail("chain-data","Incomplete address response from Preprod.");
 const live=new Map<string,UTxO[]>(),refs=new Set<string>();
 for(const row of rows){
  if(!row||typeof row.address!=="string"||!addresses.includes(row.address)||live.has(row.address)||
     row.script_address!==false||!decimal(row.balance)||!Array.isArray(row.utxo_set)||row.utxo_set.length>MAX_LIVE_UTXOS)
   fail("chain-data","Invalid or oversized Preprod address response.");
  let total=0n;
  const utxos:UTxO[]=[];
  for(const x of row.utxo_set){
   if(!x||!hash32(x.tx_hash)||!integer(x.tx_index,0,65_535)||!decimal(x.value)||
      !Array.isArray(x.asset_list)||x.asset_list.length>64)
    fail("chain-data","Unverifiable Preprod UTxO.");
   const id=ref(x.tx_hash,x.tx_index);
   if(refs.has(id))fail("chain-data","Duplicate Preprod UTxO.");
   refs.add(id);
   total+=BigInt(x.value);
   const amount=[{unit:"lovelace",quantity:x.value}],units=new Set<string>();
   for(const a of x.asset_list){
    if(!a||!hash28(a.policy_id)||typeof a.asset_name!=="string"||!/^(?:[a-f0-9]{2}){0,32}$/.test(a.asset_name)||
      !decimal(a.quantity)||a.quantity==="0")
      fail("chain-data","Invalid Preprod native asset.");
    const unit=a.policy_id+a.asset_name;
    if(units.has(unit))fail("chain-data","Duplicate Preprod asset unit.");
    units.add(unit);amount.push({unit,quantity:a.quantity});
   }
   utxos.push({
    input:{txHash:x.tx_hash,outputIndex:x.tx_index},
    output:{address:row.address,amount,...(x.datum_hash?{dataHash:x.datum_hash}:{}),
     ...(x.inline_datum?{plutusData:"nonstandard"}:{}),...(x.reference_script?{scriptHash:"nonstandard"}:{})},
   });
  }
  if(total!==BigInt(row.balance))fail("chain-data","Preprod output set does not match the indexed balance.");
  live.set(row.address,utxos);
 }
 return live;
}

/** Public, fixed Preprod endpoint; no submission path. Returns errors rather than a misleading []. */
export function createKoiosPreprodReads(fetcher:typeof fetch=fetch):PreprodReads{
 async function request(path:string,body?:unknown){
  let r:Response;
  try{
   r=await fetcher("https://preprod.koios.rest/api/v1/"+path,body===undefined?
    {signal:AbortSignal.timeout(8000),headers:{accept:"application/json"}}:
    {method:"POST",headers:{accept:"application/json","content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  }catch{fail("chain-unavailable","Preprod provider is unavailable.");}
  if(!r.ok)fail("chain-unavailable","Preprod provider did not confirm the query.");
  try{return await r.json();}catch{fail("chain-data","Preprod provider returned invalid JSON.");}
 }
 return {
  async tip(){return parseTip(await request("tip"));},
  async protocol(epoch){if(!integer(epoch,0,Number.MAX_SAFE_INTEGER))fail("chain-data","Invalid epoch.");
   return parseProtocol(await request("epoch_params?_epoch_no="+epoch),epoch);},
  async utxos(addresses){
   if(addresses.length===0)return new Map();
   if(addresses.length>MAX_QUERY_ADDRESSES)fail("wallet-size","Too many payer addresses.");
   for(const address of addresses)parsePreprodKey(address);
   return parseAddressInfo(await request("address_info",{_addresses:addresses}),addresses);
  },
 };
}

async function decodeWallet(raw:unknown,join:boolean){
 const w=raw as Partial<Cip30Snapshot>;
 if(!w||w.networkId!==0||!hex(w.changeAddress,128)||(parseInt(w.changeAddress.slice(0,2),16)&15)!==0)
  fail("wallet-network","Only Cardano Preprod wallet data is supported.");
 const items=join?w.utxos:[];
 if(!Array.isArray(items)||items.length>MAX_WALLET_UTXOS||
    items.some(x=>!hex(x,16_000))||items.reduce((count,x)=>count+x.length/2,0)>MAX_WALLET_BYTES)
  fail("wallet-size","Invalid or oversized CIP-30 UTxO snapshot.");
 const builder=new TxBuilder({network:"preprod",evaluator:null});
 let snapshot:Awaited<ReturnType<TxBuilder["readPayer"]>>;
 try{snapshot=await builder.readPayer({changeAddress:w.changeAddress,utxos:items});}
 catch{fail("wallet-address","Could not decode the testnet wallet snapshot.");}
 if(snapshot.utxos.length!==items.length)fail("wallet-size","Duplicate or incomplete wallet UTxO snapshot.");
 return {...parsePreprodKey(snapshot.changeAddress),utxos:snapshot.utxos};
}

function assertCoinOnly(u:UTxO){
 if(u.output.dataHash||u.output.plutusData||u.output.scriptHash||u.output.scriptRef)fail("unsupported-utxo","Data-bearing or script reference outputs are not supported for this action.");
}
function chainCoin(u:UTxO){return BigInt(u.output.amount.find(x=>x.unit==="lovelace")!.quantity);}

async function verifiedJoinInputs(chain:PreprodReads,payer:Awaited<ReturnType<typeof decodeWallet>>,hybrid:string){
 if(!payer.utxos.length)fail("no-funds","The wallet has no test ADA.");
 const inputs=payer.utxos.filter((u)=>{
  if(u.address===hybrid)return false;
  const x=parsePreprodKey(u.address);
  return x.paymentHash===payer.paymentHash||Boolean(payer.stakeHash&&x.stakeHash===payer.stakeHash);
 });
 const addresses=[...new Set(inputs.map(u=>u.address))];
 if(!addresses.length)fail("no-funds","No eligible wallet inputs for this account.");
 const live=await chain.utxos(addresses),verified:UTxO[]=[];
 const refs=new Set<string>();
 for(const u of inputs){
  const id=ref(u.txHash,u.outputIndex);
  if(refs.has(id))fail("unverified-wallet","Duplicate wallet UTxO reference.");
  refs.add(id);
  const found=live.get(u.address)?.find(x=>ref(x.input.txHash,x.input.outputIndex)===id);
  if(!found)fail("unverified-wallet","Wallet UTxO not confirmed on Preprod. Preview funds or stale inputs cannot be used.");
  const values=found.output.amount;
  const declared=u.value as Record<string,bigint>;
  if(Object.keys(declared).length!==values.length||values.some(x=>declared[x.unit]!==BigInt(x.quantity)))
   fail("unverified-wallet","Wallet UTxO values do not match the Preprod chain.");
  if(values.length===1&&!found.output.dataHash&&!found.output.plutusData&&!found.output.scriptHash&&!found.output.scriptRef)verified.push(found);
 }
 if(!verified.length)fail("no-funds","A plain test ADA input is required for joining.");
 return verified;
}

/** Build only; never asks for a private key, signs, or sends a transaction. */
export async function buildUnsignedJoin(chain:PreprodReads,plan:JoinPlan,wallet:unknown,principal:string):Promise<Preview>{
 const p=validatePlan(plan);
 if(plan.joinVerified!==true)fail("plan-unverified","Use only a verified Preprod plan.");
 if(!decimal(principal)||BigInt(principal)<BigInt(p.minimumLovelace)||BigInt(principal)>MAX_PRINCIPAL)
  fail("stake-size","Enter at least the plan minimum, up to the test budget.");
 const payer=await decodeWallet(wallet,true),hybrid=hybridFor(payer.paymentHash,p);
 if(hybrid===payer.address)fail("same-role","Use an ordinary change address, not the membership address.");
 const tip=await chain.tip();
 if(tip.height>=p.lastOpeningHeight)fail("plan-ended","No future opening in this plan.");
 const [params,inputs]=await Promise.all([chain.protocol(tip.epoch),verifiedJoinInputs(chain,payer,hybrid)]);
 const expires=tip.slot+120;
 const builder=new TxBuilder({network:"preprod",params,evaluator:null});
 const built=await builder.build([validity({invalidHereafter:expires}),output({address:hybrid,value:{lovelace:BigInt(principal)}})],
   {payer:{changeAddress:payer.address,utxos:inputs}});
 return record("join",built,principal,payer.paymentHash,hybrid,expires);
}

/** An expired/paused plan does not block member exit. Only matching hybrid inputs may be spent. */
export async function buildUnsignedExit(chain:PreprodReads,plan:PlanWindow,wallet:unknown):Promise<Preview>{
 const p=validatePlan(plan),payer=await decodeWallet(wallet,false),hybrid=hybridFor(payer.paymentHash,p);
 if(hybrid===payer.address)fail("same-role","Use an ordinary change address, not the membership address.");
 const tip=await chain.tip();
 const [params,live]=await Promise.all([chain.protocol(tip.epoch),chain.utxos([hybrid])]);
 const inputs=live.get(hybrid);
 if(!inputs||!inputs.length)fail("no-stake","No confirmed Preprod UTxOs at this wallet's membership address.");
 if(inputs.length>MAX_WALLET_UTXOS||inputs.some(x=>x.output.address!==hybrid))fail("unsupported-utxo","This membership output set requires manual recovery.");
 for(const input of inputs)assertCoinOnly(input); // native assets are still preserved by the ordinary change output
 const principal=inputs.reduce((n,x)=>n+chainCoin(x),0n);
 const expires=tip.slot+120;
 const builder=new TxBuilder({network:"preprod",params,evaluator:null});
 const built=await builder.build([validity({invalidHereafter:expires}),...inputs.map(utxo=>spend.pubKey({utxo}))],
   {payer:{changeAddress:payer.address,utxos:[]}});
 if(built.fee>=principal||!built.outputs.length||built.outputs.some(o=>o.address!==payer.address))
  fail("exit-change","Unable to construct a safe withdrawal.");
 return record("exit",built,principal.toString(),payer.paymentHash,hybrid,expires);
}

function record(action:Preview["action"],built:Awaited<ReturnType<TxBuilder["build"]>>,principal:string,
  paymentHash:string,hybridAddress:string,expiresAtSlot:number):Preview{
 return {network:"preprod",action,unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:built.fee.toString(),
  principalLovelace:principal,hybridAddress,paymentHash,expiresAtSlot,previewRecord:built.toJSON()};
}

/**
 * Accept ONLY a server-stored/authenticated preview record after checking session/plan and a fresh
 * Preprod tip against expiresAtSlot. It validates wallet witnesses; it cannot sign or submit.
 */
export async function assembleWalletWitness(prepared:Pick<Preview,"network"|"txHash"|"expiresAtSlot"|"previewRecord">,witness:unknown){
 if(prepared?.network!=="preprod"||!hash32(prepared.txHash)||!hex(witness,16_000))
  fail("witness-format","Invalid wallet witness or preview.");
 const builder=new TxBuilder({network:"preprod",evaluator:null});
 const built=await builder.restore(prepared.previewRecord);
 if(built.txHash!==prepared.txHash)fail("bad-witness","Preview hash mismatch.");
 const original=cst.readTransactionItems(built.tx);
 const body=original.top.items[0];
 const bodyHash=blake2b(body,{dkLen:32});
 const bytes=(value:string)=>Uint8Array.from(value.match(/../g)??[],x=>parseInt(x,16));
 const toHex=(value:Uint8Array)=>Buffer.from(value).toString("hex");
 if(toHex(bodyHash)!==prepared.txHash||built.validity?.invalidHereafter!==prepared.expiresAtSlot||
  built.signers.byronAddresses.length||built.signers.nativeScripts.length||!built.signers.keyHashes.length)
  fail("assembly-preview","Unverifiable unsigned transaction.");
 const required=new Set(built.signers.keyHashes);
 let keys:readonly Serialization.VkeyWitness[];
 try{
  const source=new Serialization.CborReader(HexBlob(witness));
  let witnessSet=witness;
  if(source.peekState()===Serialization.CborReaderState.StartArray){
   const supplied=cst.readTransactionItems(witness);
   if(toHex(supplied.top.items[0])!==toHex(body))fail("witness-mismatch","Wallet transaction body changed.");
   witnessSet=toHex(supplied.top.items[1]);
  }
  const reader=new Serialization.CborReader(HexBlob(witnessSet));
  reader.readStartMap();
  const seen=new Set<bigint>();
  let keySet:ReturnType<typeof cst.CborSet.fromCbor<ReturnType<Serialization.VkeyWitness["toCore"]>,Serialization.VkeyWitness>>|undefined;
  while(reader.peekState()!==Serialization.CborReaderState.EndMap){
   const key=reader.readUInt(), value=reader.readEncodedValue();
   if(seen.has(key)||key>7n)throw Error();
   seen.add(key);
   if(key===0n)keySet=cst.CborSet.fromCbor(HexBlob(toHex(value)),Serialization.VkeyWitness.fromCbor);
  }
  reader.readEndMap();
  if(reader.getBytesRemaining())throw Error();
  keys=keySet?.values()??[];
 }catch(error){
  if(error instanceof WorkerBuildError)throw error;
  fail("witness-format","Wallet witness could not be decoded.");
 }
 const verified=new Map<string,Uint8Array>();
 const seenKeys=new Set<string>();
 for(const entry of keys){
  const [key,sig]=entry.toCore();
  const publicKey=bytes(key),signature=bytes(sig),keyHash=toHex(blake2b(publicKey,{dkLen:28}));
  if(publicKey.length!==32||signature.length!==64||seenKeys.has(keyHash))
   fail("witness-format","Malformed or duplicated payment witness.");
  seenKeys.add(keyHash);
  let valid:boolean;
  try{
   const imported=await crypto.subtle.importKey("raw",publicKey,"Ed25519",false,["verify"]);
   valid=await crypto.subtle.verify("Ed25519",imported,signature,Uint8Array.from(bodyHash));
  }catch{fail("assembly-crypto","Native Ed25519 verification unavailable.");}
  if(!valid)fail("witness-mismatch","Wallet signature does not match the transaction body.");
  if(required.has(keyHash))verified.set(keyHash,bytes(entry.toCbor()));
 }
 if(verified.size!==required.size)fail("witness-incomplete","The wallet did not sign every required input.");
 const signedCbor=cst.withKeyWitnesses(original,{vkeys:[...verified.values()]},{vkey:true});
 if(toHex(cst.readTransactionItems(signedCbor).top.items[0])!==toHex(body))
  fail("assembly-preview","Transaction body changed.");
 return {network:"preprod" as const,txHash:built.txHash,signedCbor};
}

// Shared transaction helpers are also used by the versioned evergreen builder.
export {assertCoinOnly,chainCoin,decimal,decodeWallet,fail,hash28,hash32,integer,record,verifiedJoinInputs};
