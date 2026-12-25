// Explicit new policy generation. Never silently reinitialize a legacy journal.
export const keeperGeneration='member-fee-v1';
export const normalPolicy='314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b';
export const normalPeriodMs=2_592_000_000;
export const memberFeeScheme='dyad-autopay-member-fee-v2';
export const feePayer='member-vault';
export const feeBudgetPerCycleLovelace='1000000';
export const publicHealthKey='dyad:keeper:public:member-fee-v1:health:v1';
const namespacePattern=/^[a-f0-9]{32}$/;
export const journalPathPattern=/^dyad-private-keeper\/member-fee-v1\/(?:public|staging-normal)\/[a-f0-9]{32}\/journal-v1\.json$/;
export const publicJournalPattern=/^dyad-private-keeper\/member-fee-v1\/public\/[a-f0-9]{32}\/journal-v1\.json$/;
export function keeperJournalPath(mode,namespace){
 if(!['public','staging-normal'].includes(mode)||!namespacePattern.test(namespace??''))throw Error('keeper-journal-scope');
 return `dyad-private-keeper/${keeperGeneration}/${mode}/${namespace}/journal-v1.json`;
}
