// Candidate bundle entrypoint; only used after full UI/backend integration review.
import {createWalletPreparationLedger} from './wallet-preparation-ledger.mjs';
import {verifyPreparationQuote,verifyPreparationAssembled} from './wallet-preparation-guard.mjs';
import {assertAssembledPreview} from './autopay-assemble-guard.mjs';
export function createPreparationBrowserGuard({fetcher=fetch,now=Date.now,payerAddress}={}){
 const ledger=createWalletPreparationLedger(fetcher,now),ready=()=>typeof payerAddress==='function';
 async function assertQuote(quote,wallet,requiredOrdinary){
  if(!ready()||!/^00[0-9a-f]{112}$/.test(wallet?.changeAddress??''))throw Error('wallet-preparation-address');
  const owner=payerAddress(wallet.changeAddress),head=await ledger.tip();
  const [protocol,verified]=await Promise.all([ledger.protocol(head),ledger.proof(quote.inputs,owner,head)]);
  return verifyPreparationQuote({quote,wallet,payerAddress:owner,requiredOrdinary:BigInt(requiredOrdinary),verified,head,protocol});
 }
 async function assertAssembled(quote,signedCbor,owner){
  const head=await ledger.tip();
  if(head.slot+20>=quote.expiresAtSlot)throw Error('wallet-preparation-stale');
  const protocol=await ledger.protocol(head);
  return verifyPreparationAssembled({quote,signedCbor,protocol,assertAssembled:assertAssembledPreview,owner});
 }
 async function confirm(receipt,owner){if(!ready()||!/^00[0-9a-f]{112}$/.test(owner)||receipt.owner!==owner)throw Error('wallet-preparation-address');return ledger.confirm(receipt,payerAddress(owner));}
 return {ready,assertQuote,assertAssembled,confirm};
}
