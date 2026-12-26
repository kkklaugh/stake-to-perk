import assert from 'node:assert/strict';
import {classifyAutopayFunding} from '../core/scripts/autopay-funding.mjs';
const opts={depositLovelace:96000000n,collateralLovelace:5000000n};
assert.equal(classifyAutopayFunding([99000000n],opts),'autopay-funding-shortfall');
assert.equal(classifyAutopayFunding([101000000n],opts),'autopay-collateral');
assert.equal(classifyAutopayFunding([98000000n,3000000n],opts),'autopay-collateral'); // total enough but only eligible collateral consumes the payment output
assert.equal(classifyAutopayFunding([100000000n,5000000n],opts),null);
assert.equal(classifyAutopayFunding([4900000n,4900000n],{collateralLovelace:5000000n}),'autopay-collateral');
assert.equal(classifyAutopayFunding([5000000n],{collateralLovelace:5000000n,collateralOnly:true}),null);
assert.equal(classifyAutopayFunding([5000000n],{collateralLovelace:5000000n}),'autopay-collateral');
assert.equal(classifyAutopayFunding([],opts),'autopay-funding-shortfall');
console.log('Read-only funding lower bound; no change to collateral, quote builder or fee checks.');
