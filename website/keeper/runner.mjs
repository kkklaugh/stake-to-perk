const hexId=/^[a-f0-9]{64}$/;
const maxAttempts=3;
const dailyCap=8;
const slotMargin=120;
const chargeValiditySlots=120;
const prePersistMargin=50;
const preSendMargin=15;
const safeTime=number=>Number.isSafeInteger(number)&&number>=0;
const id=value=>typeof value==='string'&&hexId.test(value);
const positiveAmount=value=>typeof value==='string'&&/^[1-9][0-9]{0,15}$/.test(value);
const validHashBytes=value=>typeof value==='string'&&/^[a-f0-9]{2,32768}$/.test(value)&&value.length%2===0;

export function validateJournal(journal) {
  const {pending,attempted,version,cursor}=journal;
  if (version!==1 || (cursor!==null && !id(cursor)) || !Array.isArray(attempted) || attempted.length>dailyCap ||
      !attempted.every(safeTime)) throw Error('keeper-journal');
  if (pending!==null && (!pending || ![pending.vaultId,pending.openTxHash,pending.fromTx,pending.txHash].every(id) ||
      !validHashBytes(pending.signedCbor) || !safeTime(pending.validUntil) || !safeTime(pending.retryAt) ||
      !safeTime(pending.attempts) || pending.attempts>maxAttempts || !positiveAmount(pending.feeLovelace))) throw Error('keeper-journal');
  return journal;
}

export const initialJournal=()=>({version:1,pending:null,attempted:[],cursor:null});

export function checkPage(page,policy,after,periodMs=300_000) {
  if (page.network!=='preprod' || ![300_000,2_592_000_000].includes(periodMs)||page.periodMs!==periodMs || page.policy!==policy ||
      !Array.isArray(page.vaults) || page.vaults.length>8 ||
      page.vaults.some((entry,i)=>!id(entry?.vaultId)||!id(entry.openTxHash)||!safeTime(entry.expiresAtSlot)||
        entry.vaultId<=(page.vaults[i-1]?.vaultId??after??'')) ||
      (page.next!==null && (!id(page.next) || page.next!==page.vaults.at(-1)?.vaultId || page.vaults.length!==8))) throw Error('keeper-directory');
  return page;
}

function indexedOpen(history,row) {
  if (!history.latest) return false;
  if (history.entries[0]?.txHash!==row.openTxHash || !history.entries[0]?.confirmed) return false;
  return true;
}

