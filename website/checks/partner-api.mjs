import assert from 'node:assert/strict';
import {createHash,generateKeyPairSync,randomBytes,sign} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtempSync,copyFileSync,symlinkSync,rmSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createEvergreen,emptyEvergreen,checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
import {parsePartnerConfig} from '../core/scripts/partner-api.mjs';

const root=resolve(new URL('..',import.meta.url).pathname);
const require=createRequire(join(root,'google-src/package.json'));
const cbor=require('cbor');
const {blake2b}=require('@noble/hashes/blake2b');
mkdirSync(join(root,'.work'),{recursive:true});
const dir=mkdtempSync(join(root,'.work/partner-api-'));
try{
  copyFileSync(join(root,'gate/dyad-preprod-gate/api/wallet-proof.mjs'),join(dir,'wallet-proof.mjs'));
  symlinkSync(join(root,'google-src/node_modules'),join(dir,'node_modules'),'dir');
  const {verifyWalletProof}=await import(pathToFileURL(join(dir,'wallet-proof.mjs')).href);
  function makeWallet(){
    const {privateKey,publicKey}=generateKeyPairSync('ed25519');
    const pub=publicKey.export({format:'der',type:'spki'}).subarray(-32);
    const payment=Buffer.from(blake2b(pub,{dkLen:28})).toString('hex');
    const address='00'+payment+randomBytes(28).toString('hex');
    return {address,sign(hex,addressOverride=address){
      const message=Buffer.from(hex,'hex');
      const header=cbor.encode(new Map([[1,-8],['address',Buffer.from(addressOverride,'hex')]]));
      const signature=sign(null,cbor.encode(['Signature1',header,Buffer.alloc(0),message]),privateKey);
      return {signature:cbor.encode([header,new Map([['hashed',false]]),message,signature]).toString('hex'),
        key:cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,pub]])).toString('hex')};
    }};
  }
  const member=makeWallet(),attacker=makeWallet(),owner=makeWallet(),otherOwner=makeWallet();
  const shopId='1'.repeat(32),shop2='2'.repeat(32);
  const currentExpectedPool='pool1'+'q'.repeat(51), wrongPool='pool1'+'a'.repeat(51);
  const bearer=randomBytes(32).toString('hex'),otherKey=randomBytes(32).toString('hex');
  const h=value=>createHash('sha256').update(value).digest('hex');
  const config=parsePartnerConfig(JSON.stringify([{id:'partner-one',shop:shopId,keyHash:h(bearer),pool:currentExpectedPool},{id:'partner-two',shop:shop2,keyHash:h(otherKey)}]));
  assert.throws(()=>parsePartnerConfig(JSON.stringify([config[0],{...config[0],id:'bad'}])));
  const shops=[{id:shopId,address:owner.address,name:'SPO fixture',public:true,activationFee:true,offers:[{id:'sPro',perks:'A perk'}]},
    {id:shop2,address:otherOwner.address,name:'Other fixture',public:true,offers:[{id:'sPlus',perks:'Other perk'}]}];
  let state=checkEvergreenState({...emptyEvergreen(),shops}),revision=0,now=1_800_000_000_000;
  let live=true, confirmed=true, pool=currentExpectedPool, down=false, snapshot=false, instant=false, activePool=currentExpectedPool;
  const store={async read(){return {state:structuredClone(state),version:revision};},
    async write(expected,next){if(expected!==revision)return false;state=checkEvergreenState(structuredClone(next));revision++;return true;}};
  const chain={
    async delegatedPool(){if(down)throw Error('upstream');return pool;},
    async observe(o,m){
      assert.equal(o.payment,owner.address.slice(2,58));assert.equal(m.payment,member.address.slice(2,58));
      if(down)throw Error('upstream');
      return {currentlyDelegated:!!pool,currentEpoch:200,activeEpoch:snapshot?200:null,activeStake:snapshot?'50000000':null,activePool,
        positions:live?[{live,confirmed,transactionConfirmed:confirmed,instantVerified:instant,legacy:false,tier:'sPro',lovelace:'50000000',epoch:197,
          block:100,txHash:'3'.repeat(64),outputIndex:0}]:[]};
    }
  };
  const handler=createEvergreen({store,secret:randomBytes(32),verifyProof:verifyWalletProof,chain,clock:()=>now,partnerConfig:config});
  const http=(action,input,key=bearer,additional={},host='https://fixture.invalid')=>handler(new Request(host+'/api/partner/v1/'+action,
    {method:'POST',headers:{authorization:'Bearer '+key,'content-type':'application/json',...additional},body:JSON.stringify(input)}));
  const challenge=async()=>{
    const r=await http('challenge',{subject:'member_01',address:member.address});
    assert.equal(r.status,200);return r.json();
  };
  const proof=(c,w=member,subject='member_01',key=bearer)=>http('verify',{subject,challenge:c.challenge,signature:w.sign(c.message)},key);
  assert.equal((await http('challenge',{subject:'member_01',address:member.address},'bad')).status,401);
  assert.equal((await http('challenge',{subject:'member_01',address:member.address},bearer,{origin:'https://fixture.invalid'})).status,403);
  assert.equal((await http('challenge',{subject:123,address:member.address})).status,400);
  const c=await challenge();
  assert.equal((await proof(c,attacker)).status,403);
  assert.equal((await proof(c,member,'other')).status,403);
  assert.equal((await proof(c,member,'member_01',otherKey)).status,403);
  const approvals=await Promise.all([proof(c),proof(c)]);
  assert.deepEqual(approvals.map(r=>r.status).sort(),[200,409]);
  let result=await approvals.find(r=>r.ok).json();
  assert.equal(result.status,'pending');assert.equal(result.eligible,false);assert.ok(result.session);
  const {session}=result;
  const check=(subject='member_01',key=bearer,host='https://fixture.invalid')=>http('check',{session,subject},key,{},host);
  assert.equal((await check('other')).status,403);
  assert.equal((await check('member_01',otherKey)).status,403);
  assert.equal((await check('member_01',bearer,'https://wrong.invalid')).status,403);
  snapshot=true;result=await (await check()).json();
  assert.equal(result.status,'active');assert.equal(result.eligible,true);assert.equal(result.eligibleLovelace,'50000000');
  assert.equal(result.evidence.snapshotEpoch,200);assert.equal(Date.parse(result.validUntil),now+30000);
  activePool=wrongPool;assert.equal((await (await check()).json()).status,'pending');
  instant=true;result=await (await check()).json();assert.equal(result.status,'active');assert.equal(result.evidence.snapshotEpoch,null);instant=false;
  activePool=currentExpectedPool;pool=wrongPool;assert.equal((await (await check()).json()).status,'wrong_pool');
  pool=currentExpectedPool;live=false;assert.equal((await (await check()).json()).status,'inactive');
  live=true;down=true;assert.equal((await check()).status,503);down=false;
  state.shops[0].public=false;assert.equal((await check()).status,404);state.shops[0].public=true;
  const expired=await challenge();now+=91_000;assert.equal((await proof(expired)).status,403);
  now+=900_000;assert.equal((await check()).status,403);
  console.log('Partner API: real CIP-8 signature, tenant/subject/origin binding, CAS replay protection, pending/active/pool change/exit/provider outage/unlist/expiry passed.');
}finally{rmSync(dir,{recursive:true,force:true});}
