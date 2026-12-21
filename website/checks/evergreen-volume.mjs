import assert from 'node:assert/strict';
import {evergreenStartBlock,evergreenVolumeFromTransactions} from '../core/scripts/evergreen-volume-core.mjs';
const owner={payment:'11'.repeat(28),stake:'22'.repeat(28)},other={payment:'33'.repeat(28),stake:'44'.repeat(28)};
const payer='55'.repeat(28);
const helpers={hybridAddress:(p,s)=>'hybrid:'+p+':'+s,stakeAddress:s=>'stake:'+s,paymentAt:a=>a?.startsWith('pay:')?a.slice(4):null};
const join=(id,tier,merchant=owner,amount={sPlus:'10000000',sPro:'50000000',sUltra:'200000000'}[tier])=>{
 const hash=id.repeat(64);
 return {tx_hash:hash,block_height:evergreenStartBlock+10,metadata:{674:{msg:['dyad-evergreen-v1','preprod',merchant.payment,merchant.stake,tier]}},
  inputs:[{payment_addr:{bech32:'pay:'+payer},stake_addr:'stake:'+'66'.repeat(28)}],
  outputs:[{tx_hash:hash,tx_index:0,payment_addr:{bech32:helpers.hybridAddress(payer,merchant.stake)},value:amount,asset_list:[],is_spent:true}]};
};
const p=join('1','sPlus'),q=join('2','sPro'),r=join('3','sUltra',other);
const f=join('4','sUltra',owner,'1'), unregistered=join('5','sPlus',{payment:'77'.repeat(28),stake:'88'.repeat(28)});
const self=join('6','sUltra');self.inputs[0].payment_addr.bech32='pay:'+owner.payment;
const replay=join('7','sUltra');replay.inputs[0].stake_addr=helpers.stakeAddress(owner.stake);
const pending=join('8','sUltra');pending.block_height=evergreenStartBlock+19;
const v1=join('9','sUltra');v1.metadata={};
const minted=join('a','sPro');minted.assets_minted=[{}];
assert.deepEqual(evergreenVolumeFromTransactions([p,p,q,r,f,unregistered,self,replay,pending,v1,minted],[owner,other],helpers,evergreenStartBlock+20),{lovelace:'260000000',count:3});
assert.deepEqual(evergreenVolumeFromTransactions([],[],helpers,evergreenStartBlock+20),{lovelace:'0',count:0});
console.log('V2 cumulative volume fixtures: spent joins, duplicate receipts, two merchants, malicious markers, self/recycled positions, pending and V1 exclusion passed.');
