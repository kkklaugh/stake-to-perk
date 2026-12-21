import {deserializeAddress} from '@meshsdk/core';
import {hybridAddress,stakeAddress} from '../src/subscription.ts';
import {assembleWalletWitness,createKoiosPreprodReads} from '../worker-beta/unsigned-preprod.ts';
import {buildEvergreenExit,buildEvergreenJoin} from '../worker-beta/evergreen-preprod.ts';
import {decimal,getTier,hash28,hash32,index,isSelf,network,version,walletIdentity} from './evergreen-policy.mjs';

const base = 'https://preprod.koios.rest/api/v1/';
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

export function evergreenChain(fetcher=fetch, clock=Date.now) {
  const chain = createKoiosPreprodReads(fetcher);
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
    return {height:row.block_no,epoch:row.epoch_no,slot:row.abs_slot};
  }
  async function registered(stake) {
    const reward = stakeAddress(stake);
    const [row,...other] = await query('account_info',{_stake_addresses:[reward]});
    if (other.length || row && row.stake_address!==reward) throw Error('account');
    return row?.status==='registered' && pool.test(row.delegated_pool);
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
    if (!Array.isArray(mark) || mark.length!==5 || mark[0]!==version || mark[1]!==network ||
        !hash28.test(mark[2]) || !hash28.test(mark[3]) || !getTier(mark[4]) || tx.valid_contract===false ||
        tx.collateral_inputs?.length || tx.plutus_contracts?.length) return null;
    const owner = {payment:mark[2],stake:mark[3]};
    if (expected && (owner.payment!==expected.payment || owner.stake!==expected.stake) || isSelf(member,owner)) return null;
    const address = hybridAddress(member.payment,owner.stake);
    const outputs = tx.outputs?.filter(row=>row.payment_addr?.bech32===address);
    if (outputs?.length!==1 || !tx.inputs?.length ||
        !tx.inputs.every(row=>paymentAt(row.payment_addr?.bech32)===member.payment)) return null;
    const [output] = outputs;
    const lovelace = getTier(mark[4]).lovelace;
    if (output.tx_hash!==tx.tx_hash || output.tx_index!==outputIndex || output.value!==lovelace || !plain(output)) return null;
    return {txHash:tx.tx_hash,outputIndex,tier:mark[4],lovelace,epoch:tx.epoch_no,owner,block:tx.block_height,createdAt:tx.tx_timestamp};
  }
  async function positionsAt(owner,member) {
    const hybrid = hybridAddress(member.payment,owner.stake);
    const rows = await query('address_utxos?limit=25',{_addresses:[hybrid],_extended:true});
    // A full page may be truncated. Never infer a balance from it.
    if (rows.length>=25) throw Error('live outputs exceed bound');
    const live = new Map();
    for (const row of rows) {
      const {tx_hash,tx_index,value,address} = row;
      if (!hash32.test(tx_hash) || !index(tx_index) || !decimal.test(value) ||
          address!==hybrid || row.is_spent!==false || live.has(reference(tx_hash,tx_index))) throw Error('live output');
      if (plain(row) && ['10000000','50000000','200000000'].includes(value)) live.set(reference(tx_hash,tx_index),row);
    }
    const hashes = [...new Set([...live.values()].map(row=>row.tx_hash))];
    const txs = await txInfo(hashes);
    if (txs.size!==hashes.length) throw Error('incomplete transactions');
    return [...live.values()].map(row=>parsePosition(txs.get(row.tx_hash),row.tx_index,member,owner))
      .filter(Boolean).map(position=>({...position,live:true}));
  }
  async function snapshot(owner,positions,head) {
    // The current active distribution is the set snapshot; its boundary was one epoch before.
    const boundaryEpoch = head.epoch-1;
    if (boundaryEpoch<0 || !positions.some(p=>p.epoch<boundaryEpoch)) return {};
    const reward = stakeAddress(owner.stake);
    const [active,epochs,blocks,isRegistered] = await Promise.all([
      query('account_history',{_stake_addresses:[reward],_epoch_no:head.epoch}),
      query('epoch_info?_epoch_no='+boundaryEpoch),
      query('blocks?epoch_no=eq.'+head.epoch+'&order=block_height.asc&limit=1'),
      registered(owner.stake)
    ]);
    const [account] = active;
    if (!isRegistered || active.length!==1 || account?.stake_address!==reward ||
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
    return {activeEpoch:head.epoch,activeStake:entry.active_stake};
  }
  return {
    tip,registered,verifyMerchant,
    async observe(owner,member) {
      const [before,positions] = await Promise.all([tip(),positionsAt(owner,member)]);
      for (const p of positions) p.transactionConfirmed=p.confirmed=before.height-p.block>=2;
      let distribution;
      try { distribution = await snapshot(owner,positions,before); } catch { distribution={}; }
      if (distribution.activeEpoch!=null) {
        const [after,live] = await Promise.all([tip(),chain.utxos([hybridAddress(member.payment,owner.stake)])]);
        if (after.epoch!==before.epoch || after.height<before.height) distribution={};
        const current = live.get(hybridAddress(member.payment,owner.stake));
        if (!current) throw Error('live set');
        const outpoints = new Set(current.map(row=>reference(row.input.txHash,row.input.outputIndex)));
        for (const p of positions) p.live=outpoints.has(reference(p.txHash,p.outputIndex));
      }
      return {...distribution,currentEpoch:before.epoch,positions:positions.filter(p=>p.live)};
    },
    join(wallet,owner,tier) {
      return buildEvergreenJoin({...chain,tip},wallet,owner.payment,owner.stake,tier.lovelace,marker(owner,tier.id));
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
