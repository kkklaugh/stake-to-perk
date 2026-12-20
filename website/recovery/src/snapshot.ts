// Subscription opening-point accounting. This is membership policy, not a
// Cardano staking snapshot oracle. Creator attests a complete, trusted history.
export type PeriodTerms = { minimum: string; firstHeight: number; periodBlocks: number; periods: number };
export type OpeningPoint = { height: number; hash: string; epoch: number; slot: number };
export type EntryOutput = { txHash: string; outputIndex: number; lovelace: string; address: string };
export type HistoryEvent = { txHash: string; height: number; index: number; inputs: EntryOutput[]; outputs: EntryOutput[] };
export type Snapshot = { point: OpeningPoint; balance: string; source: "preprod-koios-history" | "fixture" };
export type SnapshotResult = { status: "confirmed"; snapshot: Snapshot } | { status: "pending"; reason: string };
export interface SnapshotSource {
  readonly kind: Snapshot["source"];
  opening(address: string, height: number): Promise<SnapshotResult>;
}
export type Assessment =
  | { status: "eligible" | "below-minimum"; snapshot: Snapshot }
  | { status: "pending"; reason: string }
  | { status: "expired"; reason: string };

export function openingHeight(terms: PeriodTerms, period: number): number {
  if (!Number.isSafeInteger(period) || period < 0 || period >= terms.periods) throw new Error("Period outside plan term.");
  const height = terms.firstHeight + period * terms.periodBlocks;
  if (!Number.isSafeInteger(height) || height <= 0) throw new Error("Invalid opening height.");
  return height;
}
export async function assess(terms: PeriodTerms, period: number, address: string, source: SnapshotSource): Promise<Assessment> {
  let height: number;
  try { height = openingHeight(terms, period); } catch { return { status: "expired", reason: "No such subscription period." }; }
  const result = await source.opening(address, height);
  if (result.status !== "confirmed") return result;
  if (result.snapshot.point.height !== height || result.snapshot.source !== source.kind) return { status: "pending", reason: "Snapshot point or source not verified." };
  return { status: BigInt(result.snapshot.balance) >= BigInt(terms.minimum) ? "eligible" : "below-minimum", snapshot: result.snapshot };
}

const hash64 = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
const integer = (n: unknown): n is number => typeof n === "number" && Number.isSafeInteger(n) && n>=0;
function ref(u: EntryOutput) { return u.txHash + "#" + u.outputIndex; }
function amount(s: string) { if (!/^\d+$/.test(s)) throw Error("Invalid lovelace in history."); return BigInt(s); }

// Full UTxO replay, not a current-balance approximation, through a precise
// confirmed block height. An unknown spent reference or inconsistent history
// is a failure (pending), never proof of an empty or funded past address.
export function replay(address: string, events: HistoryEvent[], opening: number) {
  const live = new Map<string, EntryOutput>();
  let openingBalance = 0n, latestBalance = 0n;
  let measured = false;
  const sorted = [...events].sort((a,b) => a.height-b.height || a.index-b.index);
  const seen = new Set<string>();
  for (const event of sorted) {
    if (seen.has(event.txHash) || !hash64(event.txHash) || !integer(event.height) || !integer(event.index)) throw Error("Incomplete transaction ordering.");
    seen.add(event.txHash);
    if (!measured && event.height > opening) { openingBalance = latestBalance; measured = true; }
    let matched = false;
    for (const input of event.inputs.filter(x=>x.address===address)) {
      matched = true;
      const known=live.get(ref(input));
      if (!known || amount(known.lovelace)!==amount(input.lovelace)) throw Error("Missing or inconsistent historical input.");
      latestBalance -= amount(known.lovelace); live.delete(ref(input));
    }
    for (const output of event.outputs.filter(x=>x.address===address)) {
      matched = true;
      if (output.txHash!==event.txHash || live.has(ref(output))) throw Error("Unexpected historical output.");
      live.set(ref(output),output); latestBalance+=amount(output.lovelace);
    }
    if(!matched) throw Error("Address history does not match transaction details.");
  }
  if (!measured) openingBalance=latestBalance;
  return { openingBalance, latestBalance, live };
}