export async function runCycle({chain,readDirectory,journal,save,prepare,submit,emit,allowSubmit,now=Date.now}) {
  const head=await chain.clock();
  let current=validateJournal(journal);
  const started=now();
  const currentSlot=()=>{const local=chain.wallSlot();if(!safeTime(local))throw Error('keeper-clock');return Math.max(head.slot,local);};
  if (current.attempted.some(time=>time>started+5000)) throw Error('keeper-clock');
  const advance=async updates=>{
    current={...current,...updates};
    await save(validateJournal(current));
  };

  if (current.pending) {
    const pending=current.pending;
    const history=await chain.observe(pending.vaultId,head);
    const prior=history.entries.find(entry=>entry.txHash===pending.fromTx);
    const confirmed=history.entries.find(entry=>entry.txHash===pending.txHash);
    if (!indexedOpen(history,pending) || !prior?.confirmed) throw Error('keeper-index');
    if (confirmed) {
      if (!confirmed.payment) throw Error('keeper-index');
      if (!confirmed.confirmed) return 'awaiting-confirmation';
      const merchant=confirmed.state.merchant;
      if (confirmed.state.paid!==prior.state.paid+1 || confirmed.state.amount!==prior.state.amount ||
          merchant.payment!==prior.state.merchant.payment || merchant.stake!==prior.state.merchant.stake) throw Error('keeper-index');
      if(chain.terms.scheme==='dyad-autopay-member-fee-v2'){
        const decimal=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,19})$/.test(v);
        if(!decimal(prior.state.feeRemaining)||!decimal(confirmed.state.feeRemaining)||!positiveAmount(confirmed.networkFee)||confirmed.networkFee!==pending.feeLovelace||BigInt(confirmed.networkFee)>1_000_000n||BigInt(prior.state.feeRemaining)-BigInt(confirmed.state.feeRemaining)!==BigInt(confirmed.networkFee))throw Error('keeper-member-fee-proof');
      }
      await advance({pending:null});
      emit('confirmed',{vaultId:pending.vaultId,txHash:pending.txHash,block:confirmed.block,feeLovelace:pending.feeLovelace});
      return 'confirmed';
    }
    if (history.latest.txHash!==pending.fromTx) {
      if (!history.latest.confirmed) return 'awaiting-confirmation';
      await advance({pending:null});
      emit('superseded',{vaultId:pending.vaultId,txHash:pending.txHash});
      return 'superseded';
    }
    if (head.slot>=pending.validUntil+slotMargin) {
      // An absent asset event is not proof that this signed transaction was absent.
      // If the independent tx lookup is nonempty/unavailable, preserve pending.
      if(!history.latest.confirmed||!history.latest.utxo)throw Error('keeper-index');
      await Promise.all([chain.verifyAbsent(pending.txHash),chain.verifyUnspent(history.latest)]);
      await advance({pending:null});
      emit('expired-unconfirmed',{vaultId:pending.vaultId,txHash:pending.txHash});
      return 'expired-unconfirmed';
    }
    if (currentSlot()+preSendMargin>=pending.validUntil || now()<pending.retryAt || pending.attempts>=maxAttempts ||
        !allowSubmit()) return 'awaiting-confirmation';
    return send(pending);
  }

  const attempted=current.attempted.filter(t=>t>started-86_400_000);
  if (attempted.length>=dailyCap && allowSubmit()) return 'daily-budget';
  const page=checkPage(await readDirectory(current.cursor),chain.terms.policy,current.cursor,chain.terms.periodMs);
  for (let i=0;i<page.vaults.length;i++) {
    const row=page.vaults[i];
    const proof=await chain.observe(row.vaultId,head);
    if (!indexedOpen(proof,row) || !proof.latest.confirmed || !proof.latest.utxo) continue;
    const {latest}=proof;
    if (latest.state.paid>=latest.state.cycles || head.now<latest.state.nextDue ||
        head.now+prePersistMargin*1000>=latest.state.expiresAt) continue;
    const cursor=i===page.vaults.length-1?page.next:row.vaultId;
    if (!allowSubmit()) {
      emit('due',{vaultId:row.vaultId,nextDue:latest.state.nextDue});
      continue;
    }
    const signed=await prepare(row,latest,head);
    if (!allowSubmit()) return 'permission-ended';
    if(!safeTime(signed.validFromSlot)||!safeTime(signed.validUntil)||signed.validFromSlot<head.slot||
       signed.validUntil<=signed.validFromSlot||signed.validUntil-signed.validFromSlot>chargeValiditySlots||
       signed.txHash===latest.txHash||signed.txHash===row.openTxHash)throw Error('keeper-quote');
    // Never journal an already unusable freshly prepared quote. After this point
    // only the exact persisted bytes may be retried or reconciled.
    if(signed.validUntil<=currentSlot()+prePersistMargin)return 'quote-stale';
    const pending={vaultId:row.vaultId,openTxHash:row.openTxHash,fromTx:latest.txHash,
      txHash:signed.txHash,signedCbor:signed.signedCbor,validUntil:signed.validUntil,
      feeLovelace:signed.feeLovelace,attempts:0,retryAt:0};
    await advance({cursor,pending,attempted:[...attempted,started]});
    return send(pending);
  }
  await advance({cursor:page.next,attempted});
  return 'scanned';

  async function send(pending) {
    // Save the same signed bytes and retry count before any network send.
    if (!allowSubmit()) return 'permission-ended';
    if(currentSlot()+preSendMargin>=pending.validUntil)return 'awaiting-confirmation';
    const next={...pending,attempts:pending.attempts+1,retryAt:now()+25_000};
    await advance({pending:next});
    if (!allowSubmit()) return 'permission-ended';
    if(currentSlot()+preSendMargin>=pending.validUntil)return 'awaiting-confirmation';
    let accepted=false;
    try { accepted=(await submit(pending.signedCbor,pending.txHash))===pending.txHash; }
    catch { /* A timeout or rejection does not prove the transaction is absent. */ }
    emit(accepted?'submitted':'submission-uncertain',{vaultId:pending.vaultId,txHash:pending.txHash,attempt:next.attempts});
    return accepted?'submitted':'submission-uncertain';
  }
}
