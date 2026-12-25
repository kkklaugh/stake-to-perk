import {Serialization} from "@cardano-sdk/core";

// A browser must not submit a server-assembled transaction whose signed
// body, Plutus witnesses, validity flag or auxiliary data differs from its
// reviewed preview. Only additional key witnesses may be introduced.
export function assertAssembledPreview(unsigned,signed,hash){
 const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
 const strict=cbor=>{
  if(typeof cbor!=='string'||cbor.length>4000000||cbor.length%2||!/^[\da-f]+$/i.test(cbor))throw Error("Invalid transaction CBOR");
  const reader=new Serialization.CborReader(cbor);
  reader.readStartArray();
  const parts=[];
  while(reader.peekState()!==Serialization.CborReaderState.EndArray){
   if(parts.length>=4)throw Error("Unexpected transaction encoding");
   parts.push(hex(reader.readEncodedValue()));
  }
  reader.readEndArray();
  if(parts.length!==4||reader.getBytesRemaining()!==0)throw Error("Unexpected transaction encoding");
  return parts;
 };
 const witnesses=cbor=>{
  const reader=new Serialization.CborReader(cbor),map=new Map();
  reader.readStartMap();
  while(reader.peekState()!==Serialization.CborReaderState.EndMap){
   const key=reader.readUInt();
   if(map.has(key)||key>7n)throw Error("Invalid transaction witness map");
   map.set(key,hex(reader.readEncodedValue()));
  }
  reader.readEndMap();
  if(reader.getBytesRemaining()!==0)throw Error("Unexpected witness encoding");
  return map;
 };
 const original=strict(unsigned),assembled=strict(signed);
 if(Serialization.Transaction.fromCbor(unsigned).getId()!==hash||
    Serialization.Transaction.fromCbor(signed).getId()!==hash||
    original[0]!==assembled[0]||original[2]!==assembled[2]||original[3]!==assembled[3]||original[2]!=="f5")
   throw Error("Assembled transaction differs from preview");
 const before=witnesses(original[1]),after=witnesses(assembled[1]);
 if(!after.has(0n)||!Serialization.Transaction.fromCbor(signed).witnessSet().vkeys()?.size())
   throw Error("Missing assembled key witnesses");
 for(const key of new Set([...before.keys(),...after.keys()])){
   if(key===0n)continue;
   if(before.get(key)!==after.get(key))throw Error("Assembled script witnesses differ from preview");
 }
 return signed;
}

// Verify the wallet's actual fee/collateral budget before asking it to sign.
// The quote's display fields alone are never authority for the risk amount.
export function assertAutopayQuoteRisk(quote,payerAddress,utxos){
 const amount=v=>{if(typeof v!=='string'||!/^\d+$/.test(v))throw Error("Invalid risk amount");return BigInt(v);};
 const tx=Serialization.Transaction.fromCbor(quote.unsignedCbor),body=tx.body();
 const fee=amount(quote.feeLovelace),risk=amount(quote.collateralAtRiskLovelace),input=amount(quote.collateralInputLovelace),returned=amount(quote.collateralReturnLovelace);
 if(tx.getId()!==quote.txHash||body.fee()!==fee||fee<=0n||fee>1000000n||body.totalCollateral()!==risk||risk<=0n||risk>2000000n||input<5000000n||input-risk!==returned||
    body.networkId()!==undefined&&body.networkId()!==0)throw Error("Fee or collateral budget mismatch");
 const collateral=body.collateral()?.values(),ret=body.collateralReturn();
 if(!collateral||collateral.length!==1||!ret||ret.toCore().address!==payerAddress||ret.toCore().address!==quote.collateralReturnAddress||
    ret.amount().coin()!==returned||ret.amount().multiasset()?.size||ret.datum()||ret.scriptRef())
   throw Error("Collateral return mismatch");
 const ref=i=>i.transactionId()+'#'+i.index().toString(),key=ref(collateral[0]);
 if(body.inputs().values().some(i=>ref(i)===key))throw Error("Collateral must be separate");
 const matching=utxos.map(raw=>Serialization.TransactionUnspentOutput.fromCbor(raw)).filter(u=>ref(u.input())===key);
 if(matching.length!==1||matching[0].output().toCore().address!==payerAddress||matching[0].output().amount().coin()!==input||
    matching[0].output().amount().multiasset()?.size||matching[0].output().datum()||matching[0].output().scriptRef())
   throw Error("Collateral must be an owned pure tADA output");
 return true;
}

