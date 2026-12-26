// Local only, never deploy this fixture or expose browser credential material.
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {resolve} from 'node:path';
const result=await build({entryPoints:['src/native/passkey-probe-client.mjs'],bundle:true,nodePaths:[resolve('node_modules')],external:['/pay-wallet-v3-guard.mjs'],platform:'browser',format:'esm',minify:true,inject:['src/buffer-shim.mjs'],define:{global:'globalThis'},alias:{stream:'stream-browserify',crypto:'crypto-browserify','libsodium-wrappers-sumo':'./node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js'},write:false});
createServer((req,res)=>{
 if(req.url==='/probe.mjs'){res.writeHead(200,{'content-type':'text/javascript','cache-control':'no-store'});return res.end(result.outputFiles[0].contents);}
 res.writeHead(200,{'content-type':'text/html','cache-control':'no-store','Content-Security-Policy':"default-src 'none';script-src 'self' 'wasm-unsafe-eval';connect-src 'self';frame-ancestors 'none';base-uri 'none'"});
 return res.end('<!doctype html><title>Local passkey capability fixture</title><button id="run">Run synthetic passkey capability</button><pre id="result"></pre><script type="module" src="/probe.mjs"></script>');
}).listen(18739,'127.0.0.1',()=>console.log('Local synthetic passkey capability fixture ready'));
