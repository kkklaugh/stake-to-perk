// Independent authenticated read, never trust matching parent quote+intent.
import {validTierLovelace} from '../../../core/scripts/evergreen-policy.mjs';
const require=x=>{if(!x)throw Error('unverified-pay-terms');};
export async function nativePayTerms(intent,fetcher=fetch){
 require(intent.action==='mandate'&&/^[a-f0-9]{32}$/.test(intent.shop)&&['sPlus','sPro','sUltra'].includes(intent.tier)&&/^00[a-f0-9]{112}$/.test(intent.recipientAddress)&&validTierLovelace(intent.lovelace));
 const r=await fetcher('/api/native-wallet/stp-terms',{cache:'no-store',credentials:'same-origin',redirect:'error',signal:AbortSignal.timeout(10000)});
 require(r.ok);const data=await r.json();require(Array.isArray(data.listings)&&data.listings.length<=80);
 const matches=data.listings.filter(x=>x.id===intent.shop);require(matches.length===1);
 const merchant=matches[0],offers=merchant.payOffers;
 require(typeof merchant.name==='string'&&merchant.name.length>0&&merchant.name.length<=120&&!/[\p{Cc}\p{Cf}]/u.test(merchant.name)&&merchant.stakeRecipientAddress===intent.recipientAddress&&Array.isArray(offers)&&offers.length<=3);
 const selected=offers.filter(x=>x.id===intent.tier&&x.enabled===true);require(selected.length===1);
 const offer=selected[0];require(offer.recipientAddress===intent.recipientAddress&&offer.lovelace===intent.lovelace&&offer.paymentDays===30);
 return {id:merchant.id,name:merchant.name,tier:offer.id,recipientAddress:offer.recipientAddress,lovelace:offer.lovelace};
}
