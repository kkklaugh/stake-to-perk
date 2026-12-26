// Independent browser guard. Closed raw CBOR field allowlist is deliberately
// stricter than an ordinary wallet transaction, and cannot authorize Pay.
import {Ed25519PublicKey,Ed25519Signature,ready} from '@cardano-sdk/crypto';
import {Serialization} from '@cardano-sdk/core';
import {collateralCoin,splitFeeCap,refKey} from './wallet-preparation-plan.mjs';
const check=x=>{if(!x)throw Error('wallet-preparation-intent');};
const pattern=/^[0-9a-f]{64}$/;
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(x));return BigInt(x);};
const ref=i=>String(i.transactionId())+'#'+String(i.index());
const plain=o=>!o.amount().multiasset()?.size&&!o.datum()&&!o.scriptRef();
const hex=x=>Array.from(x,v=>v.toString(16).padStart(2,'0')).join('');
function rawParts(cbor){
 check(typeof cbor==='string'&&cbor.length<=100000&&cbor.length%2===0&&/^[0-9a-f]+$/i.test(cbor));
 const r=new Serialization.CborReader(cbor);check(r.readStartArray()===4);
 const p=[];for(let i=0;i<4;i++)p.push(hex(r.readEncodedValue()));
 r.readEndArray();check(r.getBytesRemaining()===0&&p[2]==='f5'&&p[3]==='f6');
 const b=new Serialization.CborReader(p[0]),keys=new Set();b.readStartMap();
 while(b.peekState()!==Serialization.CborReaderState.EndMap){const k=b.readUInt();check([0n,1n,2n,3n,8n,14n,15n].includes(k)&&!keys.has(k));keys.add(k);b.readEncodedValue();}
 b.readEndMap();check(b.getBytesRemaining()===0&&[0n,1n,2n,3n,8n].every(k=>keys.has(k)));
 return p;
}
export function verifyPreparationQuote({quote,wallet,payerAddress,requiredOrdinary,verified,head,protocol}){
 check(quote?.network==='preprod'&&quote.action==='prepare-wallet'&&pattern.test(quote.txHash)&&wallet?.networkId===0&&/^00[0-9a-f]{112}$/.test(wallet.changeAddress)&&payerAddress.startsWith('addr_test1')&&Array.isArray(wallet.utxos)&&Array.isArray(verified));
 const parts=rawParts(quote.unsignedCbor);check(parts[1]==='a0');
 const tx=Serialization.Transaction.fromCbor(quote.unsignedCbor),b=tx.body();
 check(tx.getId()===quote.txHash&&tx.isValid()&&!tx.auxiliaryData()&&b.ttl()===quote.expiresAtSlot&&b.validityStartInterval()===quote.validFromSlot&&Number.isSafeInteger(head?.slot)&&head.slot>=b.validityStartInterval()&&head.slot+20<b.ttl()&&b.ttl()-b.validityStartInterval()===120&&(b.networkId()==null||b.networkId()===0));
 const signers=b.requiredSigners()?.values()??[];check(signers.length<=1&&signers.every(k=>k.toCore()===wallet.changeAddress.slice(2,58)));
 const proof=new Map(verified.map(i=>[refKey(i),i]));check(proof.size===verified.length);
 const sources=new Map(wallet.utxos.map(raw=>{const u=Serialization.TransactionUnspentOutput.fromCbor(raw);return [ref(u.input()),u.output()];}));check(sources.size===wallet.utxos.length);
 const inputs=b.inputs().values();check(inputs.length>=1&&inputs.length<=32&&new Set(inputs.map(ref)).size===inputs.length&&inputs.length===proof.size);
 let sum=0n;
 for(const i of inputs){const k=ref(i),o=sources.get(k),p=proof.get(k);check(o&&p?.confirmed===true&&p.unspent===true&&p.address===payerAddress&&plain(o)&&o.toCore().address===payerAddress&&o.amount().coin()===amount(p.lovelace));sum+=o.amount().coin();}
 const outputs=b.outputs(),fee=b.fee(),change=amount(quote.changeLovelace);
 check(outputs.length===2&&outputs.every(o=>plain(o)&&o.toCore().address===payerAddress)&&outputs[0].amount().coin()===collateralCoin&&outputs[1].amount().coin()===change&&amount(quote.collateralLovelace)===collateralCoin&&fee===amount(quote.feeLovelace)&&fee>0n&&fee<=splitFeeCap&&sum===collateralCoin+change+fee&&amount(quote.inputLovelace)===sum&&change>=requiredOrdinary&&change>=collateralCoin);
 // Independent current epoch's fee/UTxO parameters. The exact key witness
 // size is checked again on assembled bytes before any wallet submission.
 check(protocol?.epoch===head.epoch&&['minFeeA','minFeeB','coinsPerUtxoSize','maxTxSize'].every(k=>Number.isSafeInteger(protocol[k])&&protocol[k]>0));
 const size=quote.unsignedCbor.length/2;check(size+110<=protocol.maxTxSize&&fee>=BigInt(protocol.minFeeA)*BigInt(size)+BigInt(protocol.minFeeB));
 for(const o of outputs)check(o.amount().coin()>=BigInt(protocol.coinsPerUtxoSize)*BigInt(160+o.toCbor().length/2));
 return {txHash:quote.txHash,fee,change,collateralIndex:0,changeIndex:1};
}
export async function verifyPreparationAssembled({quote,signedCbor,protocol,assertAssembled,owner}){
 assertAssembled(quote.unsignedCbor,signedCbor,quote.txHash);
 const tx=Serialization.Transaction.fromCbor(signedCbor);check(tx.witnessSet().vkeys()?.size()===1&&signedCbor.length/2<=protocol.maxTxSize&&tx.body().fee()>=BigInt(protocol.minFeeA)*BigInt(signedCbor.length/2)+BigInt(protocol.minFeeB));
 const witnesses=tx.witnessSet().vkeys().values(),w=witnesses[0];
 check(/^00[0-9a-f]{112}$/.test(owner));await ready();const pub=Ed25519PublicKey.fromHex(w.vkey());check(pub.hash().hex()===owner.slice(2,58)&&pub.verify(Ed25519Signature.fromHex(w.signature()),quote.txHash));
 return true;
}
