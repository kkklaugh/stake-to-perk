// Only used by an independently gated wallet-preparation pilot; not a payment.
// Input coins MUST be verified current pure key-address Preprod outputs.
export const collateralCoin=5000000n,splitFeeCap=1000000n;
const coin=v=>typeof v==='bigint'&&v>0n;
export const refKey=r=>r.txHash+'#'+r.outputIndex;
export function preparationPlan(verified,requiredOrdinary,minimumChange){
 if(!Array.isArray(verified)||verified.length>32||!coin(requiredOrdinary)||!coin(minimumChange)||
    verified.some(r=>!r||!(/^[a-f0-9]{64}$/.test(r.txHash))||!Number.isSafeInteger(r.outputIndex)||r.outputIndex<0||r.outputIndex>65535||!coin(r.coin))||
    new Set(verified.map(refKey)).size!==verified.length)throw Error('wallet-inputs');
 // Preserve the same collateral-selection semantics as Pay. Never split if
 // it already has usable collateral and enough ordinary funds.
 const sorted=[...verified].sort((a,b)=>a.coin>b.coin?-1:a.coin<b.coin?1:refKey(a).localeCompare(refKey(b)));
 const total=sorted.reduce((s,r)=>s+r.coin,0n),coll=sorted.findLast(r=>r.coin>=collateralCoin);
 if(coll&&sorted.length>=2&&total-coll.coin>=requiredOrdinary)return {state:'ready'};
 const minimum=requiredOrdinary>minimumChange?requiredOrdinary:minimumChange;
 // Reserve a conservative upper bound for this *separate* fee. A real
 // builder quote, not this budget, determines the exact charged fee.
 if(total<collateralCoin+minimum+splitFeeCap)return {state:'insufficient'};
 return {state:'prepare',inputs:sorted,minimumOrdinary:minimum,total};
}
