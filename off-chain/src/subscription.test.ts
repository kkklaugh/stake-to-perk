import { describe, expect, it } from "vitest";
import { deserializeAddress, cst, serializeData } from "@meshsdk/core";
import { assess, FixtureHistory, replay, retainedEpochSnapshots, type HistoryEvent } from "./snapshot.js";
import { hybridAddress, stakeAddress, stakeIdentity, validateTerms, stateData, decodePlan } from "./subscription.js";

const member="11".repeat(28), creator="22".repeat(28), stake="33".repeat(28);
const address=hybridAddress(member,stake);
const terms={creator,stake,minimum:"5000000",firstHeight:100,periodBlocks:10,periods:2};
const points=[{height:100,hash:"aa".repeat(32),epoch:42,slot:1000},{height:110,hash:"bb".repeat(32),epoch:43,slot:1100}];
const deposit={txHash:"01".repeat(32),outputIndex:0,address,lovelace:"8000000"};
const join:HistoryEvent={txHash:deposit.txHash,height:95,index:0,inputs:[],outputs:[deposit]};
const exit:HistoryEvent={txHash:"02".repeat(32),height:105,index:0,inputs:[deposit],outputs:[]};

describe("Dyad dual-credential subscription",()=>{
 it("round-trips the actual Plutus registry datum, including bigint constructor indices",()=>{
   const state={terms,entitlements:[{member,period:0,height:100,blockHash:"aa".repeat(32),epoch:42,balance:"8000000",redeemed:true}]};
   expect(decodePlan(serializeData(stateData({terms,entitlements:[]})))).toEqual({terms,entitlements:[]});
   expect(decodePlan(serializeData(stateData(state)))).toEqual(state);
 });
 it("derives a CIP-19 testnet address retaining member payment control and separate creator stake",()=>{
   expect(address.startsWith("addr_test1")).toBe(true);
   const decoded=deserializeAddress(address);
   expect(decoded.pubKeyHash).toBe(member);
   expect(decoded.stakeCredentialHash).toBe(stake);
   expect(decoded.pubKeyHash).not.toBe(creator);
   expect(hybridAddress(creator,stake)).not.toBe(address);
   expect(stakeAddress(stake)).toMatch(/^stake_test1/);
   expect(stakeIdentity(cst.serializeAddress({pubKeyHash:creator,stakeCredentialHash:stake},0))).toMatchObject({creator,stake});
 });
 it("requires finite terms and distinct creator credentials",()=>{
   expect(()=>validateTerms(terms)).not.toThrow();
   expect(()=>validateTerms({...terms,periods:0})).toThrow();
   expect(()=>validateTerms({...terms,minimum:"0"})).toThrow();
   expect(()=>validateTerms({...terms,stake:creator})).toThrow();
 });
 it("uses opening history even after exit; the next period does not renew",async()=>{
   const source=new FixtureHistory(points,[join,exit]);
   expect(await assess(terms,0,address,source)).toMatchObject({status:"eligible",snapshot:{balance:"8000000",source:"fixture"}});
   expect(await assess(terms,1,address,source)).toMatchObject({status:"below-minimum",snapshot:{balance:"0",source:"fixture"}});
   expect(await assess(terms,2,address,source)).toMatchObject({status:"expired"});
   expect(replay(address,[join,exit],100).latestBalance).toBe(0n);
 });
 it("does not use a later deposit or a below-threshold balance as an opening snapshot",async()=>{
   const late={...join,height:101};
   expect(await assess(terms,0,address,new FixtureHistory(points,[late]))).toMatchObject({status:"below-minimum",snapshot:{balance:"0"}});
   const low={...join,outputs:[{...deposit,lovelace:"4999999"}]};
   expect(await assess(terms,0,address,new FixtureHistory(points,[low]))).toMatchObject({status:"below-minimum"});
 });
 it("returns pending when a trusted opening point or complete history is missing",async()=>{
   expect(await assess(terms,0,address,new FixtureHistory([],[]))).toMatchObject({status:"pending"});
   expect(await assess(terms,0,address,new FixtureHistory(points,[exit]))).toMatchObject({status:"pending"});
 });
 it("retains old epoch accounting after neutral principal exit (simulation, not observed rewards)",()=>{
   expect(retainedEpochSnapshots([{epoch:42,lovelace:"8000000"},{epoch:43,lovelace:"0"}],42)).toEqual([
     {epoch:42,lovelace:"8000000",rewardStatus:"historical stake may still produce later rewards (simulation)"}
   ]);
 });
});