// These policy IDs and addresses are derived from the pinned v1 blueprint
// during the 5-minute/30-day offline transaction acceptance test.
const legacyPolicies={
 300000:{policy:"a5b0b29a507bb148450acf5be1f40cc14278dfe2d0cc0effc624a60b",scriptAddress:"addr_test1wzjmpv562pamzjz9pt84hc05pnq5y7xlutgvcrhlccj2vzc4r5tsq"},
 2592000000:{policy:"427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c",scriptAddress:"addr_test1wpp8gdwfvlgyz85vuljkx2tkmxkmmkzpkkdhmn9dnapuxhqc40wrj"}
};
const memberFeePolicies={
 300000:{policy:"ee21cdcc7d09dc0198c0683282f8f41196a94168aa06da8162b02934",scriptAddress:"addr_test1wrhzrnwv05yacqvccp5r9qhc7sged22pdz4qdk5pv2czjdq78ch3n"},
 2592000000:{policy:"314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b",scriptAddress:"addr_test1wqc5mnfs2j0e0hjaj0g4e024jktagf0ucv2wl3qht6rwswcf9gmxx"}
};
const memberFeeScheme='dyad-autopay-member-fee-v2';
export function assertPinnedAutopayTerms(terms){
 const v2=terms?.scheme===memberFeeScheme;
 if(v2&&(terms.feePayer!=='member-vault'||terms.feeBudgetPerCycleLovelace!=='1000000'||terms.reserveLovelace!=='5000000'||
   terms.minCycles!==1||terms.maxCycles!==6))throw Error("Unknown member fee authorization");
 if(!v2&&terms?.scheme!==undefined&&terms?.scheme!=='dyad-autopay-v1')throw Error("Unknown autopay policy/version");
 const expected=(v2?memberFeePolicies:legacyPolicies)[terms?.periodMs];
 if(!expected||terms.policy!==expected.policy||terms.scriptAddress!==expected.scriptAddress)throw Error("Unknown autopay policy/version");
 return true;
}
export function assertAutopayWalletIntent(quote,terms,intent,wallet,payerAddress){
 assertPinnedAutopayTerms(terms);
 const body=Serialization.Transaction.fromCbor(quote.unsignedCbor).body(),unit=terms.policy+quote.vaultId;
 const opening=intent.action==='autopay-open',v2=terms.scheme===memberFeeScheme;
 if(v2&&(quote.scheme!==memberFeeScheme||quote.feePayer!=='member-vault'))throw Error('Unexpected authorization scheme');
 const mint=body.mint(),outputs=body.outputs(),change=out=>out.toCore().address===payerAddress&&!out.amount().multiasset()?.size&&!out.datum()&&!out.scriptRef();
 const key=i=>i.transactionId()+'#'+i.index().toString();
 const known=new Set(wallet.utxos.map(raw=>key(Serialization.TransactionUnspentOutput.fromCbor(raw).input())));
 const foreign=body.inputs().values().filter(i=>!known.has(key(i)));
 if(!mint||mint.size!==1||mint.get(unit)!==(opening?1n:-1n)||foreign.length!==(opening?0:1)||
    body.withdrawals()?.size||body.certs()?.size()||body.update()||body.votingProcedures()||body.proposalProcedures()?.size()||body.donation())
   throw Error("Unexpected authorization transaction");
 if(opening){
   const vaults=outputs.filter(out=>out.toCore().address===terms.scriptAddress);
   if(vaults.length!==1||outputs.some(out=>out!==vaults[0]&&!change(out)))throw Error("Unexpected authorization output");
   const vault=vaults[0],assets=vault.amount().multiasset();
   if(vault.amount().coin()!==BigInt(quote.depositLovelace)||assets?.size!==1||assets.get(unit)!==1n)
     throw Error("Authorization funding mismatch");
   const fields=(data,length)=>{const c=data?.asConstrPlutusData();if(!c||c.getAlternative()!==0n||c.getData().getLength()!==length)throw Error("Authorization datum mismatch");return c.getData();};
   const bytes=(data)=>Array.from(data?.asBoundedBytes()??[],byte=>byte.toString(16).padStart(2,'0')).join('');
   const n=(data)=>data?.asInteger();
   const outer=fields(vault.datum()?.asInlineData(),v2?5:4),v=fields(outer.get(0),10);
   const refund=fields(v.get(1),2),refundPayment=bytes(fields(refund.get(0),1).get(0));
   const refundStake=bytes(fields(fields(fields(refund.get(1),1).get(0),1).get(0),1).get(0));
   const payer=wallet.changeAddress;
   if(!/^00[0-9a-f]{112}$/.test(payer)||bytes(v.get(0))!==payer.slice(2,58)||refundPayment!==payer.slice(2,58)||refundStake!==payer.slice(58)||
      bytes(v.get(3))!==intent.shop||n(v.get(4))!==BigInt(['sPlus','sPro','sUltra'].indexOf(intent.tier))||
      n(v.get(5))!==BigInt(intent.lovelace)||n(v.get(6))!==BigInt(intent.cycles)||n(v.get(7))!==BigInt(quote.firstDue)||
      n(v.get(8))!==BigInt(quote.expiresAt)||bytes(outer.get(1))!==quote.vaultId||n(outer.get(2))!==0n||n(outer.get(3))!==n(v.get(7)))
     throw Error("Authorization datum does not match user intent");
   if(v2){
     const principal=BigInt(intent.lovelace)*BigInt(intent.cycles),fees=1000000n*BigInt(intent.cycles);
     if(BigInt(quote.paymentPrincipalLovelace)!==principal||BigInt(quote.feeBudgetLovelace)!==fees||
        BigInt(quote.depositLovelace)!==5000000n+principal+fees||n(outer.get(4))!==fees)
       throw Error("Authorization fee reserve mismatch");
   }
 }else if(intent.action==='autopay-cancel'){
   if(quote.vaultId!==intent.vaultId||outputs.some(out=>!change(out))||
      outputs.filter(out=>out.amount().coin()===BigInt(quote.refundLovelace)).length!==1)
     throw Error("Refund must return to original member wallet");
   if(v2&&(BigInt(quote.refundLovelace)!==5000000n+BigInt(quote.remainingLovelace)+BigInt(quote.feeRemainingLovelace)||
      quote.refundLovelace!==intent.refundLovelace))throw Error("Refund fee reserve mismatch");
 }else throw Error("Unknown autopay action");
 return true;
}
