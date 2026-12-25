import assert from 'node:assert/strict';
import {assertAutopayWalletCosts,maxNetworkFee,maxCollateralRisk} from '../.work/off-chain/scripts/autopay-chain.mjs';

const a='11'.repeat(32),b='22'.repeat(32);
const address='test-payer';
const ref=(hash,index=0n)=>({transactionId:()=>hash,index:()=>index});
const utxo=(coin=5_500_000n,recipient=address,multiasset=undefined)=>({
  toCore:()=>({address:recipient}),amount:()=>({coin:()=>coin,multiasset:()=>multiasset})
});
const args={collateralInputLovelace:6_000_000n,expectedCollateralRef:b+'#0',
  returnAddress:address,collateralPercent:150};
const body=({fee=300_000n,risk=500_000n,returned=utxo(),inputs=[ref(a)],collaterals=[ref(b)]}={})=>({
  fee:()=>fee,totalCollateral:()=>risk,collateralReturn:()=>returned,
  inputs:()=>({values:()=>inputs}),collateral:()=>({values:()=>collaterals})
});
const cost=assertAutopayWalletCosts(body(),args);
assert.deepEqual(cost,{feeLovelace:'300000',collateralAtRiskLovelace:'500000',
  collateralReturnLovelace:'5500000',collateralReturnAddress:address,collateralInputLovelace:'6000000'});

const bad=(
  changes={},optionChanges={}
)=>assert.throws(()=>assertAutopayWalletCosts(body(changes),{...args,...optionChanges}),
  error=>error.code==='autopay-fee-budget');
bad({fee:0n});
bad({fee:maxNetworkFee+1n});
bad({risk:maxCollateralRisk+1n,returned:utxo(3_999_999n)});
bad({risk:null});
bad({returned:null});
bad({returned:utxo(5_500_000n,'attacker')});
bad({returned:utxo(5_000_000n)});
bad({returned:utxo(5_500_000n,address,new Map([['asset',1n]]))});
bad({collaterals:[]});
bad({collaterals:[ref(a),ref(b)]});
bad({collaterals:[ref(a)]});
bad({collaterals:[ref(b,1n)]});
bad({inputs:[ref(a),ref(b)]});
bad({risk:449_999n,returned:utxo(5_550_001n)});
bad({risk:0n,returned:utxo(6_000_000n)});
bad({},{collateralInputLovelace:4_999_999n});
bad({},{collateralPercent:0});
bad({},{collateralPercent:150.5});
assert.equal(assertAutopayWalletCosts(body({fee:1_000_000n,risk:2_000_000n,
  returned:utxo(4_000_000n)}),args).collateralAtRiskLovelace,'2000000');
console.log('Autopay member fee and collateral safety: caps, exact return, separate input and protocol collateral floor passed.');
