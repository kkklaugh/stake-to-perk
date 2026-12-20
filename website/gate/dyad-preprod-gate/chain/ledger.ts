import type {IFetcher, UTxO} from '@meshsdk/core';
import {getPlanScripts, planState, stakeAddress, hybridAddress, type PlanManifest} from '../../../.work/off-chain/src/subscription.js';
import {findSettingsUtxo, type PerkProvider} from '../../../.work/off-chain/src/contract.js';
import {decodeSettings} from '../../../.work/off-chain/src/settings.js';
import {createKoiosPreprodReads, parseTip, buildUnsignedJoin} from './unsigned.js';

export const policyPattern = /^[0-9a-f]{56}$/;
const txPattern = /^[0-9a-f]{64}$/;
const base = 'https://preprod.koios.rest/api/v1/';

export class GateChainError extends Error {
  constructor(readonly code: 'pending'|'ineligible'|'unavailable'|'principal-spent'|'join-expired', msg: string) { super(msg); }
}

async function read(path: string, body?: object) {
  const response = await fetch(base + path, {
    signal: AbortSignal.timeout(10000), redirect: 'error', cache: 'no-store',
    ...(body ? {method:'POST', headers:{'content-type':'application/json'}, body: JSON.stringify(body)} : {}),
  });
  if (!response.ok) throw new GateChainError('unavailable', 'Preprod index request failed');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new GateChainError('unavailable', 'Incomplete Preprod response');
  return rows;
}

async function tip() {
  const rows = await read('tip');
  const observed = parseTip(rows);
  const age = Date.now() / 1000 - rows[0].block_time;
  if (!Number.isFinite(age) || age < -15 || age > 120) throw new GateChainError('unavailable', 'Preprod index is stale');
  return observed;
}

async function transaction(hash: string) {
  const rows = await read('tx_info', {_tx_hashes:[hash], _inputs:true, _assets:true, _scripts:true});
  if (rows.length === 0) throw new GateChainError('pending', 'Waiting for the Preprod index');
  const row = rows[0];
  if (rows.length !== 1 || row?.tx_hash !== hash || !Number.isSafeInteger(row.block_height) || row.block_height < 1) {
    throw new GateChainError('unavailable', 'Incomplete transaction response');
  }
  if (row.valid_contract === false) throw new GateChainError('ineligible', 'The transaction did not apply');
  return row;
}

type Invite = {network:'preprod'; planPolicyId:string; plan:PlanManifest};
export function parseInvite(raw: unknown): Invite {
  if (typeof raw !== 'string' || raw.length > 5200) throw new Error('invalid-invite');
  const url = new URL(raw);
  const official = ['https://stake-to-perk-preprod.vercel.app', 'https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site'];
  const token = /^#plan=([A-Za-z0-9_-]+)$/.exec(url.hash);
  if (!official.includes(url.origin) || url.username || url.password || !['/demo','/demo.html'].includes(url.pathname) || !token) throw new Error('invalid-invite');
  const obj = JSON.parse(Buffer.from(token[1], 'base64url').toString('utf8'));
  const p = obj?.plan;
  if (obj?.network !== 'preprod' || !policyPattern.test(obj.planPolicyId) || !txPattern.test(p?.publicationTxHash) ||
      !txPattern.test(p?.seedUtxo?.txHash) || !Number.isSafeInteger(p.seedUtxo.outputIndex) ||
      p.seedUtxo.outputIndex < 0 || p.seedUtxo.outputIndex > 65535 || !p.terms || p.stakeAddress !== stakeAddress(p.terms.stake)) throw new Error('invalid-invite');
  return obj;
}

