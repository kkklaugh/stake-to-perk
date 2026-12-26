// Local two-origin fixture. NEVER deploy; fake Google redirect and real
// browser origin/COOP/CSP behavior, using actual source modules. No chain send.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {randomBytes} from 'node:crypto';
const signer='http://127.0.0.1:18736',parent='http://localhost:18737',oauth='http://127.0.0.1:18738';
const subject='synthetic-subject-0000000000002',sessionId='synthetic-session-0000000000002',challenges=new Map();
let bound=null,delaySessionMs=0,sessionReads=0;
const pin={signer,parent,enabled:true,project:'synthetic',dbHost:null,dbPort:6543,dbCaSha256:null},fixturePin='export const nativePin=Object.freeze('+JSON.stringify(pin)+');';
const plugins=[{name:'fixture-only-local-pins',setup(b){b.onResolve({filter:/(?:native-wallet-pins|pins)\.mjs$/},args=>args.path==='./pins.mjs'||args.path==='./native-wallet-pins.mjs'?{path:'fixture-pin',namespace:'fixture'}:null);b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixturePin,loader:'js'}));
 b.onLoad({filter:/native-wallet-bridge\.mjs$/},args=>({contents:readFileSync(args.path,'utf8').replace('REQUEST_TIMEOUT_MS=120000','REQUEST_TIMEOUT_MS=2000'),loader:'js',resolveDir:resolve('../extras')}));}}];
const common={bundle:true,nodePaths:[resolve('node_modules')],external:['/pay-wallet-v3-guard.mjs'],platform:'browser',format:'esm',minify:true,write:false,plugins,inject:['src/buffer-shim.mjs'],define:{global:'globalThis'},alias:{stream:'stream-browserify',crypto:'crypto-browserify','libsodium-wrappers-sumo':'./node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js'}};
const [wallet,bridge]=await Promise.all([
 build({...common,entryPoints:['src/native/wallet-ui.mjs']}),
 build({...common,entryPoints:['../extras/native-wallet-bridge.mjs']})
]);
const signerHeaders=JSON.parse(readFileSync('vercel.json')).routes[0].headers;
const parentHeaders=JSON.parse(readFileSync('../vercel.json')).routes.find(x=>x.src==='/v2/?').headers;
const text=(res,status,type,body,headers={})=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store',...headers});res.end(body);};
const json=(res,x,s=200)=>text(res,s,'application/json',JSON.stringify(x));
createServer(async(req,res)=>{
 const url=new URL(req.url,signer);
 if(url.pathname==='/wallet')return text(res,200,'text/html',readFileSync('src/native/wallet.html'),signerHeaders);
 if(url.pathname==='/wallet.css')return text(res,200,'text/css',readFileSync('src/native/wallet.css'));
 if(url.pathname==='/wallet.mjs')return text(res,200,'text/javascript',wallet.outputFiles[0].contents);
 if(url.pathname==='/mock-callback'){res.writeHead(303,{'location':signer+'/wallet','set-cookie':'fixture-login=1; HttpOnly; SameSite=Lax; Path=/','Cross-Origin-Opener-Policy':'same-origin'});return res.end();}
 if(!req.headers.cookie?.includes('fixture-login=1'))return json(res,{},401);
 const parts=[];for await(const b of req)parts.push(b);let d={};try{d=JSON.parse(Buffer.concat(parts).toString()||'{}');}catch{return json(res,{},400);}
 // Synthetic test controls only; not part of deployment. Count attempted
 // RPC identity reads and optionally delay the first to test channel fencing.
 if(url.pathname==='/fixture-delay'){
  const ms=Number(url.searchParams.get('ms'));if(![0,500,3500].includes(ms))return json(res,{},400);
  delaySessionMs=ms;sessionReads=0;return json(res,{ok:true});
 }
 if(url.pathname==='/fixture-stat')return json(res,{sessionReads});
 if(url.pathname.endsWith('/session')){
  sessionReads++;
  if(delaySessionMs)await new Promise(r=>setTimeout(r,delaySessionMs));
  return json(res,{subject,sessionId,bound:!!bound,address:bound,signingEnabled:true});
 }
 if(url.pathname.endsWith('/binding/challenge')){
  if(!/^00[0-9a-f]{112}$/.test(d.address)||bound&&d.address!==bound)return json(res,{},403);
  const nonce=randomBytes(32).toString('base64url'),payload=Buffer.from(JSON.stringify(['Dyad native wallet binding v1',signer,subject,sessionId,d.address,nonce]));
  challenges.set(nonce,{address:d.address,payload});return json(res,{nonce,payload:payload.toString('hex')});
 }
 if(url.pathname.endsWith('/binding/verify')){
  const c=challenges.get(d.nonce);challenges.delete(d.nonce);
  if(!c||c.address!==d.address||!verifyWalletProof(d.proof,d.address,c.payload)||bound&&bound!==d.address)return json(res,{},403);
  bound=d.address;return json(res,{address:bound});
 }
 return json(res,{},404);
}).listen(18736,'127.0.0.1');
createServer((req,res)=>{
 if(req.url==='/bridge.mjs')return text(res,200,'text/javascript',bridge.outputFiles[0].contents);
 if(req.url==='/parent.mjs')return text(res,200,'text/javascript',`import {getNativeWalletProvider,clearNativeConnection} from '/bridge.mjs'; const status=document.querySelector('#status');document.querySelector('#open').onclick=async()=>{status.textContent='connecting';try{window.api=await getNativeWalletProvider().enable();status.textContent='ready';}catch{status.textContent='denied';}};document.querySelector('#check').onclick=async()=>{try{status.textContent=String(await window.api.getNetworkId());}catch{status.textContent='denied';}};document.querySelector('#close').onclick=()=>clearNativeConnection();`);
 return text(res,200,'text/html','<!doctype html><button id="open">Open signer</button><button id="check">Check network</button><button id="close">Close</button><p id="status">idle</p><script type="module" src="/parent.mjs"></script>',parentHeaders);
}).listen(18737,'127.0.0.1');
createServer((req,res)=>{
 if(req.url==='/fake-oauth'){res.writeHead(303,{'location':signer+'/mock-callback','Cross-Origin-Opener-Policy':'same-origin'});return res.end();}
 return text(res,200,'text/html','<!doctype html><title>Foreign fixture</title>',{'Cross-Origin-Opener-Policy':'same-origin-allow-popups'});
}).listen(18738,'127.0.0.1');
console.log('Synthetic 2-origin bridge fixture ready');
