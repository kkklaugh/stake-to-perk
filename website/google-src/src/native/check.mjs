import {build} from 'esbuild';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
const directory='.native-test';
mkdirSync(directory,{recursive:true});
for(const entry of ['test','http-test','security-test','stp-policy-test','stp-reads-test','pay-reads-test','stage-scope-test','passkey-server-test','passkey-client-test','chain-fetcher-test','chain-read-test']){
 const outfile=resolve(directory,entry+'.mjs');
 await build({entryPoints:['src/native/'+entry+'.mjs'],outfile,bundle:true,platform:'node',format:'esm',packages:'external',external:['/pay-wallet-v3-guard.mjs'],target:'node24'});
 const r=spawnSync(process.execPath,[outfile],{stdio:'inherit'});
 if(r.status!==0)throw Error('native fixture '+entry+' failed');
}

// This fixture reads exact parent module source with a local origin shim.
if(spawnSync(process.execPath,['src/native/bridge-queue-test.mjs'],{stdio:'inherit'}).status!==0)throw Error('native parent bridge FIFO fixture failed');
