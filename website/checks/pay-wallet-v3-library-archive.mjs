import assert from 'node:assert/strict';import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {createLibraryV3Archive} from '../keeper/pay-wallet-v3-library-archive.mjs';
const directory=await fs.mkdtemp(path.join(os.tmpdir(),'dyad-v3-archive-'));await fs.chmod(directory,0o700);
const namespace='ab'.repeat(16),journal={namespace,pending:{phase:'signed',hash:'11'.repeat(32),cbor:'deadbeef00'}};
const options={directory,keyHex:'cd'.repeat(32),verifiedOwnerOnly:true,timeoutMs:1000};
try{
 const callback=await createLibraryV3Archive({...options,notify:async notice=>{
  const encrypted=await fs.readFile(notice.file);assert.ok(!encrypted.toString().includes('deadbeef00'));
  // Mock provider readback only. No actual Library call or key used.
  await fs.writeFile(notice.readback,encrypted,{flag:'wx'});
  await fs.writeFile(notice.receipt,JSON.stringify({requestId:notice.requestId,sha256:notice.sha256,libraryFileId:'libfile_fixture',versionId:'fixture-v1',verifiedPrivate:true,materializedFromLibrary:true}),{flag:'wx'});
 }});
 assert.equal(await callback(journal,{version:1,namespace}),true);
 const corrupt=await createLibraryV3Archive({...options,notify:async n=>{await fs.writeFile(n.readback,'changed',{flag:'wx'});await fs.writeFile(n.receipt,JSON.stringify({requestId:n.requestId,sha256:n.sha256,libraryFileId:'libfile_fixture',versionId:'v1',verifiedPrivate:true,materializedFromLibrary:true}),{flag:'wx'});}});
 await assert.rejects(()=>corrupt(journal,{version:2,namespace}));
 const missing=await createLibraryV3Archive({...options,notify:async()=>{}});
 assert.equal(await missing(journal,{version:3,namespace}),false);
 console.log('V3 independent archive ciphertext rendezvous, exact digest+AEAD readback, mismatched and timeout deny PASS (mock Library only)');
}finally{for(const name of await fs.readdir(directory))await fs.unlink(path.join(directory,name));await fs.rmdir(directory);}
