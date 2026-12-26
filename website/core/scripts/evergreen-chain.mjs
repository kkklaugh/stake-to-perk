import {createHmac,timingSafeEqual} from 'node:crypto';
import {deserializeAddress,TxBuilder,certificate,validity} from '@meshsdk/core';
import {hybridAddress,stakeAddress} from '../src/subscription.ts';
import {assembleWalletWitness,createKoiosPreprodReads,decodeWallet,verifiedJoinInputs} from '../worker-beta/unsigned-preprod.ts';
import {buildPay} from '../worker-beta/pay-preprod.ts';
import {buildEvergreenExit,buildEvergreenJoin} from '../worker-beta/evergreen-preprod.ts';
import {decimal,getTier,hash28,hash32,index,isSelf,network,version,walletIdentity,historicalPoolRate,activationQuote,tiers,evaluateEligibility,stakeMarkerAmount,validTierLovelace} from './evergreen-policy.mjs';
import {evergreenStartBlock,evergreenVolumeFromTransactions} from './evergreen-volume-core.mjs';

const base = 'https://preprod.koios.rest/api/v1/';
// Shared per fetch provider across warm serverless calls, with bounded entries.
const poolRateCaches=new WeakMap();
const merchantRevenueCaches=new WeakMap();
const marker = (owner,tier) => [version,network,owner.payment,owner.stake,tier];
const pool = /^pool1[0-9a-z]{51}$/;
const reference = (hash,txIndex) => hash+'#'+txIndex;
const plain = row => !row.datum_hash && !row.inline_datum && !row.reference_script &&
  Array.isArray(row.asset_list) && row.asset_list.length===0;
const paymentAt = address => {
  if (typeof address!=='string' || !address.startsWith('addr_test1')) return null;
  try { const decoded=deserializeAddress(address); return decoded.scriptHash ? null : decoded.pubKeyHash; }
  catch { return null; }
};

