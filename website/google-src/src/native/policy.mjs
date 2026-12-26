import {Buffer} from 'buffer';
import {Serialization,Cardano} from '@cardano-sdk/core';
import {nativePin} from './pins.mjs';
import {assertAssembledPreview} from '../../../core/scripts/autopay-assemble-guard.mjs';
import {assertPinnedPayWalletV3Terms,assertPayWalletV3Quote} from '../../../core/scripts/pay-wallet-v3-guard.mjs';
import {makeIndependentV3Guard} from '../../../extras/v2.pay-wallet-ledger.mjs';
import {nativePayTerms} from './pay-reads.mjs';
import {createPreparationBrowserGuard} from '../../../core/scripts/wallet-preparation-browser.mjs';
const payerAddress=address=>Cardano.Address.fromBytes(address).toBech32();
const check=x=>{if(!x)throw Error('unsupported-wallet-operation');};
const money=n=>String(n/1000000n)+'.'+String(n%1000000n).padStart(6,'0')+' tADA';
const summary=({cbor,verified})=>{
 const tx=Serialization.Transaction.fromCbor(cbor),body=tx.body();
 return {operation:verified,network:'Cardano Preprod',fee:money(body.fee()),outputs:body.outputs().map(x=>({address:x.toCore().address,coin:money(x.amount().coin()),assets:x.amount().multiasset()?.size??0})),collateral:body.totalCollateral()===undefined?null:money(body.totalCollateral()),hash:tx.getId()};
};
export function nativePolicy({fetcher=fetch,now=Date.now,stp=null}={}){
 const parent=nativePin.parent;
 const guard=makeIndependentV3Guard({fetcher,payerAddress,origin:()=>parent,assertAssembled:assertAssembledPreview,
  load:async()=>({assertPinnedPayWalletV3Terms:t=>assertPinnedPayWalletV3Terms(t,parent),assertPayWalletV3Quote:q=>assertPayWalletV3Quote(q,parent)})});
 const prep=createPreparationBrowserGuard({fetcher,now,payerAddress});
 return {
  async transaction({cbor,hash,address,snapshot,intentEnvelope:e}){
   check(snapshot.verifiedPreprod===true&&snapshot.network==='preprod'&&snapshot.address===address&&e&&typeof e==='object');
   const wallet={networkId:0,changeAddress:address,utxos:snapshot.utxos};
   if(e.kind==='pay-wallet-v3'){
    check(e.quote?.unsignedCbor===cbor&&e.quote.txHash===hash&&e.intent?.action===e.quote.action);
    check(await guard.init());check(await guard.assertQuote(e.quote,e.terms,e.intent,wallet,e.state));
    const merchant=e.intent.action==='mandate'?await nativePayTerms(e.intent,fetcher):null;
    return {hash,stakeApproved:false,display:{...summary({cbor,verified:'Pay Smart Wallet · '+e.intent.action}),walletId:e.quote.walletId,merchant:merchant?.name??e.intent.shop??null,shop:merchant?.id??null,tier:merchant?.tier??e.intent.tier??null,recipient:merchant?payerAddress(merchant.recipientAddress):null,amountLovelace:merchant?.lovelace??null,cycle:e.intent.action==='mandate'?'30 days until cancelled':null}};
   }
   if(e.kind==='wallet-preparation'){
    check(e.quote?.unsignedCbor===cbor&&e.quote.txHash===hash&&typeof e.requiredOrdinary==='string');
    check(await prep.assertQuote(e.quote,wallet,e.requiredOrdinary));
    return {hash,stakeApproved:false,display:summary({cbor,verified:'Prepare independent collateral (self-transfer)'})};
   }
   if(e.kind==='stake-to-perk'&&stp){const result=await stp({cbor,hash,address,snapshot,intentEnvelope:e});check(result?.hash===hash);return result;}
   throw Error('unsupported-wallet-operation');
  },
  async message({address,payload}){
   if(typeof payload!=='string'||payload.length>3000||!/^(?:[a-f0-9]{2})+$/.test(payload))return false;
   const bytes=Buffer.from(payload,'hex'),message=bytes.toString('utf8');
   if(!Buffer.from(message).equals(bytes)||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(message))return false;
   const lines=message.split('\n'),[version,network,op,origin,owner,nonce,expiry]=lines;
   if(version!=='Dyad dyad-evergreen-v1'||network!=='preprod'||!['register','publish','unlist','profile','access','pay-access','pay-portfolio'].includes(op)||origin!==parent||owner!==address||!/^[a-zA-Z0-9_-]{22}$/.test(nonce)||!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=now()||Date.parse(expiry)>now()+100000)return false;
   if(op==='pay-portfolio'&&(lines.length!==8||lines[7]!=='Read my Pay memberships and my merchant Pay totals (no transaction, revocable, up to 8 hours)'))return false;
   return true;
  }
 };
}
