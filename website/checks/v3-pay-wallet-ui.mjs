import assert from 'node:assert/strict';
import {v3Terms,v3Status,bindPayWalletV3} from '../extras/v2.pay-wallet.mjs';
import {V3_POLICY,V3_SCRIPT,V3_KEEPER,reviewedPayWalletPin,pinnedV3Terms} from '../extras/v2.pay-wallet-ledger.mjs';
import {WalletSession} from '../client/wallet.mjs';
const stageOrigin='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
const publicOrigin='https://stake-to-perk-preprod.vercel.app';
const terms={network:'preprod',scheme:'dyad-pay-wallet-v3',uiEnabled:true,writesEnabled:false,periodMs:2592000000,maxMandates:6,maxNetworkFeeLovelace:'1000000',policy:V3_POLICY,scriptAddress:V3_SCRIPT,keeperPayment:V3_KEEPER,sharedFloorLovelace:'2000000',confirmationBlocks:6};
const mandate={shop:'a'.repeat(32),merchantName:'Example studio',tier:'sPro',paidTier:'sPlus',lovelace:'3000000',nonce:'1',state:'active',enabled:true,eligible:true,paidUntil:1900000000000,nextDue:1900000000000};
const status={network:'preprod',scheme:terms.scheme,policy:terms.policy,walletId:'b'.repeat(64),state:'open',confirmed:true,balanceLovelace:'22000000',minimumStateLovelace:'5000000',spendableLovelace:'17000000',mandates:[mandate]};
assert(v3Terms(terms));assert(reviewedPayWalletPin(stageOrigin));assert(pinnedV3Terms(terms,stageOrigin));for(const url of [publicOrigin,publicOrigin+'/v2',stageOrigin+'.evil.example',stageOrigin.replace('https:','http:'),'https://dyadprotocol.com/','https://'+new URL(stageOrigin).hostname+':444/']){assert.equal(reviewedPayWalletPin(url),null);assert(!pinnedV3Terms(terms,url));}assert(!pinnedV3Terms({...terms,policy:'314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b'},stageOrigin));
// Mock only the hidden UI containers; public must not read terms or latch even
// when the hypothetical server would claim Preview policy and write enabled.
let requests=0;const container={hidden:true},dialog={open:false,addEventListener(){}};const previousLocation=globalThis.location,previousDocument=globalThis.document;try{globalThis.document={getElementById:id=>id==='pay-smart-wallet'?container:dialog};for(const origin of [publicOrigin,stageOrigin+'.evil.example','https://dyadprotocol.com']){globalThis.location={href:origin+'/v2'};const ui=bindPayWalletV3({request:async()=>{requests++;return {...terms,writesEnabled:true}},context:()=>null,language:()=>1,refresh:()=>{},connect:()=>{}});await ui.readTerms();assert(!ui.enabled());assert(container.hidden);}}finally{if(previousLocation===undefined)delete globalThis.location;else globalThis.location=previousLocation;if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;}assert.equal(requests,0);for(const x of [{uiEnabled:false},{scheme:'dyad-autopay-member-fee-v2'},{periodMs:300000},{network:'mainnet'},{policy:'legacy'}])assert.equal(v3Terms({...terms,...x}),false);
assert.equal(v3Status(status,terms),status);
const firstMandate={...mandate,paidTier:null,paidUntil:null,eligible:false,state:'pending'};
assert(v3Status({...status,mandates:[firstMandate]},terms));
const cancelled={...mandate,merchantName:null,enabled:false,nextDue:null,eligible:true,state:'cancelled'};
assert(v3Status({...status,mandates:[cancelled]},terms));
assert.equal(v3Status({...status,mandates:[{...firstMandate,paidUntil:1900000000000}]},terms),null);
assert.equal(v3Status({...status,mandates:[{...cancelled,nextDue:1900000000000}]},terms),null);
for(const x of [{network:'mainnet'},{policy:'b'.repeat(56)},{spendableLovelace:'22000000'},{minimumStateLovelace:'1000000'},{confirmed:false},{walletId:'c'.repeat(32)},{mandates:[mandate,mandate]},{mandates:[{...mandate,nonce:'9007199254740991'}]},{mandates:[{...mandate,paidTier:'invalid'}]}])assert.equal(v3Status({...status,...x},terms),null);
const depleted={...status,balanceLovelace:'4000000',spendableLovelace:'0'};assert.equal(v3Status(depleted,terms),depleted);
// Same real WalletSession adapter used by both provider types; synthetic account identity, no signing.
let address='00'+'1'.repeat(112),network=0,signatures=0;
const wallet={getNetworkId:async()=>network,getChangeAddress:async()=>address,getUtxos:async()=>[],getBalance:async()=> '00',signTx:async()=>{signatures++;throw Error('forbidden');},signData:async()=>{signatures++;throw Error('forbidden');}};
const providers={'utxos-hosted':{enable:async()=>wallet},cip30:{enable:async()=>wallet}};
const shared=new WalletSession();
for(const provider of ['utxos-hosted','cip30']){const connected=await shared.connect(providers,provider);assert.equal(connected.state,'empty');assert.equal((await shared.snapshot({identityOnly:true})).changeAddress,address);const before=shared.current;await shared.snapshot({identityOnly:true});assert.equal(shared.current,before);assert.equal(signatures,0);}
address='00'+'2'.repeat(112);await assert.rejects(shared.snapshot({identityOnly:true}),/account\/network changed/);assert.equal(shared.current,null);network=1;assert.equal((await shared.connect(providers,'utxos-hosted')).state,'wrong-network');assert.equal(signatures,0);
console.log('Pay Smart Wallet V3: disabled defaults, strict scope, balance/nonce/paid tier checks, actual shared WalletSession fixture pass. No signature or transaction.');
