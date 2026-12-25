import assert from 'node:assert/strict';
import {recoveryArchive,recoveryCodec,recoveryProbe} from './recovery.mjs';
import {keeperGeneration,normalPolicy} from './policy-scope.mjs';
const path='dyad-private-keeper/member-fee-v1/public/'+'a'.repeat(32)+'/journal-v1.json',keyHex='b'.repeat(64);
const record={version:1,generation:keeperGeneration,policy:normalPolicy,mode:'public',namespace:'c'.repeat(32),fence:1,owner:'11111111-1111-1111-1111-111111111111',leaseUntil:2000,journal:{version:1,cursor:null,attempted:[1000],pending:{vaultId:'11'.repeat(32),openTxHash:'22'.repeat(32),fromTx:'33'.repeat(32),txHash:'44'.repeat(32),signedCbor:'abcdef',validUntil:1000,retryAt:2000,attempts:1,feeLovelace:'500000'}}};
const map=new Map();let corrupt=false,ambiguous=false;
const provider={
 async put(name,bytes,options){assert.equal(options.access,'private');assert.equal(options.allowOverwrite,false);assert.equal(options.addRandomSuffix,false);if(map.has(name))throw Error('already exists');map.set(name,bytes);if(ambiguous)throw Error('ambiguous write');},
 async get(name,options){assert.equal(options.access,'private');assert.equal(options.useCache,false);const bytes=map.get(name);return bytes?{statusCode:200,blob:{url:'https://fixture.private.blob.vercel-storage.com/'+name,pathname:name},stream:new Response(corrupt?bytes+'x':bytes).body}:null;}
};
const archive=recoveryArchive({path,keyHex,namespace:record.namespace,storeId:'store_fixture123',oidcToken:'fixture-token',provider});
assert.equal(await archive.save(record),true);
const [[name,bytes]]=map;
assert.equal(bytes.includes(record.journal.pending.signedCbor),false);
assert.deepEqual(recoveryCodec({path,keyHex,namespace:record.namespace}).open(name,bytes),record);
assert.throws(()=>recoveryCodec({path,keyHex:'d'.repeat(64),namespace:record.namespace}).open(name,bytes));
assert.throws(()=>recoveryCodec({path,keyHex,namespace:record.namespace}).open(name.replace('/1-1-','/2-1-'),bytes));
const envelope=JSON.parse(bytes);envelope.tag='0'.repeat(32);assert.throws(()=>recoveryCodec({path,keyHex,namespace:record.namespace}).open(name,JSON.stringify(envelope)));
await assert.rejects(()=>archive.save(record),/already exists/);
corrupt=true;await assert.rejects(()=>archive.save({...record,fence:2}),/readback/);corrupt=false;
ambiguous=true;await assert.rejects(()=>archive.save({...record,fence:3}),/ambiguous/);
assert.deepEqual(recoveryCodec({path,keyHex,namespace:record.namespace}).open([...map.keys()][2],[...map.values()][2]),{...record,fence:3});
await assert.rejects(()=>archive.save({...record,journal:{...record.journal,pending:null}}),/recovery-record/);
console.log('private immutable encrypted recovery: exact readback and explicit offline decode; duplicate, wrong key/path, corruption and ambiguous write fail closed');

assert.throws(()=>recoveryCodec({path,keyHex,namespace:'d'.repeat(32)}).open(name,bytes));

ambiguous=false;
const env={VERCEL_ENV:'production',DYAD_KEEPER_NETWORK:'preprod',DYAD_KEEPER_MODE:'public',DYAD_KEEPER_POLICY_GENERATION:keeperGeneration,DYAD_KEEPER_STORE_ADAPTER:'redis',DYAD_KEEPER_SUBMIT:'0',DYAD_KEEPER_RECOVERY_PROBE:'1',DYAD_KEEPER_RECOVERY_PROBE_NAMESPACE:'e'.repeat(32),DYAD_KEEPER_RECOVERY_AES_KEY:keyHex,DYAD_KEEPER_RECOVERY_STORE_ID:'store_fixture123',DYAD_KEEPER_JOURNAL_NAMESPACE:'a'.repeat(32),DYAD_KEEPER_CATALOG_NAMESPACE:'c'.repeat(32)};
const makeProbe=()=>recoveryProbe(env,{oidcToken:'fixture-token',provider});
assert.equal(await makeProbe().read(),false);assert.equal(await makeProbe().run(),true);assert.equal(await makeProbe().read(),true);const size=map.size;assert.equal(await makeProbe().run(),true);assert.equal(map.size,size);
assert.throws(()=>recoveryProbe({...env,DYAD_KEEPER_SUBMIT:'1'},{oidcToken:'fixture-token',provider}));
assert.throws(()=>recoveryProbe({...env,DYAD_KEEPER_RECOVERY_PROBE_NAMESPACE:env.DYAD_KEEPER_JOURNAL_NAMESPACE},{oidcToken:'fixture-token',provider}));
console.log('paused dry-run one synthetic object; fresh process equivalent readback, no duplicate write, live namespace and submit denied');
