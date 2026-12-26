import {cst} from '@meshsdk/core';
import {walletIdentity} from './evergreen-policy.mjs';
import {createKoiosPreprodReads,assembleWalletWitness} from '../worker-beta/unsigned-preprod.ts';
import {buildWalletPreparation} from './wallet-preparation-builder.mjs';
import {createWalletPreparationLedger} from './wallet-preparation-ledger.mjs';
import {verifyPreparationQuote,verifyPreparationAssembled} from './wallet-preparation-guard.mjs';
import {assertAssembledPreview} from './autopay-assemble-guard.mjs';
export function createWalletPreparationRuntime(fetcher=fetch){
 const reads=createKoiosPreprodReads(fetcher),chain=createWalletPreparationLedger(fetcher);
 const address=raw=>{const owner=walletIdentity(raw);if(!owner)throw Error('wallet-preparation-address');return cst.serializeAddress({pubKeyHash:owner.payment,stakeCredentialHash:owner.stake},0);};
 return {ledger:{...chain,address},build:async(wallet,requiredOrdinary)=>{
   const packet=await buildWalletPreparation({reads,wallet,requiredOrdinary,independentProof:async(refs,owner)=>chain.proof(refs,owner,await chain.tip())});
   const head=await chain.tip(),owner=address(wallet.changeAddress),[protocol,verified]=await Promise.all([chain.protocol(head),chain.proof(packet.summary.inputs,owner,head)]);
   verifyPreparationQuote({quote:packet.summary,wallet,payerAddress:owner,requiredOrdinary,verified,head,protocol});return packet;
 },assemble:assembleWalletWitness,verifyAssembly:async(quote,signedCbor,owner)=>{
   const head=await chain.tip();if(head.slot+20>=quote.expiresAtSlot)throw Error('wallet-preparation-stale');
   return verifyPreparationAssembled({quote,signedCbor,protocol:await chain.protocol(head),assertAssembled:assertAssembledPreview,owner});
 }};
}
