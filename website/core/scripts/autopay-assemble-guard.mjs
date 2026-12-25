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