// Direct HTTPS reads preserve datum bytes and surface upstream errors.
// The generic Mesh Koios adapter converts provider failure to an empty list.
const readProvider = {
  async fetchAddressUTxOs(address:string, asset?:string):Promise<UTxO[]> {
    if (!/^addr_test1[a-z0-9]{12,140}$/.test(address)) throw new GateChainError('ineligible','Invalid Preprod script address');
    const rows = await read('address_info', {_addresses:[address]});
    if (rows.length !== 1 || rows[0].address !== address || !Array.isArray(rows[0].utxo_set) || rows[0].utxo_set.length > 512) {
      throw new GateChainError('unavailable','Incomplete registry lookup');
    }
    const utxos:UTxO[]=[];
    for (const row of rows[0].utxo_set) {
      if (!Array.isArray(row.asset_list)) throw new GateChainError('unavailable','Missing output assets');
      const assets = row.asset_list.map((a: any)=>({unit:a.policy_id+a.asset_name,quantity:String(a.quantity)}));
      if (asset && !assets.some((a: any)=>a.unit===asset)) continue;
      if (!txPattern.test(row.tx_hash) || !Number.isSafeInteger(row.tx_index) || !/^\d+$/.test(row.value) ||
          !/^(?:[0-9a-f]{2})+$/.test(row.inline_datum?.bytes??'')) throw new GateChainError('unavailable','Incomplete registry output');
      utxos.push({input:{txHash:row.tx_hash,outputIndex:row.tx_index}, output:{address,
        amount:[{unit:'lovelace',quantity:String(row.value)},...assets], plutusData:row.inline_datum.bytes}});
    }
    return utxos;
  },
} satisfies Pick<IFetcher,'fetchAddressUTxOs'>;
async function readStake(address:string) {
  const [account,...extra] = await read('account_info',{_stake_addresses:[address]});
  if (extra.length || account?.stake_address!==address || !['registered','deregistered'].includes(account?.status)) {
    throw new GateChainError('unavailable','Cannot verify creator delegation');
  }
  return account.status==='registered' && typeof account.delegated_pool==='string' && account.delegated_pool.startsWith('pool1');
}

export async function livePlan(invite: Invite, current: Awaited<ReturnType<typeof tip>>) {
  const {plan, planPolicyId} = invite;
  const scripts = getPlanScripts(plan,'preprod');
  const publication = await transaction(plan.publicationTxHash);
  if (scripts.policyId !== planPolicyId) throw new GateChainError('ineligible', 'Plan policy mismatch');
  // Presence of a receipt alone is not publication. Verify the expected token mint and its first registry output.
  if (!Array.isArray(publication.assets_minted) || !Array.isArray(publication.outputs)) throw new GateChainError('unavailable','Missing publication asset data');
  const isAnchor = (asset: any) => asset.policy_id === planPolicyId && asset.asset_name === '706c616e' && String(asset.quantity) === '1';
  if (!publication.assets_minted.some(isAnchor) || !publication.outputs.some((out: any) =>
    out.payment_addr?.bech32 === scripts.stateAddress && out.asset_list?.some(isAnchor))) {
    throw new GateChainError('ineligible', 'Publication does not anchor this plan');
  }
  if (current.height - publication.block_height < 2) throw new GateChainError('pending', 'Plan publication needs more confirmation');
  const registry = await planState(readProvider as PerkProvider,'preprod',plan);
  const t = registry.state.terms;
  const lastOpening = t.firstHeight + (t.periods - 1) * t.periodBlocks;
  const end = t.firstHeight + t.periods * t.periodBlocks;
  if (current.height >= end) throw new GateChainError('ineligible', 'Plan has ended');
  const [settings, delegated] = await Promise.all([
    findSettingsUtxo(readProvider as IFetcher,plan.settings),readStake(plan.stakeAddress),
  ]);
  if (!settings?.output.plutusData) throw new GateChainError('unavailable','Cannot confirm creator Settings');
  if (decodeSettings(settings.output.plutusData).state.paused || !delegated) throw new GateChainError('ineligible','Plan is paused or undelegated');
  return {terms:t, registry:registry.utxo, end, lastOpening, published:publication.block_height};
}

export type JoinProof = {
  policy:string; publication:string; payment:string; tx:string; hybrid:string; amount:string;
  registryTx:string; registryIndex:number; expiresAtSlot:number;
};
export async function inspect(invite: Invite) {
  const current = await tip();
  const plan = await livePlan(invite, current);
  return {network:'preprod', policy:invite.planPolicyId, minimum:plan.terms.minimum, canJoin:current.height < plan.lastOpening};
}