type Json = Record<string, any>;
export class PreprodHistory implements SnapshotSource {
  readonly kind = "preprod-koios-history" as const;
  constructor(private readonly token?: string) {}
  private async query(path: string, body?: unknown): Promise<Json[]> {
    const res=await fetch("https://preprod.koios.rest/api/v1/"+path,{
      method:body===undefined?"GET":"POST",
      headers:{...(this.token?{Authorization:"Bearer "+this.token}:{}),...(body===undefined?{}:{"Content-Type":"application/json"})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}), signal:AbortSignal.timeout(25_000),
    });
    if(!res.ok)throw Error("Preprod historical provider unavailable (HTTP "+res.status+").");
    const data=await res.json();
    if(!Array.isArray(data))throw Error("Unexpected historical provider response.");
    return data;
  }
  async tip(): Promise<OpeningPoint> {
    const [tip]=await this.query("tip");
    if(!tip || !integer(tip.block_no) || !hash64(tip.hash) || !integer(tip.epoch_no)||!integer(tip.abs_slot))throw Error("No verified Preprod chain tip.");
    return {height:tip.block_no,hash:tip.hash,epoch:tip.epoch_no,slot:tip.abs_slot};
  }
  async receiptHeights(hashes:string[]):Promise<Map<string,number>> {
    if(hashes.length===0)return new Map();
    if(hashes.length>20||!hashes.every(hash64))throw Error("Invalid receipt hashes.");
    const rows=await this.query("tx_info",{_tx_hashes:hashes});
    const out=new Map<string,number>();
    for(const row of rows){
      if(!hash64(row.tx_hash)||!hashes.includes(row.tx_hash)||!integer(row.block_height)||row.block_height<1||out.has(row.tx_hash))throw Error("Unexpected receipt response.");
      out.set(row.tx_hash,row.block_height);
    }
    return out;
  }
  async cohortBalances(addresses:string[]):Promise<Map<string,bigint>>{
    if(addresses.length===0)return new Map();
    if(addresses.length>200||new Set(addresses).size!==addresses.length||!addresses.every(a=>/^addr_test1[0-9a-z]{30,150}$/.test(a)))throw Error("Invalid beta cohort.");
    const result=new Map<string,bigint>();
    for(let i=0;i<addresses.length;i+=20){
      const chunk=addresses.slice(i,i+20), rows=await this.query("address_info",{_addresses:chunk});
      if(rows.length!==chunk.length)throw Error("Incomplete beta balance response.");
      for(const row of rows){
        const address=row.address;
        if(typeof address!=="string"||!chunk.includes(address)||result.has(address)||!Array.isArray(row.utxo_set))throw Error("Invalid beta balance response.");
        const refs=new Set<string>();
        let total=0n;
        for(const u of row.utxo_set){
          const ref=u.tx_hash+"#"+u.tx_index;
          if(!hash64(u.tx_hash)||!integer(u.tx_index)||refs.has(ref)||!/^\d{1,30}$/.test(String(u.value)))throw Error("Invalid beta UTxO.");
          refs.add(ref);total+=BigInt(u.value);
        }
        if(!/^\d{1,30}$/.test(String(row.balance))||BigInt(row.balance)!==total)throw Error("Incomplete beta UTxO response.");
        result.set(address,total);
      }
    }
    return result;
  }
  async latestPool():Promise<string> {
    const [b]=await this.query("blocks?limit=1");
    if(typeof b?.pool!=="string"||!b.pool.startsWith("pool1"))throw Error("No observed Preprod pool.");
    return b.pool;
  }
  async opening(address: string, height: number): Promise<SnapshotResult> {
    try {
      if(!address.startsWith("addr_test1")||!integer(height))throw Error("Testnet address and block height required.");
      const tip=await this.tip();
      // A short confirmation buffer for this testnet prototype; not finality.
      if(tip.height<height+2)return {status:"pending",reason:"Opening block is not yet two blocks deep."};
      const b=await this.query("blocks?block_height=eq."+height+"&limit=2");
      if(b.length!==1||b[0].block_height!==height||!hash64(b[0].hash)||!integer(b[0].epoch_no)||!integer(b[0].abs_slot))throw Error("Exact opening block unavailable.");
      const point={height,hash:b[0].hash,epoch:b[0].epoch_no,slot:b[0].abs_slot};
      const all: Json[]=[];
      for(let offset=0;offset<1000;offset+=100){
        const page=await this.query("address_txs?limit=100&offset="+offset+"&order=block_height.asc,tx_hash.asc&block_height=lte."+tip.height,{_addresses:[address]});
        if(page.length>100)throw Error("Unexpected pagination.");
        all.push(...page);
        if(page.length<100)break;
        if(offset===900)throw Error("History exceeds demo replay limit.");
      }
      const ids=new Set<string>();
      for(const tx of all){
        if(!hash64(tx.tx_hash)||!integer(tx.block_height)||tx.block_height>tip.height||ids.has(tx.tx_hash))throw Error("Incomplete address transaction history.");
        ids.add(tx.tx_hash);
      }
      const events: HistoryEvent[]=[];
      function entries(rows:unknown):EntryOutput[]{
        if(!Array.isArray(rows))throw Error("Missing transaction UTxO details.");
        return rows.map((r:Json)=>{
          if(!hash64(r.tx_hash)||!integer(r.tx_index)||typeof r.payment_addr?.bech32!=="string"||!/^\d+$/.test(String(r.value)))throw Error("Malformed transaction UTxO.");
          return {txHash:r.tx_hash,outputIndex:r.tx_index,lovelace:String(r.value),address:r.payment_addr.bech32};
        });
      }
      for(let i=0;i<all.length;i+=20){
        const chunk=all.slice(i,i+20), hashes=chunk.map(x=>x.tx_hash);
        const info=await this.query("tx_info",{_tx_hashes:hashes,_inputs:true,_scripts:true});
        if(info.length!==hashes.length)throw Error("Missing transaction detail.");
        for(const item of chunk){
          const tx=info.find(x=>x.tx_hash===item.tx_hash);
          if(!tx||tx.block_height!==item.block_height||!integer(tx.tx_block_index))throw Error("Inconsistent transaction block point.");
          // MVP replay handles ordinary valid key transactions only. Any
          // script/collateral complexity is pending rather than guessed.
          if((tx.collateral_inputs?.length??0)>0||(tx.plutus_contracts?.length??0)>0)throw Error("Historical script/collateral transaction requires a richer indexer.");
          events.push({txHash:tx.tx_hash,height:tx.block_height,index:tx.tx_block_index,inputs:entries(tx.inputs),outputs:entries(tx.outputs)});
        }
      }
      const replayed=replay(address,events,height);
      const current=await this.query("address_utxos?limit=1000",{_addresses:[address],_extended:true});
      // Current UTxOs are *only* a completeness cross-check against the full
      // replay, never the value used for the historical opening balance.
      if(current.length>=1000 || current.length!==replayed.live.size)throw Error("History and live UTxO count disagree.");
      for(const u of current){
        const known=replayed.live.get(u.tx_hash+"#"+u.tx_index);
        if(!known||amount(String(u.value))!==amount(known.lovelace))throw Error("History and live UTxO set disagree.");
      }
      const again=await this.query("blocks?block_height=eq."+height+"&limit=2");
      if(again.length!==1||again[0].hash!==point.hash)throw Error("Opening block changed.");
      return {status:"confirmed",snapshot:{point,balance:replayed.openingBalance.toString(),source:this.kind}};
    }catch(e){return {status:"pending",reason:e instanceof Error?e.message:"Historical source unavailable."};}
  }
}

// Deterministic fixtures emulate successive opening blocks/epochs. They are
// never labelled as Preprod evidence, and are forbidden for public grants.
export class FixtureHistory implements SnapshotSource {
  readonly kind="fixture" as const;
  constructor(private readonly points:OpeningPoint[],private readonly events:HistoryEvent[]){}
  async opening(address:string,height:number):Promise<SnapshotResult>{
    const point=this.points.find(p=>p.height===height);
    if(!point)return {status:"pending",reason:"Fixture opening point not available."};
    try{return {status:"confirmed",snapshot:{point,balance:replay(address,this.events,height).openingBalance.toString(),source:this.kind}};}
    catch{return {status:"pending",reason:"Incomplete fixture history."};}
  }
}

// A conceptual epoch snapshot pipeline, not observed rewards or an APY model.
// A withdrawal after a recorded epoch does not erase that historical stake.
export function retainedEpochSnapshots(points: {epoch:number;lovelace:string}[], exitEpoch:number) {
  return points.filter(p=>p.epoch<=exitEpoch && BigInt(p.lovelace)>0n).map(p=>({
    ...p, rewardStatus:"historical stake may still produce later rewards (simulation)" as const
  }));
}
