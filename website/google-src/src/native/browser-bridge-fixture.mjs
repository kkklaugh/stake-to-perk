// Local two-origin fixture. NEVER deploy; fake Google redirect and real
// browser origin/COOP/CSP behavior, using actual source modules. No chain send.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {nativeChainRead} from './chain-read.mjs';
import {randomBytes} from 'node:crypto';
const signer='http://127.0.0.1:18736',parent='http://localhost:18737',oauth='http://127.0.0.1:18738';
const subject='synthetic-subject-0000000000002',sessionId='synthetic-session-0000000000002',challenges=new Map();
let bound=null,delaySessionMs=0,sessionReads=0,providerFail=false;
const fixtureCredential='A'.repeat(43),fixtureVersion='B'.repeat(43),provider='http://127.0.0.1:18739/api/v1/';
const chainRead=nativeChainRead({fetcher:(url,options)=>{if(!url.startsWith('https://preprod.koios.rest/api/v1/'))throw Error('fixture-route');return fetch(provider+url.slice('https://preprod.koios.rest/api/v1/'.length),options);}});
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
 if(url.pathname==='/fixture-chain-fail'){providerFail=url.searchParams.get('fail')==='1';return json(res,{ok:true});}
 if(url.pathname.endsWith('/session')){
  sessionReads++;
  if(delaySessionMs)await new Promise(r=>setTimeout(r,delaySessionMs));
  return json(res,{subject,sessionId,bound:!!bound,address:bound,signingEnabled:true,transactionsEnabled:false,passkeyVerifiedCredentialId:fixtureCredential,passkeyVerificationVersion:fixtureVersion});
 }
 if(url.pathname.endsWith('/chain-read')){
  if(req.method!=='POST'||req.headers.origin!==signer||d.address!==bound||d.credentialId!==fixtureCredential||d.verificationVersion!==fixtureVersion)return json(res,{},403);
  try{return json(res,await chainRead({path:d.path,body:d.body,address:bound}));}catch{return json(res,{},503);}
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
 if(req.url==='/client-wallet.mjs')return text(res,200,'text/javascript',readFileSync('../client/wallet.mjs'));
 if(req.url==='/cors-probe')return text(res,200,'text/html','<!doctype html><title>Local CORS probe</title>',{'Content-Security-Policy':'default-src \'none\'; connect-src http://127.0.0.1:18739'});
 if(req.url==='/parent.mjs')return text(res,200,'text/javascript',`import {getNativeWalletProvider,clearNativeConnection} from '/bridge.mjs';import {WalletSession} from '/client-wallet.mjs'; const status=document.querySelector('#status'),wallet=new WalletSession();document.querySelector('#open').onclick=async()=>{status.textContent='connecting';const outcome=await wallet.connect({'dyad-native':getNativeWalletProvider()},'dyad-native');if(wallet.current){window.api=wallet.current.api;status.textContent='ready';}else{clearNativeConnection();status.textContent=outcome.state;}};document.querySelector('#check').onclick=async()=>{try{status.textContent=String(await window.api.getNetworkId());}catch{status.textContent='denied';}};document.querySelector('#close').onclick=()=>clearNativeConnection();`);
 return text(res,200,'text/html','<!doctype html><button id="open">Open signer</button><button id="check">Check network</button><button id="close">Close</button><p id="status">idle</p><script type="module" src="/parent.mjs"></script>',parentHeaders);
}).listen(18737,'127.0.0.1');
createServer((req,res)=>{
 if(req.url==='/fake-oauth'){res.writeHead(303,{'location':signer+'/mock-callback','Cross-Origin-Opener-Policy':'same-origin'});return res.end();}
 return text(res,200,'text/html','<!doctype html><title>Foreign fixture</title>',{'Cross-Origin-Opener-Policy':'same-origin-allow-popups'});
}).listen(18738,'127.0.0.1');
// Real browser cross-origin fetch cannot read this synthetic Koios endpoint:
 // intentionally omit Access-Control-Allow-Origin, exactly as observed on
 // actual Preprod GET responses. The fixed server-to-server adapter can.
 createServer((req,res)=>{
  const url=new URL(req.url,provider);
  if(providerFail)return json(res,{},503);
  if(url.pathname==='/api/v1/genesis')return json(res,[{networkmagic:'1',networkid:'Testnet',systemstart:1654041600}]);
  if(url.pathname==='/api/v1/tip')return json(res,[{block_no:100,abs_slot:1000,epoch_no:1,block_time:Math.floor(Date.now()/1000)}]);
  if(url.pathname==='/api/v1/address_info'&&req.method==='POST')return json(res,[]);
  return json(res,{},404);
 }).listen(18739,'127.0.0.1');
 console.log('Synthetic 2-origin bridge and CORS provider fixture ready');
