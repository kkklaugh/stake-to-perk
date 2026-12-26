// Dormant native signer policy: no RPC-provided Boolean is authority. The
// standalone signer passes its own verified Preprod snapshot and chain reads.
import { Cardano, Serialization } from '@cardano-sdk/core';
import { blake2b } from '@noble/hashes/blake2b';
import cborDecoder from 'cbor';
import { createWalletPreparationLedger } from '../../../core/scripts/wallet-preparation-ledger.mjs';
import { stakeMarkerAmount } from '../../../core/scripts/evergreen-policy.mjs';
const addr=/^00[a-f0-9]{112}$/, hash=/^[a-f0-9]{64}$/, integer=Number.isSafeInteger;
const check=x=>{if(!x)throw Error('unverified-stake-intent');};
const amount=x=>{check(typeof x==='string'&&/^(0|[1-9][0-9]{0,15})$/.test(x));return BigInt(x);};
const bytes=x=>Uint8Array.from(x.match(/../g),a=>parseInt(a,16));
const hex=x=>Array.from(x,v=>v.toString(16).padStart(2,'0')).join('');
const bech=x=>Cardano.Address.fromBytes(x).toBech32();
const ref=i=>String(i.transactionId())+'#'+String(i.index());
const plain=o=>!o.amount().multiasset()?.size&&!o.datum()&&!o.scriptRef();
function raw(cbor,action){
 check(typeof cbor==='string'&&cbor.length<=90000&&/^(?:[a-f0-9]{2})+$/.test(cbor));
 // Reject duplicate keys recursively before SDK reserialization could hide them.
 cborDecoder.decodeFirstSync(cbor,{encoding:'hex',preferMap:true,preventDuplicateKeys:true,max_depth:16});
 const r=new Serialization.CborReader(cbor);check(r.readStartArray()===4);const p=[];
 for(let i=0;i<4;i++)p.push(hex(r.readEncodedValue()));r.readEndArray();
 check(r.getBytesRemaining()===0&&p[1]==='a0'&&p[2]==='f5');
 const b=new Serialization.CborReader(p[0]),keys=new Set();b.readStartMap();
 const allowed=[0n,1n,2n,3n,8n,14n,15n,...(action==='join'?[7n]:[]),...(['register','delegate'].includes(action)?[4n]:[])];
 while(b.peekState()!==Serialization.CborReaderState.EndMap){const k=b.readUInt();check(allowed.includes(k)&&!keys.has(k));keys.add(k);b.readEncodedValue();}
 b.readEndMap();check(b.getBytesRemaining()===0&&[0n,1n,2n,3n].every(k=>keys.has(k)));
 check((action==='join')===keys.has(7n)&& (action==='join')===(p[3]!=='f6'));
 return p;
}
export function createNativeStpPolicy({ledger=createWalletPreparationLedger(),clock=Date.now,merchantLookup,stakeAccount,positionLookup}={}){
 // merchantLookup/stakeAccount must be signer-origin independently authenticated
 // reads, never provided by an untrusted storefront bridge.
 return async function transaction({cbor,hash:expected,address,snapshot,intentEnvelope:i}){
  check(addr.test(address)&&hash.test(expected)&&i?.kind==='stake-to-perk'&&i.txHash===expected&&['join','exit','register','delegate'].includes(i.action)&&snapshot?.network==='preprod'&&snapshot.verifiedPreprod===true&&snapshot.address===address&&Array.isArray(snapshot.utxos));
  const action=i.action, parts=raw(cbor,action),tx=Serialization.Transaction.fromCbor(cbor),b=tx.body(),owner=bech(address),pay=address.slice(2,58),stake=address.slice(58),head=await ledger.tip(),protocol=await ledger.protocol(head);
  check(tx.getId()===expected&&tx.isValid()&&integer(head.slot)&&integer(b.ttl())&&b.ttl()>head.slot+10&&b.ttl()<=head.slot+300&&(b.networkId()==null||b.networkId()===0)&&(b.validityStartInterval()==null||b.validityStartInterval()<=head.slot));
  const certAction=['register','delegate'].includes(action),signers=b.requiredSigners()?.values()??[];
  check(signers.length<=2&&signers.every(k=>k.toCore()===pay||certAction&&k.toCore()===stake));
  const inputs=b.inputs().values(),outputs=b.outputs(),fee=b.fee(),sz=cbor.length/2+(certAction?212:110);
  check(inputs.length>=1&&inputs.length<=32&&new Set(inputs.map(ref)).size===inputs.length&&outputs.length>=1&&outputs.length<=4&&outputs.every(o=>plain(o)&&o.address().getNetworkId()===0)&&fee>0n&&fee<=1_000_000n&&protocol?.epoch===head.epoch&&['minFeeA','minFeeB','coinsPerUtxoSize','maxTxSize'].every(k=>integer(protocol[k])&&protocol[k]>0)&&sz<=protocol.maxTxSize&&fee>=BigInt(protocol.minFeeA)*BigInt(sz-1)+BigInt(protocol.minFeeB));
  for(const o of outputs)check(o.amount().coin()>=BigInt(protocol.coinsPerUtxoSize)*BigInt(160+o.toCbor().length/2));
  let sourceAddress=owner, principal=0n,activation=0n,deposit=0n,merchant=null,hybrid=null,merchantName=null;
  let mark=null,verifiedMerchant=null;
  if(action==='join'){
   // The public directory need not publish the STP payout address. Extract
   // from the signed body metadata, then independently pin to authenticated
   // signer-origin catalog. No address supplied by the dApp is authority.
   const aux=tx.auxiliaryData()?.toCore(),blob=aux?.blob;mark=blob?.get(674n)?.get('msg');
   check(blob?.size===1&&blob.get(674n)?.size===1&&!aux.scripts?.length&&Array.isArray(mark)&&/^[a-f0-9]{56}$/.test(mark[2])&&/^[a-f0-9]{56}$/.test(mark[3])&&stakeMarkerAmount(mark)===i.principalLovelace&&mark[4]===i.tier&&hex(blake2b(bytes(parts[3]),{dkLen:32}))===b.auxiliaryDataHash());
   check((mark.length===10||mark.length===11)&&mark[8]===i.activationLovelace&&String(head.epoch)===mark[6]&&Number(mark[7])>=clock()/1000&&Number(mark[7])<=clock()/1000+360&&hash.test(mark.at(-1)));
   check(typeof merchantLookup==='function');
   verifiedMerchant=await merchantLookup(i.shop,i.tier,mark,head,protocol);
   check(verifiedMerchant?.merchantAddress==='00'+mark[2]+mark[3]&&(!i.merchantAddress||i.merchantAddress===verifiedMerchant.merchantAddress)&&verifiedMerchant.principalLovelace===i.principalLovelace&&verifiedMerchant.activationLovelace===i.activationLovelace);
  }
  if(action==='join'||action==='exit'){
   let addressOfMerchant=action==='join'?verifiedMerchant.merchantAddress:i.merchantAddress;
   if(action==='exit'&&typeof positionLookup==='function'){const history=await positionLookup(i.position,address,head);check(!addressOfMerchant||history?.merchantAddress===addressOfMerchant);addressOfMerchant=history?.merchantAddress;}
   check(addr.test(addressOfMerchant)&&addressOfMerchant.slice(2,58)!==pay&&addressOfMerchant.slice(58)!==stake);
   merchant=bech(addressOfMerchant);hybrid=bech('00'+pay+addressOfMerchant.slice(58));
  }
  if(action==='exit'){
   const p=i.position;check(hash.test(p?.txHash)&&integer(p.outputIndex)&&p.outputIndex>=0&&p.outputIndex<=65535&&inputs.length===1&&ref(inputs[0])===p.txHash+'#'+p.outputIndex);
   sourceAddress=hybrid;principal=amount(p.principalLovelace);check(principal>=2_000_000n&&outputs.every(o=>o.address().toBech32()===owner));
  }
  const sourceRefs=inputs.map(x=>({txHash:String(x.transactionId()),outputIndex:Number(x.index())}));
  const proof=await ledger.proof(sourceRefs,sourceAddress,head);check(proof.length===sourceRefs.length&&new Set(proof.map(x=>x.txHash+'#'+x.outputIndex)).size===proof.length);
  const ordinary=new Map(snapshot.utxos.map(raw=>{const u=Serialization.TransactionUnspentOutput.fromCbor(raw);return [ref(u.input()),u.output()];}));
  check(ordinary.size===snapshot.utxos.length);
  let total=0n;for(const x of sourceRefs){const k=x.txHash+'#'+x.outputIndex,p=proof.find(y=>y.txHash+'#'+y.outputIndex===k);check(p?.confirmed===true&&p.unspent===true&&p.address===sourceAddress);const coin=amount(p.lovelace);total+=coin;if(action!=='exit'){const o=ordinary.get(k);check(o&&plain(o)&&o.address().toBech32()===owner&&o.amount().coin()===coin);}}
  if(action==='join'){
   principal=amount(i.principalLovelace);activation=amount(i.activationLovelace);check(principal>=2_000_000n&&principal<=1_000_000_000_000n&&activation<=principal);
   merchantName=verifiedMerchant.merchantName??null;
   const positions=outputs.filter(o=>o.address().toBech32()===hybrid),payments=outputs.filter(o=>o.address().toBech32()===merchant);
   check(positions.length===1&&positions[0].amount().coin()===principal&&(activation===0n?payments.length===0:payments.length===1&&payments[0].amount().coin()===activation)&&outputs.every(o=>[owner,merchant,hybrid].includes(o.address().toBech32())));
  }else if(action==='exit')check(total===principal);
  else {
   // V2 creator only allows combined stake/vote registration/delegation to
   // the exact reviewed pool, AlwaysAbstain DRep, and ordinary owner change.
   check(typeof stakeAccount==='function'&&/^pool1[0-9a-z]{51}$/.test(i.pool));const state=await stakeAccount(stake,head,i.pool);check(state?.registered===(action==='delegate')&&state?.poolId===i.pool);
   const cert=b.certs()?.values()??[];check(cert.length===1);const c=cert[0].toCore();
   check(c.__typename===(action==='register'?Cardano.CertificateType.StakeVoteRegistrationDelegation:Cardano.CertificateType.StakeVoteDelegation)&&c.stakeCredential?.type===0&&c.stakeCredential.hash===stake&&c.poolId===i.pool&&c.dRep?.__typename==='AlwaysAbstain');
   if(action==='register'){deposit=amount(state.keyDeposit);check(deposit>0n&&deposit<=5_000_000n&&c.deposit===deposit);}
   check(outputs.every(o=>o.address().toBech32()===owner));
  }
  check(total===outputs.reduce((a,o)=>a+o.amount().coin(),0n)+fee+deposit);
  const latest=await ledger.tip();check(latest.epoch===head.epoch&&latest.slot>=head.slot&&latest.slot+10<b.ttl());
  return {hash:expected,stakeApproved:certAction,display:{action,network:'preprod',owner,merchant,merchantName,hybrid,principalLovelace:String(principal),activationLovelace:String(activation),depositLovelace:String(deposit),feeLovelace:String(fee),pool:certAction?i.pool:null,expiresAtSlot:b.ttl()}};
 };
}
