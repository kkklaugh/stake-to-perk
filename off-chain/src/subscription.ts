import {
  applyParamsToScript, builtinByteString, type BuiltTx, certificate, cst,
  type Data, deserializeAddress, deserializeDatum, guard, mConStr0, mConStr1, mint,
  type NetworkInput, output, outputReference, referenceInput, resolveScriptHash,
  spend, TxBuilder, type TxWallet, type UTxO, withdrawal, YaciProvider,
} from "@meshsdk/core";
import {
  assertTestNetwork, bundledBlueprint, findValidator, findSettingsUtxo,
  LANGUAGE_VERSION, paymentKeyHash, type PerkProvider, type SeedUtxo, type SettingsRef,
} from "./contract.js";
import { assess, type PeriodTerms, type SnapshotSource } from "./snapshot.js";

export const PLAN_NAME_HEX = "706c616e";
const REGISTRY_DEPOSIT=10_000_000n;
export type Terms = PeriodTerms & {creator:string; stake:string};
export type Entitlement = {member:string;period:number;height:number;blockHash:string;epoch:number;balance:string;redeemed:boolean};
export type PlanState = {terms:Terms;entitlements:Entitlement[]};
export type PlanManifest = {terms:Terms;seedUtxo:SeedUtxo;settings:SettingsRef;publicationTxHash:string;stakeAddress:string;publicationPool:string};
export type PlanScripts = {policyId:string;unit:string;anchorScript:string;stateScript:string;stateAddress:string};
const hash28=(s:unknown):s is string=>typeof s==="string"&&/^[0-9a-f]{56}$/.test(s);
const positive=(n:number)=>Number.isSafeInteger(n)&&n>0;
const number=(n:unknown)=>{const x=Number(n);if(!Number.isSafeInteger(x)||x<0)throw Error("Invalid ledger number.");return x;};
export function validateTerms(t:Terms) {
  if(!hash28(t.creator)||!hash28(t.stake)||t.creator===t.stake||!/^\d+$/.test(t.minimum)||BigInt(t.minimum)<2_000_000n||BigInt(t.minimum)>1_000_000_000_000n||
    !positive(t.firstHeight)||!positive(t.periodBlocks)||!positive(t.periods)||t.periods>12||!Number.isSafeInteger(t.firstHeight+t.periodBlocks*t.periods))throw Error("Invalid finite plan terms.");
}
export function hybridAddress(memberPaymentHash:string,creatorStakeHash:string):string{
  if(!hash28(memberPaymentHash)||!hash28(creatorStakeHash))throw Error("Two valid public key hashes required.");
  const address=cst.serializeAddress({pubKeyHash:memberPaymentHash,stakeCredentialHash:creatorStakeHash},0);
  const decoded=deserializeAddress(address);
  if(!address.startsWith("addr_test1")||decoded.pubKeyHash!==memberPaymentHash||decoded.stakeCredentialHash!==creatorStakeHash)throw Error("Invalid CIP-19 dual credential address.");
  return address;
}
export function stakeAddress(hash:string):string{
  if(!hash28(hash))throw Error("Invalid stake credential.");
  return cst.keyHashToRewardAddress(hash,0) as string;
}
export function stakeIdentity(address:string){
  if(!address.startsWith("addr_test1"))throw Error("Testnet only.");
  const {pubKeyHash,stakeCredentialHash}=deserializeAddress(address);
  if(!hash28(pubKeyHash)||!hash28(stakeCredentialHash)||pubKeyHash===stakeCredentialHash)throw Error("A dedicated key/key testnet creator account is required.");
  return {creator:pubKeyHash,stake:stakeCredentialHash,rewardAddress:stakeAddress(stakeCredentialHash)};
}
export function getPlanScripts(plan:Pick<PlanManifest,"terms"|"seedUtxo"|"settings">,network:NetworkInput):PlanScripts{
  assertTestNetwork(network);validateTerms(plan.terms);
  if(!bundledBlueprint)throw Error("No blueprint. Run just build.");
  const anchorScript=applyParamsToScript(findValidator(bundledBlueprint,"plan_anchor.mint"),[
    outputReference(plan.seedUtxo.txHash,plan.seedUtxo.outputIndex),builtinByteString(plan.terms.creator),
  ],"JSON");
  const policyId=resolveScriptHash(anchorScript,LANGUAGE_VERSION);
  const stateScript=applyParamsToScript(findValidator(bundledBlueprint,"membership.spend"),[policyId,plan.settings.policyId,plan.settings.tokenName]);
  const stateAddress=new TxBuilder({network}).scriptAddress({code:stateScript,version:LANGUAGE_VERSION});
  return {policyId,unit:policyId+PLAN_NAME_HEX,anchorScript,stateScript,stateAddress};
}
function termsData(t:Terms):Data { return mConStr0([t.creator,t.stake,BigInt(t.minimum),t.firstHeight,t.periodBlocks,t.periods]); }
function entryData(e:Entitlement):Data { return mConStr0([e.member,e.period,e.height,e.blockHash,e.epoch,BigInt(e.balance),e.redeemed?mConStr1([]):mConStr0([])]); }
export function stateData(s:PlanState):Data { return mConStr0([termsData(s.terms),s.entitlements.map(entryData)]); }
type Plutus = {constructor?:number|bigint;fields?:Plutus[];list?:Plutus[];bytes?:string;int?:number|string|bigint};
function ctor(d:Plutus|undefined){const n=d?.constructor;return typeof n==="number"||typeof n==="bigint"?Number(n):-1;}
function fields(d:Plutus|undefined,len:number){if(ctor(d)!==0||!d?.fields||d.fields.length!==len)throw Error("Malformed subscription datum.");return d.fields;}
export function decodePlan(cbor:string):PlanState{
  const [rawTerms,entries]=fields(deserializeDatum<Plutus>(cbor),2);
  const [creator,stake,minimum,firstHeight,periodBlocks,periods]=fields(rawTerms,6);
  const terms:Terms={creator:creator.bytes??"",stake:stake.bytes??"",minimum:String(minimum.int),firstHeight:number(firstHeight.int),periodBlocks:number(periodBlocks.int),periods:number(periods.int)};
  validateTerms(terms);
  if(!Array.isArray(entries.list))throw Error("Malformed entitlement list.");
  const entitlements=entries.list.map(raw=>{
    const [member,period,height,blockHash,epoch,balance,redeemed]=fields(raw,7);
    const e:Entitlement={member:member.bytes??"",period:number(period.int),height:number(height.int),blockHash:blockHash.bytes??"",epoch:number(epoch.int),balance:String(balance.int),redeemed:ctor(redeemed)===1};
    if(!hash28(e.member)||!/^\d+$/.test(e.balance)||!/^[a-f0-9]{64}$/.test(e.blockHash)||![0,1].includes(ctor(redeemed)))throw Error("Malformed entitlement.");
    return e;
  });
  return {terms,entitlements};
}
const equalTerms=(a:Terms,b:Terms)=>a.creator===b.creator&&a.stake===b.stake&&a.minimum===b.minimum&&a.firstHeight===b.firstHeight&&a.periodBlocks===b.periodBlocks&&a.periods===b.periods;
function utxoValue(u:UTxO):Record<string,bigint>{return Object.fromEntries(u.output.amount.map(a=>[a.unit,BigInt(a.quantity)]));}
export async function planState(provider:PerkProvider,network:NetworkInput,plan:PlanManifest){
  const scripts=getPlanScripts(plan,network);
  const found=(await provider.fetchAddressUTxOs(scripts.stateAddress,scripts.unit)).filter(u=>u.output.amount.some(a=>a.unit===scripts.unit&&a.quantity==="1")&&u.output.plutusData);
  if(found.length!==1)throw Error("Unique live plan registry not found.");
  const utxo=found[0],state=decodePlan(utxo.output.plutusData!);
  if(!equalTerms(state.terms,plan.terms))throw Error("Published terms do not match registry.");
  return {scripts,utxo,state};
}
export async function stakeStatus(provider:PerkProvider,hash:string){
  try {
    // Yaci's Mesh adapter uses active_epoch !== null; an omitted field is
    // undefined and would incorrectly mark a fresh account as registered.
    if(provider instanceof YaciProvider){
      const raw=await provider.get("accounts/"+stakeAddress(hash));
      const pool=typeof raw?.pool_id==="string"&&raw.pool_id.length?raw.pool_id:null;
      const registered=raw?.active===true||Number.isInteger(raw?.active_epoch)||pool!==null;
      return {known:true as const,registered,pool,availableRewards:raw?.withdrawable_amount==null?null:String(raw.withdrawable_amount),drep:raw?.drep_id??null};
    }
    const result=await provider.fetchAccountInfo(stakeAddress(hash));
    return {known:true as const,registered:result.active===true,pool:result.poolId??null,availableRewards:result.rewards==null?null:String(result.rewards),drep:result.drep??null};
  }catch{return {known:false as const,registered:false,pool:null,availableRewards:null,drep:null};}
}

