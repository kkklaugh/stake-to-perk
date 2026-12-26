import {build} from 'esbuild';
import {resolve} from 'node:path';
import {copyFileSync,mkdirSync} from 'node:fs';
mkdirSync('native-public',{recursive:true});
for(const file of ['wallet.html','wallet.css'])copyFileSync('src/native/'+file,'native-public/'+file);
await build({entryPoints:['src/native/wallet-ui.mjs'],bundle:true,nodePaths:[resolve('node_modules')],external:['/pay-wallet-v3-guard.mjs'],platform:'browser',format:'esm',minify:true,inject:['src/buffer-shim.mjs'],define:{global:'globalThis'},alias:{stream:'stream-browserify',crypto:'crypto-browserify','libsodium-wrappers-sumo':'./node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js'},outfile:'native-public/wallet.mjs',metafile:true}).then(r=>{if(Object.keys(r.metafile.inputs).some(p=>p.includes('@utxos/')))throw Error('Native bundle contains UTXOS');console.log('Native browser bundle has no UTXOS');});