export async function prepare(invite: Invite, wallet: unknown, amount: string) {
  const current = await tip();
  const plan = await livePlan(invite, current);
  const {terms, registry, lastOpening} = plan;
  const result = await buildUnsignedJoin(createKoiosPreprodReads(), {
    network:'preprod', creatorPaymentHash:terms.creator, stakeHash:terms.stake,
    minimumLovelace:terms.minimum, lastOpeningHeight:lastOpening, joinVerified:true,
  }, wallet, amount, registry);
  const proof: JoinProof = {
    policy:invite.planPolicyId, publication:invite.plan.publicationTxHash,
    payment:result.paymentHash, tx:result.txHash, hybrid:result.hybridAddress, amount:result.principalLovelace,
    registryTx:registry.input.txHash, registryIndex:registry.input.outputIndex, expiresAtSlot:result.expiresAtSlot,
  };
  return {tx:result.txHash, unsignedCbor:result.unsignedCbor, fee:result.feeLovelace, proof};
}

export async function eligibility(invite: Invite, payment: string, proof: JoinProof) {
  if (invite.planPolicyId !== proof.policy || invite.plan.publicationTxHash !== proof.publication || payment !== proof.payment) {
    throw new GateChainError('ineligible','Receipt does not match this member and plan');
  }
  const current = await tip();
  const [plan, joined] = await Promise.all([
    livePlan(invite,current),
    transaction(proof.tx).catch(error=>{
      if (error?.code==='pending' && current.slot > proof.expiresAtSlot+120) {
        throw new GateChainError('join-expired','The unsigned preview expired before inclusion');
      }
      throw error;
    }),
  ]);
  if (current.height - joined.block_height < 2) throw new GateChainError('pending','Subscription needs more confirmation');
  if (joined.block_height < plan.published || joined.block_height >= plan.lastOpening ||
      proof.hybrid !== hybridAddress(payment, plan.terms.stake) ||
      BigInt(proof.amount) < BigInt(plan.terms.minimum)) {
    throw new GateChainError('ineligible','Subscription does not match the plan');
  }
  // The server proof commits to the exact body hash, whose reference input was
  // selected from the verified registry at build time. A payment to the same
  // address, another plan, or any later funding cannot satisfy this proof.
  if (!Array.isArray(joined.reference_inputs)) throw new GateChainError('unavailable','Missing transaction reference data');
  if (!joined.reference_inputs.some((input: any)=>input.tx_hash===proof.registryTx && input.tx_index===proof.registryIndex)) {
    throw new GateChainError('ineligible','The confirmed transaction does not reference its certified plan registry');
  }
  if (!Array.isArray(joined.outputs)) throw new GateChainError('unavailable','Incomplete subscription output data');
  const outputs = joined.outputs.filter((out: any) =>
    out.payment_addr?.bech32 === proof.hybrid && String(out.value) === proof.amount && Array.isArray(out.asset_list) && out.asset_list.length === 0);
  if (outputs.length !== 1 || !Number.isSafeInteger(outputs[0].tx_index)) throw new GateChainError('unavailable','Cannot identify the subscription principal output');
  const rows = await createKoiosPreprodReads().utxos([proof.hybrid]);
  const stillLive = rows.get(proof.hybrid)?.some(output =>
    output.input.txHash === proof.tx && output.input.outputIndex === outputs[0].tx_index &&
    output.output.amount.length === 1 && output.output.amount[0].unit === 'lovelace' && output.output.amount[0].quantity === proof.amount);
  if (!stillLive) throw new GateChainError('principal-spent','The original subscription output has been spent');
  const after = await tip();
  if (after.height >= plan.end) throw new GateChainError('ineligible','Plan has ended');
  if (after.height < current.height || after.height - current.height > 3) throw new GateChainError('pending','Preprod index moved during the check');
  return {block: joined.block_height, end:plan.end, principal:proof.amount};
}