export class Subscription {
  private readonly builder:TxBuilder;
  constructor(private readonly input:{provider:PerkProvider;network:NetworkInput;wallet:TxWallet}){
    assertTestNetwork(input.network);this.builder=new TxBuilder({network:input.network,provider:input.provider});
  }
  private async payer(){return this.builder.readPayer(this.input.wallet);}
  async registerAndDelegate(pool:string):Promise<BuiltTx>{
    const identity=stakeIdentity((await this.payer()).changeAddress);
    if(!pool.startsWith("pool1"))throw Error("A verified testnet pool id is required.");
    const current=await stakeStatus(this.input.provider,identity.stake);
    if(current.registered)throw Error("This stake credential is already registered; use a dedicated plan account or re-delegate.");
    return this.builder.build([certificate.stakeVoteRegistrationAndDelegation({
      stake:identity.rewardAddress,pool,drep:"alwaysAbstain",
    })],{payer:this.input.wallet});
  }
  async delegate(pool:string):Promise<BuiltTx>{
    const identity=stakeIdentity((await this.payer()).changeAddress);
    const current=await stakeStatus(this.input.provider,identity.stake);
    if(!current.registered||!pool.startsWith("pool1"))throw Error("Registered plan stake key and verified pool required.");
    return this.builder.build([certificate.stakeAndVoteDelegation({stake:identity.rewardAddress,pool,drep:"alwaysAbstain"})],{payer:this.input.wallet});
  }
  async publish(terms:PeriodTerms, settings:SettingsRef):Promise<{built:BuiltTx;plan:PlanManifest}>{
    const payer=await this.payer(), id=stakeIdentity(payer.changeAddress);
    const account=await stakeStatus(this.input.provider,id.stake);
    if(!account.known||!account.registered||!account.pool)throw Error("Creator's plan stake credential must be registered and delegated on the selected testnet.");
    if(!await findSettingsUtxo(this.input.provider,settings))throw Error("Confirmed ContractsLibrary Settings required.");
    const t:Terms={...terms,creator:id.creator,stake:id.stake};validateTerms(t);
    const seed=payer.utxos.find(u=>u.address===payer.changeAddress && (u.value.lovelace??0n)>=REGISTRY_DEPOSIT);
    if(!seed)throw Error("Creator needs a funded test UTxO.");
    const params={terms:t,seedUtxo:{txHash:seed.txHash,outputIndex:seed.outputIndex},settings};
    const s=getPlanScripts(params,this.input.network);
    const built=await this.builder.build([
      spend.pubKey({utxo:seed,label:"plan seed"}),
      guard.pubKey({keyHash:id.creator}),
      mint.plutus({script:{code:s.anchorScript,version:LANGUAGE_VERSION},redeemer:{data:mConStr0([])},assets:{[PLAN_NAME_HEX]:1n}}),
      output({address:s.stateAddress,value:{lovelace:REGISTRY_DEPOSIT,[s.unit]:1n},datum:{type:"inline",data:stateData({terms:t,entitlements:[]})},label:"plan registry"}),
    ],{payer:this.input.wallet});
    return {built,plan:{...params,publicationTxHash:built.txHash,stakeAddress:id.rewardAddress,publicationPool:account.pool}};
  }
  async join(plan:PlanManifest,amount:bigint):Promise<{built:BuiltTx;address:string}>{
    if(amount<2_000_000n||amount>1_000_000_000_000n)throw Error("Use at least 2 tADA and a test-only amount.");
    await planState(this.input.provider,this.input.network,plan);
    const creatorStake=await stakeStatus(this.input.provider,plan.terms.stake);
    if(!creatorStake.known||!creatorStake.registered||!creatorStake.pool)throw Error("Plan's stake credential is not confirmed registered and delegated.");
    const p=await this.payer(), member=paymentKeyHash(p.changeAddress);
    const address=hybridAddress(member,plan.terms.stake);
    if(member===plan.terms.creator||address===p.changeAddress)throw Error("Use a separate member payment/stake account.");
    // If a wallet discovers hybrid UTxOs, never select those as join fees.
    const built=await this.builder.build(output({address,value:{lovelace:amount},label:"member principal / creator stake"}),{payer:{changeAddress:p.changeAddress,utxos:p.utxos.filter(u=>u.address!==address)}});
    return {built,address};
  }
  // Deliberately independent of plan state, Settings, issuer, snapshot and
  // entitlement. Caller may supply known UTxOs or discover public hybrid UTxOs.
  // No regular wallet inputs: the change output is all principal minus fee.
  async exitAll(plan:Pick<PlanManifest,"terms">,known?:UTxO[]):Promise<{built:BuiltTx;address:string;principal:string}>{
    const memberAddress=await this.input.wallet.getChangeAddress();
    // The Wallet is normalized by readPayer even if it sees no regular UTxOs.
    const payer=await this.builder.readPayer({changeAddress:memberAddress,utxos:[]});
    const member=paymentKeyHash(payer.changeAddress);
    const address=hybridAddress(member,plan.terms.stake);
    const utxos=known??await this.input.provider.fetchAddressUTxOs(address);
    if(!utxos.length)throw Error("No live principal at the hybrid address.");
    if(utxos.some(u=>u.output.address!==address))throw Error("Only this member's exact hybrid UTxOs can be spent.");
    const principal=utxos.reduce((n,u)=>n+BigInt(u.output.amount.find(a=>a.unit==="lovelace")?.quantity??"0"),0n);
    const built=await this.builder.build(utxos.map(u=>spend.pubKey({utxo:u,label:"member principal"})),{
      payer:{changeAddress:payer.changeAddress,utxos:[]}
    });
    if(built.fee>=principal)throw Error("Principal cannot cover fee.");
    return {built,address,principal:principal.toString()};
  }
  private async transition(plan:PlanManifest,signer:string,data:Data,next:PlanState,live:Awaited<ReturnType<typeof planState>>){
    const settings=await findSettingsUtxo(this.input.provider,plan.settings);
    if(!settings)throw Error("Campaign Settings missing.");
    const p=await this.payer();
    const payer=signer===plan.terms.creator?this.input.wallet:{changeAddress:p.changeAddress,utxos:p.utxos.filter(u=>u.address!==hybridAddress(signer,plan.terms.stake))};
    return this.builder.build([
      spend.plutus({utxo:live.utxo,script:{code:live.scripts.stateScript,version:LANGUAGE_VERSION},redeemer:{data},label:"plan registry"}),
      guard.pubKey({keyHash:signer}),
      referenceInput({utxo:settings,label:"ContractsLibrary Settings"}),
      output({address:live.scripts.stateAddress,value:utxoValue(live.utxo),datum:{type:"inline",data:stateData(next)},label:"continued registry"}),
    ],{payer});
  }
  async grant(plan:PlanManifest,member:string,period:number,source:SnapshotSource):Promise<{built:BuiltTx;entry:Entitlement}>{
    if(!hash28(member))throw Error("Invalid member payment key.");
    const signer=paymentKeyHash((await this.payer()).changeAddress);
    if(signer!==plan.terms.creator)throw Error("Only the plan creator may attest snapshots.");
    if(this.input.network==="preprod"&&source.kind!=="preprod-koios-history")throw Error("Fixtures cannot grant Preprod entitlements.");
    const live=await planState(this.input.provider,this.input.network,plan);
    if(live.state.entitlements.some(e=>e.member===member&&e.period===period))throw Error("This member-period is already granted.");
    const result=await assess(plan.terms,period,hybridAddress(member,plan.terms.stake),source);
    if(result.status!=="eligible")throw Error("Eligibility "+result.status+(result.status==="pending"?": "+result.reason:""));
    const snapshot=result.snapshot;
    const entry:Entitlement={member,period,height:snapshot.point.height,blockHash:snapshot.point.hash,epoch:snapshot.point.epoch,balance:snapshot.balance,redeemed:false};
    const next:PlanState={terms:live.state.terms,entitlements:[entry,...live.state.entitlements]};
    const built=await this.transition(plan,signer,mConStr0([entryData(entry)]),next,live);
    return {built,entry};
  }
  async redeem(plan:PlanManifest,period:number):Promise<BuiltTx>{
    const member=paymentKeyHash((await this.payer()).changeAddress);
    const live=await planState(this.input.provider,this.input.network,plan);
    const entry=live.state.entitlements.find(e=>e.member===member&&e.period===period);
    if(!entry)throw Error("No granted entitlement for this member-period.");
    if(entry.redeemed)throw Error("This entitlement is already redeemed.");
    const next:PlanState={terms:live.state.terms,entitlements:live.state.entitlements.map(e=>e.member===member&&e.period===period?{...e,redeemed:true}:e)};
    return this.transition(plan,member,mConStr1([member,period]),next,live);
  }
  async rewards(plan:PlanManifest):Promise<BuiltTx>{
    const id=stakeIdentity((await this.payer()).changeAddress);
    if(id.stake!==plan.terms.stake)throw Error("Only the plan stake key can withdraw plan rewards.");
    const current=await stakeStatus(this.input.provider,id.stake);
    if(!current.known||!current.availableRewards||BigInt(current.availableRewards)<=0n)throw Error("No confirmed available staking rewards. Do not fabricate rewards.");
    return this.builder.build(withdrawal.pubKey({rewardAddress:plan.stakeAddress,amount:"all"}),{payer:this.input.wallet});
  }
}
