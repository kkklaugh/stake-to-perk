import assert from 'node:assert/strict';
import {nativePreprodChain} from './chain.mjs';
import {nativeRpc} from './wallet-rpc.mjs';
import {nativeDbConfig,scopedPool} from './db-config.mjs';
import {nativeJournalTerminal} from './journal-terminal.mjs';
import {validateSignedJournal} from './journal-guard.mjs';
import {nativePin} from './pins.mjs';
import {Serialization} from '@cardano-sdk/core';
import cbor from 'cbor';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signWitness} from './vault.mjs';
let handler, calls=0,sent=[];
const opener={postMessage:(d,origin)=>sent.push({d,origin})},target={location:{origin:nativePin.signer},opener,addEventListener:(type,h)=>handler=h,removeEventListener:()=>{}};
const api={getNetworkId:async()=>{calls++;return 0;}};
nativeRpc({getApi:()=>api,lock(){},pin:{...nativePin,enabled:true},target});
const channel='a'.repeat(48),id='b'.repeat(48);
await handler({source:{},origin:nativePin.parent,data:{channel,type:'dyad-native-hello'}});assert.equal(sent.length,0);
await handler({source:opener,origin:'https://other.example',data:{channel,type:'dyad-native-hello'}});assert.equal(sent.length,0);
await handler({source:opener,origin:nativePin.parent,data:{channel,type:'dyad-native-hello'}});assert.equal(sent[0].d.type,'dyad-native-ready');
await handler({source:opener,origin:nativePin.parent,data:{channel,id,type:'dyad-native-request',method:'getNetworkId',args:[]}});assert.equal(calls,1);
await handler({source:opener,origin:nativePin.parent,data:{channel,id,type:'dyad-native-request',method:'getNetworkId',args:[]}});assert.equal(calls,1);
assert.throws(()=>nativeDbConfig({},nativePin));
const wrongPool=scopedPool({connect:async()=>({query:async()=>({rows:[{current:'postgres',session:'postgres',db:'postgres',rolsuper:false,rolbypassrls:true,member:true}]}),release(){}})});
await assert.rejects(()=>wrongPool.connect());
const phrase=generateRecovery(),address=await recoveryAddress(phrase),password='synthetic security fixture passphrase',subject='s'.repeat(43),env=await sealRecovery({subject,phrase,confirmedPhrase:phrase,password,expectedAddress:null}),wallet=await unlockRecovery({envelope:env,subject,password,expectedAddress:address});
const src='1'.repeat(64);
const unsigned=cbor.encode([new Map([[0,[[Buffer.from(src,'hex'),0]]],[1,[[Buffer.from(address,'hex'),5000000]]],[2,170000],[3,1000]]),new Map(),true,null]).toString('hex');
const hash=Serialization.Transaction.fromCbor(unsigned).getId(),witness=signWitness(wallet,unsigned,hash);
assert(validateSignedJournal({address,hash,unsigned,witness}));assert(!validateSignedJournal({address:'00'+'2'.repeat(112),hash,unsigned,witness}));wallet.close();
const keyOnly=(h,height)=>({tx_hash:h,block_height:height,absolute_slot:800,plutus_contracts:[],native_scripts:[],collateral_inputs:[],collateral_output:null,outputs:[{tx_index:0,payment_addr:{bech32:'addr_test1fixture'}}]});
let mode='confirmed',head=5000;
const proof=nativeJournalTerminal(async(url,opts)=>{
 const path=new URL(url).pathname;let rows=[];
 if(path.endsWith('/genesis'))rows=[{networkmagic:mode==='bad-network'?2:1,networkid:'Testnet',systemstart:1654041600}];
 else if(path.endsWith('/tip'))rows=[{block_no:head,abs_slot:2000,block_time:Math.floor(Date.now()/1000)}];
 else if(path.endsWith('/tx_info')){const ids=JSON.parse(opts.body)._tx_hashes;
  if(ids[0]===hash&&mode==='confirmed')rows=[keyOnly(hash,head-6)];
  else if(ids[0]===hash&&mode==='recent')rows=[keyOnly(hash,head-1)];
  else if(ids[0]===src&&mode!=='missing')rows=[keyOnly(src,head-20)];
 }
 else if(path.endsWith('/utxo_info'))rows=[{tx_hash:src,tx_index:0,is_spent:mode==='ambiguous'}];
 return Response.json(rows);
});
assert.equal(await proof({hash,unsigned}),'confirmed');mode='recent';assert.equal(await proof({hash,unsigned}),null);
mode='expired';assert.equal(await proof({hash,unsigned}),'expired-unconfirmed');
mode='missing';assert.equal(await proof({hash,unsigned}),null);
mode='ambiguous';assert.equal(await proof({hash,unsigned}),null);
mode='bad-network';assert.equal(await proof({hash,unsigned}),null);
console.log('native RPC origin/source/replay, DB role fail-closed, actual owner witness guard, terminal chain proof/expiry negative fixtures PASS');

let posted=0,abortInTip=false,controller=new AbortController(),live=true;
const chain=nativePreprodChain(async(url,opts)=>{
 const route=new URL(url).pathname;
 if(route.endsWith('/genesis'))return Response.json([{networkmagic:'1',networkid:'Testnet',systemstart:1654041600}]);
 if(route.endsWith('/tip')){if(abortInTip){live=false;controller.abort();}return Response.json([{block_no:700,abs_slot:900,epoch_no:33,block_time:Math.floor(Date.now()/1000)}]);}
 if(route.endsWith('/submittx')){assert(!opts.signal.aborted);posted++;return Response.json(hash);}
 throw Error('unexpected fixture route');
});
const full=cbor.encode([cbor.decodeFirstSync(Buffer.from(unsigned,'hex'))[0],cbor.decodeFirstSync(Buffer.from(witness,'hex')),true,null]).toString('hex');
const guard=async()=>{if(!live)throw Error('locked');};
const finalGuard=()=>{if(!live)throw Error('locked');};
assert.equal(await chain.submit({cbor:full,expected:hash,address,signal:controller.signal,guard,finalGuard}),hash);
abortInTip=true;
await assert.rejects(()=>chain.submit({cbor:full,expected:hash,address,signal:controller.signal,guard,finalGuard}));
assert.equal(posted,1);
console.log('native actual chain implementation cancellation after async tip before POST PASS (synthetic fetch only)');
