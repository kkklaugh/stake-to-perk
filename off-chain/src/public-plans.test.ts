import {describe,expect,it,vi} from "vitest";
import {publicPlans} from "./public-plans.js";
import type {PlanManifest} from "./subscription.js";
const id="a".repeat(56), root="/v1/plans";
const terms={creator:"b".repeat(56),stake:"c".repeat(56),minimum:"5000000",firstHeight:100,periodBlocks:10,periods:2};
const manifest={terms,publicationTxHash:"d".repeat(64)} as PlanManifest;
const lookup=(blockHeight:number)=>({id,manifest,read:vi.fn().mockResolvedValue({blockHeight,registry:{terms,entitlements:[{member:"member-data-must-not-leak"}]}})});
describe("public Preprod plan projection",()=>{
 it.each([[99,"upcoming",100],[100,"active",110],[110,"active",null],[119,"active",null],[120,"ended",null]])(
  "returns the proper schedule at exact block %i",async (blockHeight,status,nextOpeningBlock)=>{
   const x=await publicPlans("GET",root+"/"+id,lookup(blockHeight as number));
   expect(x).toMatchObject({status:200,body:{status,nextOpeningBlock,observedAtBlock:blockHeight,minimumLovelace:"5000000"}});
  });
 it("lists via the same allowlisted projection and never emits registry rows",async()=>{
  const d=await publicPlans("GET",root,lookup(120));
  expect(d).toMatchObject({status:200,body:{plans:[{id,network:"preprod",publicationTxHash:manifest.publicationTxHash}]}});
  expect(JSON.stringify(d)).not.toMatch(/entitlements|member-data|creator|stakeCredential|seedUtxo/);
 });
 it("does not call the provider for wrong method, malformed or unknown IDs",async()=>{
  const s=lookup(102);
  expect((await publicPlans("POST",root,s))?.status).toBe(405);
  expect((await publicPlans("GET",root+"/bad",s))?.status).toBe(400);
  expect((await publicPlans("GET",root+"/"+"a".repeat(57),s))?.status).toBe(400);
  expect((await publicPlans("GET",root+"/"+"f".repeat(56),s))?.status).toBe(404);
  expect(s.read).not.toHaveBeenCalled();
 });
 it("returns no plans rather than inventing a deployment on an empty server",async()=>{
  expect(await publicPlans("GET",root,undefined)).toEqual({status:200,body:{network:"preprod",plans:[]}});
 });
 it("fails closed and never exposes errors from the provider",async()=>{
  const s=lookup(120);s.read.mockRejectedValue(Error("secret token"));
  const r=await publicPlans("GET",root+"/"+id,s);
  expect(r).toMatchObject({status:503,body:{error:{code:"preprod_unavailable"}}});
  expect(JSON.stringify(r)).not.toContain("secret token");
 });
});
