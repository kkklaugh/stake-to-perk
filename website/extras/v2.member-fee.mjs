// Presentation-only member-paid settlement fee model. The independently
// pinned Cardano transaction guard still verifies the actual transaction.
export const memberFeeScheme='dyad-autopay-member-fee-v2';
const cap=1_000_000n,reserve=5_000_000n;
const amount=value=>typeof value==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(value);
export const memberFeeRecord=value=>value?.scheme===memberFeeScheme&&value.feePayer==='member-vault';
export function memberFeeTerms(terms){
  return memberFeeRecord(terms)&&terms.feeBudgetPerCycleLovelace===String(cap)&&terms.reserveLovelace===String(reserve)&&
    terms.minCycles===1&&terms.maxCycles===6&&[300000,2592000000].includes(terms.periodMs);
}
export function memberFeeBudget(terms,love,cycles){
  if(!memberFeeTerms(terms)||!amount(love)||BigInt(love)<=0n||!Number.isSafeInteger(cycles)||cycles<terms.minCycles||cycles>terms.maxCycles)return null;
  const principal=BigInt(love)*BigInt(cycles),feeBudget=cap*BigInt(cycles);
  return {paymentPrincipalLovelace:String(principal),feeBudgetLovelace:String(feeBudget),reserveLovelace:String(reserve),
    depositLovelace:String(principal+feeBudget+reserve)};
}
export function validMemberFeeOpenQuote(terms,quote,input){
  const calculated=memberFeeBudget(terms,input.lovelace,input.cycles);
  return Boolean(calculated&&memberFeeRecord(quote)&&quote.lovelace===input.lovelace&&quote.cycles===input.cycles&&
    Object.entries(calculated).every(([key,value])=>quote[key]===value));
}
export function validMemberFeeCancelQuote(quote){
  return memberFeeRecord(quote)&&quote.reserveLovelace===String(reserve)&&
    [quote.remainingLovelace,quote.feeRemainingLovelace,quote.refundLovelace].every(amount)&&
    BigInt(quote.refundLovelace)===BigInt(quote.remainingLovelace)+BigInt(quote.feeRemainingLovelace)+reserve;
}
export function memberFeePosition(position){
  if(!memberFeeRecord(position)||position.recoveryReceipt?.scheme!==memberFeeScheme)return null;
  for(const key of ['remainingLovelace','feeRemainingLovelace','networkFeePaidLovelace','refundableLovelace']){
    if(!amount(position[key]))return null;
  }
  if(position.reserveLovelace!==String(reserve))return null;
  const positiveRefund=BigInt(position.refundableLovelace)>0n;
  if(positiveRefund&&BigInt(position.refundableLovelace)!==BigInt(position.remainingLovelace)+BigInt(position.feeRemainingLovelace)+reserve)return null;
  return {unusedPrincipal:position.remainingLovelace,unusedFee:position.feeRemainingLovelace,
    networkFeePaid:position.networkFeePaidLovelace,refundable:position.refundableLovelace};
}
