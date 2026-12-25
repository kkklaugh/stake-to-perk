import {fileURLToPath} from 'node:url';
import {assertRecoveryBody,createPreprodLedger} from './preprod.mjs';
import {periodNormal,periodTest,reserve,scheme,memberFeeScheme} from '../.work/off-chain/scripts/autopay-chain.mjs';
import {walletIdentity} from '../core/scripts/evergreen-policy.mjs';

const hexId=/^[a-f0-9]{64}$/;
const isId=value=>typeof value==='string'&&hexId.test(value);

export function createRecovery(receipt,{fetcher=fetch,now=Date.now}={}) {
  if (receipt?.version!==1||![scheme,memberFeeScheme].includes(receipt.scheme)||receipt.network!=='preprod' ||
      ![periodTest,periodNormal].includes(receipt.periodMs)||!isId(receipt.openTxHash)||!isId(receipt.vaultId))
    throw Error('recovery-receipt');
  const {chain}=createPreprodLedger({period:receipt.periodMs,version:receipt.scheme,fetcher,now});
  if (receipt.policy!==chain.terms.policy || receipt.scriptAddress!==chain.terms.scriptAddress) throw Error('recovery-policy');
  // Keep only the versioned, publicly verifiable fields.
  const {vaultId,openTxHash}=receipt;

  async function locate() {
    const head=await chain.clock();
    const {entries,latest}=await chain.observe(vaultId,head);
    if (entries[0]?.txHash!==openTxHash||!entries[0].confirmed) throw Error('recovery-opening');
    if (latest.closed) throw Error(latest.confirmed?'recovery-closed':'recovery-pending');
    if (!latest.confirmed || !latest.utxo) throw Error('recovery-pending');
    return {head,latest};
  }

  async function quote(wallet) {
    const member=walletIdentity(wallet?.changeAddress);
    if (wallet?.networkId!==0||!member) throw Error('recovery-wallet');
    const {head,latest}=await locate();
    if (member.payment!==latest.state.member) throw Error('recovery-holder');
    const {preview,summary}=await chain.quote('cancel',{wallet,vaultId,latest,head});
    const packet={version:1,fromTx:latest.txHash,openTxHash,vaultId,preview,summary};
    const state=latest.state;
    assertRecoveryBody(packet,latest,chain.terms.policy,reserve+BigInt(state.cycles-state.paid)*BigInt(state.amount)+BigInt(state.feeRemaining??0));
    return packet;
  }

  async function assemble(packet,witness) {
    if (packet?.version!==1||packet.vaultId!==vaultId||packet.openTxHash!==openTxHash||!isId(packet.fromTx)||
        packet.preview?.network!=='preprod'||!isId(packet.preview.txHash)) throw Error('recovery-preview');
    const {head,latest}=await locate();
    if (latest.txHash!==packet.fromTx||!Number.isSafeInteger(packet.preview.expiresAtSlot)||
        head.slot>=packet.preview.expiresAtSlot) throw Error('recovery-preview-expired');
    const state=latest.state;
    assertRecoveryBody(packet,latest,chain.terms.policy,reserve+BigInt(state.cycles-state.paid)*BigInt(state.amount)+BigInt(state.feeRemaining??0));
    // An original wallet witness must match the exact previously quoted body.
    // The supported CLI never requests or imports a key for the member.
    return chain.assemble(packet.preview,witness);
  }

  return {quote,assemble};
}

async function cli() {
  if (process.env.VERCEL_ENV==='production') throw Error('recovery-network');
  let input='';
  for await (const chunk of process.stdin) {
    input+=chunk.toString('utf8');
    if (input.length>400_000) throw Error('recovery-input');
  }
  const {receipt,wallet,packet,witness}=JSON.parse(input);
  const recovery=createRecovery(receipt);
  const operation=process.argv[2];
  const result=operation==='quote'?await recovery.quote(wallet):
    operation==='assemble'?await recovery.assemble(packet,witness):null;
  if (!result) throw Error('recovery-command');
  process.stdout.write(JSON.stringify(result)+'\n');
}

if (process.argv[1]===fileURLToPath(import.meta.url)) {
  try {await cli();}
  catch(error) {
    const code=error.code??error.message;
    process.stderr.write(/^(?:recovery-[a-z-]{3,40}|autopay-collateral|no-funds|unverified-wallet|witness-(?:format|incomplete|mismatch))$/.test(code)?
      code+'\n':'recovery-unavailable\n');
    process.exitCode=1;
  }
}
