import assert from 'node:assert/strict';
import {generateKeyPairSync,sign,verify} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {checkDirectoryState,createDirectory} from '../core/scripts/directory-core.mjs';

const temp = mkdtempSync(join(tmpdir(),'dyad-directory-'));
const path = join(temp,'catalog.json');
const sample = {network:'preprod',policy:'f'.repeat(56),merchantId:'a'.repeat(56),
  publicationTxHash:'d'.repeat(64),publicationBlock:5513979,minimum:'5000000',status:'active',joinable:true};
const origin = 'https://preview.invalid';
const wallet = owner=>'00'+owner+'b'.repeat(56);
const keys = [generateKeyPairSync('ed25519'),generateKeyPairSync('ed25519')];
const accounts = new Map([[wallet(sample.merchantId),keys[0]],[wallet('c'.repeat(56)),keys[1]]]);
const secret = Buffer.alloc(32,16);
let now = 1900000000000;
const read = () => JSON.parse(readFileSync(path,'utf8'));
const store = {
  async read() { const value=read(); return {version:value.revision,state:checkDirectoryState(value.state)}; },
  async write(version,state) {
    if (read().revision !== version) return false;
    writeFileSync(path,JSON.stringify({revision:version+1,state}));
    return true;
  }
};
function app() {
  return createDirectory({store,secret,clock:()=>now,
    verifyProof:({signature}={},address,bytes)=>Boolean(signature && accounts.has(address) &&
      verify(null,bytes,accounts.get(address).publicKey,Buffer.from(signature,'hex'))),
    recoverListedPlan:async entry=>({network:'preprod',plan:{publicationTxHash:entry.publicationTxHash},planPolicyId:entry.policy}),
    inspectPlan:async invite=>invite?.network==='preprod' && invite.plan ? Response.json(sample) : new Response(null,{status:409})});
}
function req(suffix='',input,host=origin) {
  return new Request(host+'/api/v2/directory'+suffix,input ? {
    method:'POST',headers:{origin:host,'content-type':'application/json'},body:JSON.stringify(input)
  } : {});
}
async function proof(action,address,merchantName,planName) {
  const response = await app()(req('/challenge',{action,address,policy:sample.policy,merchantName,planName}));
  assert.equal(response.status,200);
  const {challenge,message} = await response.json();
  return {challenge,signature:{signature:sign(null,Buffer.from(message,'hex'),accounts.get(address).privateKey).toString('hex')},
    invite:{network:'preprod',plan:{privateInvite:'fixture-must-not-leave-owner'}}};
}

try {
  writeFileSync(path,JSON.stringify({revision:0,state:{version:1,entries:[],consumed:[]}}));
  assert.deepEqual((await (await app()(req())).json()).listings,[]);
  assert.equal((await app()(req('/update',await proof('publish',wallet('c'.repeat(56)))))).status,403);
  const owner = wallet(sample.merchantId);
  assert.equal((await app()(req('/challenge',{action:'publish',address:owner,policy:sample.policy,merchantName:'<script>'}))).status,400);
  const publish = await proof('publish',owner,'  Dyad  Studio  ','  Premium  Membership  ');
  publish.merchantName='Not the signed name';
  publish.planName='Not the signed plan name';
  assert.equal((await app()(req('/update',publish,'https://other.invalid'))).status,403);
  assert.deepEqual((await Promise.all([app()(req('/update',publish)),app()(req('/update',publish))])).map(r=>r.status).sort(),[200,409]);
  const anonymous = await (await app()(req())).json();
  assert.deepEqual(anonymous.listings,[{
    policy:sample.policy,publicationTxHash:sample.publicationTxHash,publicationBlock:sample.publicationBlock,minimum:sample.minimum,
    merchantId:anonymous.listings[0].merchantId,merchantName:'Dyad Studio',planName:'Premium Membership'
  }]);
  assert.match(anonymous.listings[0].merchantId,/^[a-f0-9]{32}$/);
  assert.ok(!JSON.stringify(anonymous).includes(sample.merchantId));
  assert.ok(!readFileSync(path,'utf8').includes('fixture-must-not-leave-owner'));
  const offer=await app()(req('/offer?policy='+sample.policy));
  assert.equal(offer.status,200);
  const offered=await offer.json();
  assert.equal(offered.joinable,true);
  assert.match(offered.subscriptionPath,/^\/demo#plan=/);
  assert.equal(JSON.parse(Buffer.from(offered.subscriptionPath.split('=')[1],'base64url')).planName,'Premium Membership');
  assert.ok(!JSON.stringify(offered).includes('fixture-must-not-leave-owner'));
  assert.equal((await app()(req('/offer?policy='+'0'.repeat(56)))).status,404);
  assert.equal((await app()(req('/update',await proof('unlist',wallet('c'.repeat(56)))))).status,404);
  const rename=await proof('publish',owner,'Dyad Studio','更新方案');
  assert.equal((await app()(req('/update',rename))).status,200);
  assert.equal((await (await app()(req())).json()).listings[0].planName,'更新方案');
  const remove = await proof('unlist',owner);
  assert.equal((await app()(req('/update',remove))).status,200);
  assert.equal((await app()(req('/offer?policy='+sample.policy))).status,404);
  assert.deepEqual((await (await app()(req())).json()).listings,[]);
  const expired = await proof('publish',owner);
  now += 90_001;
  assert.equal((await app()(req('/update',expired))).status,403);
  console.log('Disk persistence, independent anonymous reads, publish, unlist, replay, expiry, foreign origin, foreign credential and private field exclusion passed.');
} finally { rmSync(temp,{recursive:true}); }
