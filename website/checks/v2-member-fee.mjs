import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {memberFeeScheme,memberFeeTerms,memberFeeRecord,memberFeeBudget,validMemberFeeOpenQuote,validMemberFeeCancelQuote,memberFeePosition} from '../extras/v2.member-fee.mjs';
const terms={scheme:memberFeeScheme,feePayer:'member-vault',feeBudgetPerCycleLovelace:'1000000',reserveLovelace:'5000000',
  periodMs:2592000000,minCycles:1,maxCycles:6,enrollmentOpen:true};
const input={lovelace:'3000000',cycles:3};
const budget={paymentPrincipalLovelace:'9000000',feeBudgetLovelace:'3000000',reserveLovelace:'5000000',depositLovelace:'17000000'};
assert.equal(memberFeeTerms(terms),true);
assert.deepEqual(memberFeeBudget(terms,input.lovelace,input.cycles),budget);
assert.equal(memberFeeBudget(terms,'3000000',1).depositLovelace,'9000000');
assert.equal(memberFeeBudget(terms,'3000000',6).depositLovelace,'29000000');
for(const bad of [{scheme:'dyad-autopay-v1'},{...terms,scheme:'dyad-autopay-v1'},{...terms,feePayer:'keeper'},{...terms,feeBudgetPerCycleLovelace:'999999'},
  {...terms,reserveLovelace:'0'},{...terms,maxCycles:7},{...terms,periodMs:600000}])assert.equal(memberFeeBudget(bad,'3000000',1),null);
for(const [price,count] of [['bad',3],['-1',3],['0',3],['3000000',0],['3000000',7],['3000000',1.5]])assert.equal(memberFeeBudget(terms,price,count),null);
const quote={...terms,...input,...budget,feeLovelace:'200000'};
assert.equal(validMemberFeeOpenQuote(terms,quote,input),true);
for(const bad of [{...quote,depositLovelace:'14000000'},{...quote,feeBudgetLovelace:'0'},{...quote,paymentPrincipalLovelace:'8000000'},
 {...quote,feePayer:'merchant'},{...quote,scheme:'dyad-autopay-v1'}])assert.equal(validMemberFeeOpenQuote(terms,bad,input),false);
const cancel={...terms,remainingLovelace:'6000000',feeRemainingLovelace:'2700000',refundLovelace:'13700000',feeLovelace:'220000'};
assert.equal(validMemberFeeCancelQuote(cancel),true);
assert.equal(validMemberFeeCancelQuote({...cancel,refundLovelace:'13480000'}),false); // cancellation fee is separate
assert.equal(validMemberFeeCancelQuote({...cancel,scheme:'dyad-autopay-v1'}),false);
const active={...terms,remainingLovelace:'6000000',feeRemainingLovelace:'2700000',networkFeePaidLovelace:'300000',refundableLovelace:'13700000',
 recoveryReceipt:{scheme:memberFeeScheme}};
assert.deepEqual(memberFeePosition(active),{unusedPrincipal:'6000000',unusedFee:'2700000',networkFeePaid:'300000',refundable:'13700000'});
assert.deepEqual(memberFeePosition({...active,remainingLovelace:'0',feeRemainingLovelace:'0',refundableLovelace:'0'}),{unusedPrincipal:'0',unusedFee:'0',networkFeePaid:'300000',refundable:'0'});
assert.equal(memberFeePosition({...active,scheme:'dyad-autopay-v1'}),null);
assert.equal(memberFeePosition({...active,recoveryReceipt:{scheme:'dyad-autopay-v1'}}),null);
assert.equal(memberFeePosition({...active,networkFeePaidLovelace:undefined}),null);
assert.equal(memberFeePosition({...active,refundableLovelace:'13000000'}),null);
assert.equal(memberFeeRecord({scheme:memberFeeScheme,feePayer:'keeper'}),false);
const html=readFileSync(new URL('../extras/v2.html',import.meta.url),'utf8');
for(const id of ['pay-budget-fees','pay-budget-total','pay-budget-deposit','review-auto-fee-budget','review-auto-principal','review-fee-label']){
 assert.equal((html.match(new RegExp('id="'+id+'"','g'))??[]).length,1);
}
const module=readFileSync(new URL('../extras/v2.mjs',import.meta.url),'utf8');
assert.match(module,/assertPinnedAutopayTerms\(terms\)/);
assert.match(module,/if\(input\.action==='pay'\|\|input\.action==='autopay-open'/);
assert.match(module,/validMemberFeeOpenQuote\(autopayConfig,result,input\)/);
assert.match(module,/memberFeeTerms\(terms\)&&terms\.enrollmentOpen===true/);
assert.doesNotMatch(module,/action:mode==='pay'\?'pay':'join'/);
console.log('Member-fee UI: exact principal/fee reserve/ledger reserve, wallet fee separate, confirmed fee only, legacy denial, invalid cap and quote fail-closed, markup checks (fixture).');
