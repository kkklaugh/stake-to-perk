// Synthetic exact browser chain adapter regression. No external requests.
import assert from 'node:assert/strict';
import {createNativeChainFetcher} from './chain-fetcher.mjs';
import {nativePreprodChain} from './chain.mjs';
import {WalletSession} from '../../../client/wallet.mjs';
const address='00'+'11'.repeat(56),credentialId='A'.repeat(43),verificationVersion='B'.repeat(43);
let denied=false,authorization={address,credentialId,verificationVersion};const requests=[];
const fetcher=async(url,opts)=>{
 requests.push({url,opts});
 if(denied)return Response.json({code:'native-chain-read-unavailable'},{status:503});
 if(url==='/api/native-wallet/stp-terms')return Response.json({listings:[]});
 assert.equal(url,'/api/native-wallet/chain-read');
 assert.equal(opts.method,'POST');assert.equal(opts.credentials,'same-origin');assert.equal(opts.redirect,'error');
 assert.deepEqual(opts.headers,{'content-type':'application/json'});
 const input=JSON.parse(opts.body);
 assert.deepEqual(Object.keys(input).sort(),['address','body','credentialId','path','verificationVersion']);
 assert.equal(input.address,address);assert.equal(input.credentialId,credentialId);assert.equal(input.verificationVersion,verificationVersion);
 if(input.path==='genesis'){assert.equal(input.body,null);return Response.json([{networkmagic:'1',networkid:'Testnet',systemstart:1654041600}]);}
 if(input.path==='tip'){assert.equal(input.body,null);return Response.json([{block_no:100,abs_slot:1000,epoch_no:1,block_time:Math.floor(Date.now()/1000)}]);}
 if(input.path==='address_info'){assert(input.body._addresses[0].startsWith('addr_test1'));return Response.json([]);}
 if(input.path==='tx_info')return Response.json([]);
 throw Error('unexpected fixture route');
};
const wrapped=createNativeChainFetcher({authorization:()=>authorization,fetcher});
const chain=nativePreprodChain(wrapped);
const snapshot=await chain.snapshot(address);
assert.deepEqual(snapshot,{network:'preprod',verifiedPreprod:true,address,balanceCbor:'00',utxos:[]});
assert.deepEqual(requests.map(x=>JSON.parse(x.opts.body).path),['genesis','tip','address_info']);
await wrapped('/api/native-wallet/stp-terms',{credentials:'same-origin'});
assert.equal(requests.at(-1).url,'/api/native-wallet/stp-terms');
await wrapped('https://preprod.koios.rest/api/v1/tx_info',{method:'POST',headers:{authorization:'never-forwarded'},body:JSON.stringify({_tx_hashes:['a'.repeat(64)],_inputs:true,_assets:true,_scripts:true})});
assert.deepEqual(requests.at(-1).opts.headers,{'content-type':'application/json'});
const count=requests.length;
for(const [url,options] of [
 ['https://mainnet.koios.rest/api/v1/genesis',{}],
 ['https://preprod.koios.rest.evil.invalid/api/v1/genesis',{}],
 ['https://preprod.koios.rest/api/v1/submittx',{method:'POST',body:'deadbeef'}],
 ['https://preprod.koios.rest/api/v1/../../bad',{}],
 ['https://preprod.koios.rest/api/v1/genesis',{method:'DELETE'}],
 ['/api/native-wallet/stp-terms',{method:'POST',body:'{}'}]
])await assert.rejects(()=>wrapped(url,options),/native-chain-read-unavailable/);
assert.equal(requests.length,count);
authorization=null;await assert.rejects(()=>chain.snapshot(address),/native-chain-read-unavailable/);assert.equal(requests.length,count);
authorization={address,credentialId,verificationVersion};denied=true;await assert.rejects(()=>chain.snapshot(address),/native-chain-read-unavailable/);
const session=new WalletSession(),api={getNetworkId:async()=>0,getChangeAddress:async()=>address,getUtxos:async()=>{throw Error('wallet-chain-unavailable');}};
const result=await session.connect({'dyad-native':{enable:async()=>api}},'dyad-native');assert.deepEqual(result,{state:'chain-unavailable'});assert.equal(session.current,null);
console.log('Native same-origin chain fetch adapter: exact known Preprod owner genesis/tip/empty wallet reads, no forwarded headers or arbitrary targets, submit denied, absent auth/provider loss fail closed, distinct parent chain-unavailable state PASS.');