export function evergreenChain(fetcher=fetch, clock=Date.now, secret=null) {
  const authenticate=(mark,member)=>secret?createHmac('sha256',secret).update(JSON.stringify(['instant-v1',member.payment,...mark])).digest('hex'):null;
  const chain = createKoiosPreprodReads(fetcher);
  const rateCache=poolRateCaches.get(fetcher)??new Map();
  poolRateCaches.set(fetcher,rateCache);
  const revenueCache=merchantRevenueCaches.get(fetcher)??new Map();
  merchantRevenueCaches.set(fetcher,revenueCache);
  async function query(path,body) {
    const res = await fetcher(base+path,{method:body?'POST':'GET',cache:'no-store',
      headers:{accept:'application/json',...(body?{'content-type':'application/json'}:{})},
      ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(8000)});
    if (!res.ok) throw Error('preprod');
    const rows = await res.json();
    if (!Array.isArray(rows)) throw Error('preprod');
    return rows;
  }
  async function tip() {
    const [row,...other] = await query('tip');
    if (other.length || !index(row?.block_no) || !index(row?.epoch_no) || !index(row?.abs_slot) ||
        !index(row?.block_time) || !hash32.test(row?.hash) ||
        clock()/1000-row.block_time > 180 || row.block_time-clock()/1000>15) throw Error('tip');
    return {height:row.block_no,epoch:row.epoch_no,slot:row.abs_slot,blockTime:row.block_time};
  }
  async function delegatedPool(stake) {
    const reward = stakeAddress(stake);
    const [row,...other] = await query('account_info',{_stake_addresses:[reward]});
    if (other.length || row && row.stake_address!==reward) throw Error('account');
    return row?.status==='registered' && pool.test(row.delegated_pool) ? row.delegated_pool:null;
  }
  async function registered(stake) { return Boolean(await delegatedPool(stake)); }
  async function poolRate(poolId,epoch){
    if(!pool.test(poolId??'')||epoch<2)return null;
    const key=poolId+':'+epoch, now=clock();
    const cached=rateCache.get(key);
    if(cached&&cached.until>now)return cached.result;
    const result=(async()=>{
      try{
        const q=new URLSearchParams({_pool_bech32:poolId,epoch_no:'lte.'+(epoch-2),order:'epoch_no.desc',limit:'6'});
        const history=await query('pool_history?'+q);
        return historicalPoolRate(history,epoch);
      }catch{return null;}
    })();
    if(rateCache.size>=128)rateCache.delete(rateCache.keys().next().value);
    rateCache.set(key,{until:now+300000,result});
    if(!await result)rateCache.set(key,{until:now+30000,result});
    return result;
  }
  async function verifyMerchant(owner) {
    if (!await registered(owner.stake)) return false;
    const reward=stakeAddress(owner.stake);
    const [history,...others]=await query('account_updates',{_stake_addresses:[reward]});
    if (others.length || history?.stake_address!==reward || !Array.isArray(history.updates)) return false;
    const hashes=[...new Set(history.updates.filter(item=>item.action_type==='delegation_pool' &&
      hash32.test(item.tx_hash) && index(item.absolute_slot)).sort((a,b)=>b.absolute_slot-a.absolute_slot).map(item=>item.tx_hash))].slice(0,8);
    const [head,txs]=await Promise.all([tip(),txInfo(hashes)]);
    // The native pool delegation certificate needs the stake key. Spending this
    // payment key in the same confirmed transaction binds both credentials.
    return [...txs.values()].some(tx=>head.height-tx.block_height>=2 && tx.valid_contract!==false &&
      !tx.collateral_inputs?.length && !tx.plutus_contracts?.length &&
      tx.inputs?.some(row=>paymentAt(row.payment_addr?.bech32)===owner.payment) &&
      tx.certificates?.some(cert=>cert.type==='pool_delegation' && cert.info?.stake_address===reward &&
        pool.test(cert.info?.pool_id_bech32)));
  }
  async function txInfo(hashes) {
    if (!hashes.length) return new Map();
    const rows = await query('tx_info',{_tx_hashes:hashes,_inputs:true,_metadata:true,_assets:true,_scripts:true,_certs:true});
    const found = new Map();
    for (const tx of rows) {
      if (!hashes.includes(tx.tx_hash) || found.has(tx.tx_hash) || !index(tx.epoch_no) ||
          !index(tx.block_height) || !index(tx.tx_timestamp) || !hash32.test(tx.block_hash)) throw Error('transaction');
      found.set(tx.tx_hash,tx);
    }
    return found;
  }
  function parsePosition(tx,outputIndex,member,expected) {
    const mark = tx?.metadata?.['674']?.msg;
    const lovelace = stakeMarkerAmount(mark);
    if (!lovelace || !hash28.test(mark[2]) || !hash28.test(mark[3]) || tx.valid_contract===false ||
        tx.collateral_inputs?.length || tx.plutus_contracts?.length) return null;
    const owner = {payment:mark[2],stake:mark[3]};
    if (expected && (owner.payment!==expected.payment || owner.stake!==expected.stake) || isSelf(member,owner)) return null;
    const address = hybridAddress(member.payment,owner.stake);
    const outputs = tx.outputs?.filter(row=>row.payment_addr?.bech32===address);
    if (outputs?.length!==1 || !tx.inputs?.length ||
        !tx.inputs.every(row=>paymentAt(row.payment_addr?.bech32)===member.payment)) return null;
    const [output] = outputs;
    if (output.tx_hash!==tx.tx_hash || output.tx_index!==outputIndex || output.value!==lovelace || !plain(output)) return null;
    const legacy=mark.length===5,custom=mark.length===11;
    let instantVerified=false,activationLovelace=null;
    if(!legacy && (custom?mark[5]==='instant-v2':mark[5]==='instant-v1') && (mark[6]===String(tx.epoch_no)||mark[8]==='0'&&mark[6]===String(tx.epoch_no-1)) && decimal.test(mark[7]??'') &&
      Number(mark[7])>=tx.tx_timestamp && Number(mark[7])-tx.tx_timestamp<=360 && decimal.test(mark[8]??'') && hash32.test(mark.at(-1)??'')){
      const authenticated=authenticate(mark.slice(0,-1),member);
      const paid=mark[8],recipient=hybridAddress(owner.payment,owner.stake);
      const feeOutputs=tx.outputs.filter(row=>row.payment_addr?.bech32===recipient);
      if(authenticated&&timingSafeEqual(Buffer.from(authenticated,'hex'),Buffer.from(mark.at(-1),'hex'))&&
         (paid==='0'?feeOutputs.length===0:feeOutputs.length===1&&feeOutputs[0].value===paid&&plain(feeOutputs[0]))){
        instantVerified=true;activationLovelace=paid;
      }
    }
    return {txHash:tx.tx_hash,outputIndex,tier:mark[4],lovelace,epoch:tx.epoch_no,owner,block:tx.block_height,createdAt:tx.tx_timestamp,legacy,custom,instantVerified,activationLovelace};
  }
  // Query several hybrid addresses at once; no full-catalog N+1 indexer polling.
  async function positionsMany(owners,member) {
    const grouped=new Map(owners.map(owner=>[owner.payment,[]]));
    const addresses=new Map(owners.map(owner=>[hybridAddress(member.payment,owner.stake),owner]));
    const all=[...addresses.keys()];
    for(let i=0;i<all.length;i+=10){
      const batch=all.slice(i,i+10), limit=batch.length*25;
      const rows=await query('address_utxos?limit='+limit,{_addresses:batch,_extended:true});
      if(rows.length>=limit)throw Error('live outputs exceed bound');
      const live=new Map(),counts=new Map();
      for(const row of rows){
        const {tx_hash,tx_index,value,address}=row;
        if(!hash32.test(tx_hash)||!index(tx_index)||!decimal.test(value)||!batch.includes(address)||
          row.is_spent!==false||live.has(reference(tx_hash,tx_index)))throw Error('live output');
        counts.set(address,(counts.get(address)??0)+1);
        if(counts.get(address)>=25)throw Error('live outputs exceed bound');
        if(plain(row)&&validTierLovelace(value))live.set(reference(tx_hash,tx_index),row);
      }
      const hashes=[...new Set([...live.values()].map(row=>row.tx_hash))];
      const txs=new Map();
      for(let j=0;j<hashes.length;j+=25)for(const [hash,tx] of await txInfo(hashes.slice(j,j+25)))txs.set(hash,tx);
      if(txs.size!==hashes.length)throw Error('incomplete transactions');
      for(const row of live.values()){
        const owner=addresses.get(row.address),pos=parsePosition(txs.get(row.tx_hash),row.tx_index,member,owner);
        if(pos)grouped.get(owner.payment).push({...pos,live:true});
      }
    }
    return grouped;
  }
  async function positionsAt(owner,member){return (await positionsMany([owner],member)).get(owner.payment);}
  async function snapshot(owner,positions,head) {
    // The current active distribution is the set snapshot; its boundary was one epoch before.
    const boundaryEpoch = head.epoch-1;
    if (boundaryEpoch<0 || !positions.some(p=>p.epoch<boundaryEpoch)) return {};
    const reward = stakeAddress(owner.stake);
    const [active,epochs,blocks,currentPool] = await Promise.all([
      query('account_history',{_stake_addresses:[reward],_epoch_no:head.epoch}),
      query('epoch_info?_epoch_no='+boundaryEpoch),
      query('blocks?epoch_no=eq.'+head.epoch+'&order=block_height.asc&limit=1'),
      delegatedPool(owner.stake)
    ]);
    const [account] = active;
    if (!currentPool || active.length!==1 || account?.stake_address!==reward ||
        !Array.isArray(account.history)) return {};
    const exact = account.history.filter(entry=>entry?.epoch_no===head.epoch);
    const [entry] = exact;
    const [boundary] = epochs;
    const [first] = blocks;
    if (exact.length!==1 || typeof entry.active_stake!=='string' || !decimal.test(entry.active_stake) ||
        !pool.test(entry.pool_id) ||
        epochs.length!==1 || boundary.epoch_no!==boundaryEpoch || !index(boundary.start_time) ||
        blocks.length!==1 || first.epoch_no!==head.epoch || !hash32.test(first.hash) ||
        !index(first.block_height) || head.height-first.block_height<2) return {};
    // Each exact, currently unspent outpoint existed before the verified boundary
    // only if its canonical creation epoch and time both precede it.
    for (const p of positions) if (p.epoch>=boundaryEpoch || p.createdAt>=boundary.start_time) p.confirmed=false;
    const observedMs=clock();
    const startMs=boundary.end_time*1000;
    const endMs=startMs+(boundary.end_time-boundary.start_time)*1000;
    const rewardWindow=index(boundary.end_time)&&boundary.end_time>boundary.start_time&&
      Number.isSafeInteger(observedMs)&&startMs<=observedMs&&observedMs<endMs
      ? {startMs,endMs,observedMs}:null;
    return {activeEpoch:head.epoch,activeStake:entry.active_stake,rewardWindow,activePool:entry.pool_id,currentPool};
  }
  async function observeFrom(owner,member,before,positions) {
    for(const p of positions)p.transactionConfirmed=p.confirmed=before.height-p.block>=2;
    let distribution;
    try{distribution=await snapshot(owner,positions,before);}catch{distribution={};}
    if(positions.length){
      const address=hybridAddress(member.payment,owner.stake);
      const [after,live]=await Promise.all([tip(),chain.utxos([address])]);
      if(after.epoch!==before.epoch||after.height<before.height)throw Error('chain changed');
      const current=live.get(address);
      if(!current)throw Error('live set');
      const outpoints=new Set(current.map(row=>reference(row.input.txHash,row.input.outputIndex)));
      for(const p of positions)p.live=outpoints.has(reference(p.txHash,p.outputIndex));
    }
    let currentlyDelegated=false;
    if(positions.some(p=>p.live)){
      currentlyDelegated=Boolean(distribution.currentPool??await delegatedPool(owner.stake));
      if(!currentlyDelegated)for(const p of positions)p.instantVerified=false;
    }
    return {...distribution,currentlyDelegated,currentEpoch:before.epoch,positions:positions.filter(p=>p.live)};
  }
  async function withPoolRates(owner,evidence){
    if(!evidence.positions.length)return evidence;
    let currentPool=evidence.currentPool;
    try{currentPool??=await delegatedPool(owner.stake);}catch{}
    const [currentPoolRate,activePoolRate]=await Promise.all([
      poolRate(currentPool,evidence.currentEpoch),poolRate(evidence.activePool,evidence.currentEpoch)
    ]);
    return {...evidence,currentPoolRate,activePoolRate};
  }
  // Read only public ledger aggregates. No member credentials or merchant wallet
  // history leave the API. Count exact confirmed V2 joins, including spent joins
  // for activation receipts, then reconcile current live outputs separately.
  async function merchantRevenue(owner){
    const head=await tip(),reward=stakeAddress(owner.stake),confirmedHeight=head.height-2;
    const [accounts,liveRows,history]=await Promise.all([
      query('account_info',{_stake_addresses:[reward]}),
      (async()=>{
        const result=[];
        for(let offset=0;offset<2000;offset+=500){
          const rows=await query('account_utxos?limit=500&offset='+offset+'&order=tx_hash.asc,tx_index.asc',{_stake_addresses:[reward],_extended:true});
          result.push(...rows);
          if(rows.length<500)return result;
        }
        throw Error('merchant outputs exceed bound');
      })(),
      (async()=>{
        const result=new Map();
        for(let offset=0;offset<2000;offset+=500){
          const params=new URLSearchParams({_stake_address:reward,_after_block_height:String(evergreenStartBlock),block_height:'lte.'+confirmedHeight,order:'block_height.asc,tx_hash.asc',limit:'500',offset:String(offset)});
          const rows=await query('account_txs?'+params);
          for(const row of rows){
            if(!hash32.test(row?.tx_hash??'')||!index(row.block_height)||row.block_height<evergreenStartBlock||row.block_height>confirmedHeight||result.has(row.tx_hash))throw Error('merchant history');
            result.set(row.tx_hash,row.block_height);
          }
          if(rows.length<500)return result;
        }
        throw Error('merchant history exceeds bound');
      })()
    ]);
    const account=accounts[0];
    if(accounts.length!==1||account.stake_address!==reward||
      !['rewards','withdrawals','rewards_available'].every(k=>decimal.test(account[k]??'')))throw Error('merchant account');
    const live=new Map();
    for(const row of liveRows){
      if(!hash32.test(row?.tx_hash??'')||!index(row.tx_index)||row.stake_address!==reward||
        row.is_spent!==false||!decimal.test(row.value??'')||live.has(reference(row.tx_hash,row.tx_index)))throw Error('merchant outputs');
      live.set(reference(row.tx_hash,row.tx_index),row);
    }
    const hashes=[...history.keys()],positions=[];
    let activation=0n,joins=0;
    for(let i=0;i<hashes.length;i+=40){
      const batch=hashes.slice(i,i+40),requests=[];
      for(let j=0;j<batch.length;j+=10)requests.push(txInfo(batch.slice(j,j+10)));
      const txs=new Map((await Promise.all(requests)).flatMap(m=>[...m]));
      if(txs.size!==batch.length)throw Error('merchant history incomplete');
      for(const [hash,tx] of txs){
        if(tx.block_height!==history.get(hash))throw Error('merchant history changed');
        const mark=tx.metadata?.['674']?.msg;
        if(!Array.isArray(mark)||mark[2]!==owner.payment||mark[3]!==owner.stake||tx.assets_minted?.length)continue;
        const payment=paymentAt(tx.inputs?.[0]?.payment_addr?.bech32);
        if(!hash28.test(payment??'')||tx.inputs.some(r=>r.stake_addr===reward))continue;
        const member={payment},address=hybridAddress(payment,owner.stake);
        const output=tx.outputs?.find(r=>r.payment_addr?.bech32===address);
        if(!output||!index(output.tx_index))continue;
        const p=parsePosition(tx,output.tx_index,member,owner);
        if(!p)continue;
        joins++;
        if(p.instantVerified)activation+=BigInt(p.activationLovelace);
        const row=live.get(reference(hash,p.outputIndex));
        if(row){
          if(row.address!==address||row.value!==p.lovelace)throw Error('merchant output mismatch');
          positions.push({...p,payment,live:true,confirmed:true});
        }
      }
    }
    // If the snapshot index is temporarily unavailable, retain confirmed funds
    // and show mature positions as awaiting verification, not zero rewards.
    let distribution={};try{distribution=await snapshot(owner,positions,head);}catch{}
    const currentPool=account.status==='registered'&&pool.test(account.delegated_pool)?account.delegated_pool:null;
    const [currentPoolRate,activePoolRate,after]=await Promise.all([
      poolRate(currentPool,head.epoch),poolRate(distribution.activePool,head.epoch),tip()
    ]);
    if(after.epoch!==head.epoch||after.height<head.height)throw Error('merchant chain changed');
    let active=0n,pending=0n,unknown=0n,total=0n;
    const members=new Map();
    for(const p of positions){
      const amount=BigInt(p.lovelace);total+=amount;
      if(evaluateEligibility({...distribution,offers:[{id:p.tier,lovelace:p.lovelace}],positions:[p]}).state==='eligible')active+=amount;
      else if(head.epoch<p.epoch+2)pending+=amount;
      else unknown+=amount;
      const prev=members.get(p.payment);
      if(!prev||tiers.findIndex(t=>t.id===prev)<tiers.findIndex(t=>t.id===p.tier))members.set(p.payment,p.tier);
    }
    if(active && (!decimal.test(distribution.activeStake??'')||active>BigInt(distribution.activeStake))){
      unknown+=active;active=0n;
    }
    return {epoch:head.epoch,observedAt:clock(),memberCount:members.size,positionCount:positions.length,joinCount:joins,
      tiers:tiers.map(t=>({id:t.id,members:[...members.values()].filter(id=>id===t.id).length})),
      principalLovelace:String(total),activeLovelace:String(active),pendingLovelace:String(pending),unknownLovelace:String(unknown),
      activationLovelace:String(activation),accountRewardsLovelace:account.rewards,accountWithdrawnLovelace:account.withdrawals,
      accountAvailableLovelace:account.rewards_available,currentPoolRate,activePoolRate,
      rewardWindow:distribution.rewardWindow??null,
      stakeStatus:account.status==='registered'?(currentPool?'delegated':'registered'):'unregistered'};
  }
  return {
    tip,delegatedPool,registered,verifyMerchant,
    async merchantRevenue(owner){
      const key=owner.payment+':'+owner.stake,now=clock();
      const cached=revenueCache.get(key);
      if(cached&&cached.until>now)return cached.result;
      const result=merchantRevenue(owner);
      if(revenueCache.size>=64)revenueCache.delete(revenueCache.keys().next().value);
      revenueCache.set(key,{until:now+60000,result});
      try{return await result;}catch(e){if(revenueCache.get(key)?.result===result)revenueCache.delete(key);throw e;}
    },
    async observe(owner,member){
      const [before,positions]=await Promise.all([tip(),positionsAt(owner,member)]);
      return observeFrom(owner,member,before,positions);
    },
    async observeMany(owners,member){
      if(!owners.length)return new Map();
      const [before,positions]=await Promise.all([tip(),positionsMany(owners,member)]);
      const matches=owners.filter(owner=>positions.get(owner.payment)?.length);
      const results=new Map();
      for(let i=0;i<matches.length;i+=4){
        for(const [key,value] of await Promise.all(matches.slice(i,i+4).map(async owner=>[owner.payment,await withPoolRates(owner,await observeFrom(owner,member,before,positions.get(owner.payment)))])))results.set(key,value);
      }
      return results;
    },
    async hasPosition(owner,member){return (await positionsAt(owner,member)).length>0;},
    async volume(owners){
      const head=await tip();
      const confirmedHeight=head.height-2;
      const history=new Map();
      // Stake-account history includes both live and already-spent membership outputs.
      // This is cumulative join volume, not current balance. Repeated tx hashes across
      // merchants are counted once and only if their native join evidence verifies.
      const fetchAccount=async owner=>{
        const address=stakeAddress(owner.stake);
        for(let offset=0;offset<2000;offset+=500){
          const params=new URLSearchParams({_stake_address:address,_after_block_height:String(evergreenStartBlock),block_height:'lte.'+confirmedHeight,order:'block_height.asc,tx_hash.asc',limit:'500',offset:String(offset)});
          const rows=await query('account_txs?'+params);
          for(const row of rows){
            if(!hash32.test(row?.tx_hash??'')||!index(row.block_height)||row.block_height<evergreenStartBlock||row.block_height>confirmedHeight)throw Error('volume history');
            if(history.has(row.tx_hash)&&history.get(row.tx_hash)!==row.block_height)throw Error('volume history changed');
            history.set(row.tx_hash,row.block_height);
          }
          if(rows.length<500)return;
        }
        throw Error('volume history exceeds safe bound');
      };
      for(let i=0;i<owners.length;i+=4)await Promise.all(owners.slice(i,i+4).map(fetchAccount));
      const hashes=[...history.keys()],transactions=[];
      for(let i=0;i<hashes.length;i+=40){
        const batch=hashes.slice(i,i+40),requests=[];
        for(let j=0;j<batch.length;j+=10)requests.push(txInfo(batch.slice(j,j+10)));
        for(const map of await Promise.all(requests))for(const tx of map.values()){
          if(tx.block_height!==history.get(tx.tx_hash))throw Error('volume history changed');
          transactions.push(tx);
        }
      }
      if(transactions.length!==history.size)throw Error('volume transactions incomplete');
      return {...evergreenVolumeFromTransactions(transactions,owners,{hybridAddress,stakeAddress,paymentAt},head.height),observedTipBlock:head.height,observedAt:new Date(clock()).toISOString()};
    },
    async join(wallet,owner,tier,activationFee) {
      // Existing historical/test fixtures retain the original marker. Public quotes
      // always pass an explicit merchant policy and must be authenticated.
      if(activationFee===undefined && tier.lovelace===getTier(tier.id)?.lovelace)
        return buildEvergreenJoin({...chain,tip},wallet,owner.payment,owner.stake,tier.lovelace,marker(owner,tier.id));
      const member=walletIdentity(wallet.changeAddress);
      if(!secret||!member)throw Object.assign(Error('activation'),{code:'activation-unavailable'});
      const head=await tip();
      let fee={activationLovelace:'0',activationMode:'disabled'};
      const now=Math.floor(clock()/1000);
      let epochEnd=null;
      if(activationFee){
        const [prior,...rest]=await query('epoch_info?_epoch_no='+(head.epoch-1));
        const epoch={start_time:prior?.end_time,end_time:prior?.end_time+432000};
        if(rest.length||prior?.epoch_no!==head.epoch-1||!index(prior.start_time)||!index(prior.end_time)||prior.end_time-prior.start_time!==432000||
           epoch.start_time>now||epoch.end_time-now<180)throw Object.assign(Error('epoch transition'),{code:'epoch-transition'});
        epochEnd=epoch.end_time;
        const [poolId,params]=await Promise.all([delegatedPool(owner.stake),chain.protocol(head.epoch)]);
        const rate=await poolRate(poolId,head.epoch);
        fee=rate&&activationQuote({lovelace:tier.lovelace,annualRate:rate.annualRate,nowSeconds:now,
          epochStart:epoch.start_time,epochEnd:epoch.end_time,coinsPerUtxoSize:Number(params.coinsPerUtxoSize)});
        if(!fee)throw Object.assign(Error('activation'),{code:'activation-unavailable'});
      }
      const custom=tier.lovelace!==getTier(tier.id)?.lovelace;
      const mark=[...marker(owner,tier.id),custom?'instant-v2':'instant-v1',String(head.epoch),String(now+300),fee.activationLovelace,
        ...(custom?[tier.lovelace]:[])];
      const signature=authenticate(mark,member);
      const checkedTip=async()=>{const current=await tip();if(activationFee&&(current.epoch!==head.epoch||epochEnd-Math.floor(clock()/1000)<130))
        throw Object.assign(Error('epoch transition'),{code:'epoch-transition'});return current;};
      const preview=await buildEvergreenJoin({...chain,tip:checkedTip},wallet,owner.payment,owner.stake,tier.lovelace,[...mark,signature],fee.activationLovelace);
      return {...preview,...fee};
    },
    pay(wallet,owner,lovelace,invoice) {
      return buildPay({...chain,tip},wallet,owner.payment,owner.stake,lovelace,invoice);
    },
    async payReceipt(expected,member) {
      const [head,txs]=await Promise.all([tip(),txInfo([expected.txHash])]);
      const tx=txs.get(expected.txHash);
      if (!tx) return {status:head.slot>=expected.expiresAtSlot+120?'expired':'awaiting-index'};
      if (head.height-tx.block_height<6) return {status:'awaiting-index'};
      const owner=walletIdentity(expected.ownerAddress);
      const recipient=owner&&hybridAddress(owner.payment,owner.stake);
      const outputs=tx.outputs?.filter(row=>row.payment_addr?.bech32===recipient);
      if (!recipient || !index(tx.absolute_slot) || tx.absolute_slot>=expected.expiresAtSlot ||
          tx.valid_contract===false || tx.collateral_inputs?.length || tx.plutus_contracts?.length || tx.assets_minted?.length ||
          !tx.inputs?.length || !tx.inputs.every(row=>paymentAt(row.payment_addr?.bech32)===member.payment) ||
          outputs?.length!==1 || !plain(outputs[0]) || outputs[0].tx_hash!==expected.txHash ||
          outputs[0].value!==expected.lovelace || tx.outputs.some(row=>
            row.payment_addr?.bech32!==recipient && paymentAt(row.payment_addr?.bech32)!==member.payment)) return {status:'unverified'};
      return {status:'confirmed',confirmedAt:tx.tx_timestamp*1000};
    },
    // Native wallet creator quote is intentionally separate from legacy v1
    // bundled runtime (which has incompatible/unbounded TTL assumptions).
    async nativeStake(wallet,action){
      if(!['register','delegate'].includes(action))throw Error('stake-action');
      const payer=await decodeWallet(wallet,true),owner=walletIdentity(wallet.changeAddress);
      if(!owner||payer.paymentHash!==owner.payment||payer.stakeHash!==owner.stake)throw Error('wallet-address');
      const reward=stakeAddress(owner.stake),head=await tip();
      const [account,blocks,params,verified]=await Promise.all([query('account_info',{_stake_addresses:[reward]}),query('blocks?limit=1'),chain.protocol(head.epoch),verifiedJoinInputs(chain,payer,'')]);
      if(account.length>1||account.length===1&&(account[0].stake_address!==reward||!['registered','deregistered','not registered'].includes(account[0].status))||Boolean(account[0]?.status==='registered')!==(action==='delegate')||blocks.length!==1||!pool.test(blocks[0].pool))throw Error('stake-account');
      const poolId=blocks[0].pool,inputs=verified.filter(u=>u.output.address===payer.address),expiresAtSlot=head.slot+120;
      if(!inputs.length)throw Error('no-funds');
      const cert=action==='register'?certificate.stakeVoteRegistrationAndDelegation({stake:reward,pool:poolId,drep:'alwaysAbstain'}):certificate.stakeAndVoteDelegation({stake:reward,pool:poolId,drep:'alwaysAbstain'});
      const built=await new TxBuilder({network:'preprod',params,evaluator:null}).build([validity({invalidHereafter:expiresAtSlot}),cert],{payer:{changeAddress:payer.address,utxos:inputs}});
      if(!built.outputs.length||built.outputs.some(o=>o.address!==payer.address))throw Error('stake-output');
      return {network,action:'stake',creatorAction:action,pool:poolId,unsignedCbor:built.tx,txHash:built.txHash,feeLovelace:String(built.fee),expiresAtSlot};
    },
    async exit(wallet,hash,outputIndex) {
      const tx = (await txInfo([hash])).get(hash);
      const position = parsePosition(tx,outputIndex,walletIdentity(wallet.changeAddress));
      if (!position) throw Object.assign(Error('exit'),{code:'exit-output'});
      return buildEvergreenExit({...chain,tip},wallet,position.owner.stake,{txHash:hash,outputIndex});
    },
    assemble:assembleWalletWitness
  };
}
