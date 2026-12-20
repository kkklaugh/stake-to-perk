import {KoiosProvider} from '@meshsdk/core';
import {decodePlan,getPlanScripts,stakeAddress} from '../src/subscription.ts';
import {launchGate} from '../src/launch-gate.ts';
import {PreprodHistory} from '../src/snapshot.ts';
import {paymentCredential,verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';

const digest = /^[a-f0-9]{64}$/;
const credential = /^[a-f0-9]{56}$/;
const reply = (data,status=200) => Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const providerForRead = () => {
  const provider = new KoiosProvider('preprod');
  provider._axiosInstance.defaults.adapter = 'fetch';
  provider._axiosInstance.defaults.timeout = 12000;
  return provider;
};

async function readBody(req) {
  const stream = req.body?.getReader();
  if (!stream) throw Error('No request body');
  const chunks = [];
  let length = 0;
  for (;;) {
    const {value,done} = await stream.read();
    if (done) break;
    length += value.byteLength;
    if (length > 16000) { await stream.cancel(); throw Error('Request too large'); }
    chunks.push(Buffer.from(value));
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function registerWallet(input,origin) {
  const {address,nonce,issuedAt,signature} = input;
  if (!/^00[a-f0-9]{112}$/.test(address) || !digest.test(nonce) ||
      !Number.isSafeInteger(issuedAt) || Math.abs(Date.now()-issuedAt) > 120000) return reply({code:'proof'},400);
  const message = Buffer.from(['Dyad Preprod merchant setup (local, no transaction)',origin,address,issuedAt,nonce].join('\n'));
  if (!verifyWalletProof(signature,address,message)) return reply({code:'proof'},403);
  const reward = stakeAddress(address.slice(58));
  const upstream = await fetch('https://preprod.koios.rest/api/v1/account_info',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({_stake_addresses:[reward]}),
    signal:AbortSignal.timeout(8000)
  });
  if (!upstream.ok) throw Error('Preprod unavailable');
  const rows = await upstream.json();
  if (!Array.isArray(rows) || rows.length > 1 || (rows.length && rows[0]?.stake_address !== reward)) throw Error();
  if (rows[0]?.status !== 'registered') return reply({code:'stake-registration'},409);
  return reply({network:'preprod',merchantId:paymentCredential(address)});
}

export async function inspectPlan(input) {
  const {network,plan,planPolicyId} = input;
  if (network !== 'preprod' || (planPolicyId != null && !credential.test(planPolicyId)) ||
      !digest.test(plan?.publicationTxHash ?? '') || !digest.test(plan?.seedUtxo?.txHash ?? '')) {
    return reply({code:'invalid-invite'},400);
  }
  let scripts;
  try {
    scripts = getPlanScripts(plan,'preprod');
    if (planPolicyId && planPolicyId !== scripts.policyId) throw Error();
  } catch { return reply({code:'invalid-invite'},400); }
  const provider = providerForRead();
  const history = new PreprodHistory();
  const [proof,outputs] = await Promise.all([
    launchGate(provider,history,plan,scripts.policyId),provider.fetchUTxOs(plan.publicationTxHash)
  ]);
  const output = outputs.find(({output}) => output.address === scripts.stateAddress &&
    output.amount.some(asset => asset.unit === scripts.unit && asset.quantity === '1'));
  if (!output?.output.plutusData) return reply({code:'publication'},409);
  const {terms} = decodePlan(output.output.plutusData);
  if (['creator','stake','minimum','firstHeight','periodBlocks','periods'].some(key=>terms[key] !== plan.terms[key])) {
    return reply({code:'publication'},409);
  }
  const state = proof.tip >= proof.end ? 'ended' : proof.tip < terms.firstHeight ? 'upcoming' : proof.paused ? 'paused' :
    proof.canJoin && proof.registryChecked ? 'active' : 'closed';
  return reply({network:'preprod',merchantId:terms.creator,policy:scripts.policyId,
    status:state,publicationTxHash:plan.publicationTxHash,publicationBlock:proof.publicationBlock,minimum:terms.minimum});
}

export async function merchantSetup(req,action) {
  const origin = new URL(req.url).origin;
  if (req.method !== 'POST' || req.headers.get('origin') !== origin ||
      req.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({},403);
  let input;
  try { input = await readBody(req); } catch { return reply({code:'invalid'},400); }
  try {
    return await (action === 'register' ? registerWallet(input,origin) : inspectPlan(input));
  } catch { return reply({code:'preprod-unavailable'},503); }
}
