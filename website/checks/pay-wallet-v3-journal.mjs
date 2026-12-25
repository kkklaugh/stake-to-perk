import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {openLocalV3Journal} from '../keeper/pay-wallet-v3-journal.mjs';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'dyad-v3-journal-'));
await fs.chmod(directory,0o700);
const cfg={directory,namespace:'aa'.repeat(16),journalKeyHex:'11'.repeat(32),archiveKeyHex:'22'.repeat(32),verifiedOwnerOnly:true};
try{
 const a=await openLocalV3Journal(cfg),b=await openLocalV3Journal(cfg);
 const token=await a.acquire();assert.equal(await b.acquire(),null);
 await assert.rejects(()=>a.read(token),/missing/);
 const initial={namespace:cfg.namespace,pending:null,used:false};
 await assert.rejects(()=>a.initialize(token,initial,false),/bootstrap/);
 assert.deepEqual(await a.initialize(token,initial,true),{version:0,journal:initial});
 await assert.rejects(()=>a.initialize(token,initial,true),/bootstrap/);
 await assert.rejects(()=>a.cas(token,1,initial),/cas/);
 const journal={...initial,used:true,pending:{phase:'signed',hash:'33'.repeat(32),cbor:'deadbeef'}};
 assert.equal((await a.cas(token,0,journal)).version,1);assert.equal(await a.archive(token,1,journal),true);
 await assert.rejects(()=>a.archive(token,1,journal),/EEXIST/);
 const archived=(await fs.readdir(directory)).find(n=>n.startsWith('archive-'));
 assert.ok(!(await fs.readFile(path.join(directory,archived),'utf8')).includes('deadbeef'));
 const wrong=await openLocalV3Journal({...cfg,journalKeyHex:'ff'.repeat(32)});await assert.rejects(()=>wrong.read(token));
 await a.release(token);
 const next=await b.acquire();assert.deepEqual(await b.read(next),{version:1,journal});
 await assert.rejects(()=>b.initialize(next,initial,true),/bootstrap/);
 await fs.unlink(path.join(directory,'journal-00000001.enc'));await assert.rejects(()=>b.read(next),/archive-journal-conflict/);
 await b.release(next);
 console.log('V3 local encrypted append-only state, exclusive lock, CAS/readback, immutable archive, wrong-key and lost-record fail closed PASS');
}finally{for(const f of await fs.readdir(directory))await fs.unlink(path.join(directory,f));await fs.rmdir(directory);}
