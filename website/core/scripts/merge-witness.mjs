import {Serialization} from "@cardano-sdk/core";
export function mergeWitness(unsigned,witness,hash){
 const transaction=Serialization.Transaction.fromCbor(unsigned);
 if(transaction.getId()!==hash)throw Error("Preview hash mismatch");
 const keys=Serialization.TransactionWitnessSet.fromCbor(witness).vkeys(),existing=transaction.witnessSet();
 if(!keys?.size()||existing.vkeys()?.size())throw Error("Unexpected wallet witness set");
 existing.setVkeys(keys);transaction.setWitnessSet(existing);
 if(transaction.getId()!==hash)throw Error("Transaction body changed");
 return transaction.toCbor();
}
