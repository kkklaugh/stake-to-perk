// Actual Chromium two distinct loopback origins (mobile/desktop), real parent
// DOM and same-tab module. Signer Google/Passkey and chain are synthetic only;
// no real credentials, accounts, private wallet files, money or external calls.
import {createServer} from 'node:http';
import {readFileSync,existsSync,mkdtempSync,copyFileSync,symlinkSync,rmSync,mkdirSync} from 'node:fs';
import {resolve,extname,join} from 'node:path';
import {createHash,randomBytes,generateKeyPairSync,sign,verify} from 'node:crypto';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {createEvergreen,emptyEvergreen,checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
import {nativeHandoffParentIssuer} from '../core/scripts/native-handoff.mjs';
const root=resolve('website'),extras=resolve(root,'extras'),built=process.env.DYAD_FIXTURE_PUBLIC;if(!built)throw Error('DYAD_FIXTURE_PUBLIC');
const parent='http://localhost:18748',signer='http://127.0.0.1:18749',realParent='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app',protocol='dyad-native-read-handoff-v1',network='preprod',version='dyad-evergreen-v1',h=x=>createHash('sha256').update(x).digest('hex'),rand=()=>randomBytes(32).toString('hex');
const signerProtocolPath=process.env.DYAD_SIGNER_PROTOCOL_MODULE;if(!signerProtocolPath)throw Error('DYAD_SIGNER_PROTOCOL_MODULE');
const signerProtocol=await import(pathToFileURL(signerProtocolPath).href),require=createRequire(join(root,'google-src/package.json')),cbor=require('cbor'),{blake2b}=require('@noble/hashes/blake2b');
const parentIssuerKey=generateKeyPairSync('ed25519'),signerIssuerKey=generateKeyPairSync('ed25519'),rawPublic=k=>k.export({format:'der',type:'spki'}).subarray(-32).toString('hex'),rawSeed=k=>k.export({format:'der',type:'pkcs8'}).subarray(-32).toString('hex'),pin={parentPublicKey:rawPublic(parentIssuerKey.publicKey),signerPublicKey:rawPublic(signerIssuerKey.publicKey)};
const issuer=nativeHandoffParentIssuer({DYAD_NATIVE_READ_HANDOFF_PARENT_SEED:rawSeed(parentIssuerKey.privateKey),DYAD_NATIVE_READ_HANDOFF_SIGNER_PUBLIC_KEY:pin.signerPublicKey},pin);assert(issuer);
function createWallet(){const {privateKey,publicKey}=generateKeyPairSync('ed25519'),pub=publicKey.export({format:'der',type:'spki'}).subarray(-32),address='00'+Buffer.from(blake2b(pub,{dkLen:28})).toString('hex')+rand().slice(0,56);return {address,proof(message){const data=Buffer.from(message),header=cbor.encode(new Map([[1,-8],['address',Buffer.from(address,'hex')]]));return {signature:cbor.encode([header,new Map([['hashed',false]]),data,sign(null,cbor.encode(['Signature1',header,Buffer.alloc(0),data]),privateKey)]).toString('hex'),key:cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,pub]])).toString('hex')};}};}
const wallet1=createWallet(),wallet2=createWallet(),owner=wallet1.address,other=wallet2.address;
mkdirSync(join(root,'.work'),{recursive:true});const temp=mkdtempSync(join(root,'.work/native-handoff-combined-'));copyFileSync(join(root,'gate/dyad-preprod-gate/api/wallet-proof.mjs'),join(temp,'wallet-proof.mjs'));symlinkSync(join(root,'google-src/node_modules'),join(temp,'node_modules'),'dir');const {verifyWalletProof}=await import(pathToFileURL(join(temp,'wallet-proof.mjs')).href);
let starts=0,signerCompletes=0,signerRedeems=0,parentRedeems=0,snapshots=0,payReads=0,popups=0,transactionCalls=0,wrongCode=false,nextOwner=owner,down=false,active=new Map(),state=emptyEvergreen(),revision=0;
const store={async read(){return {state:structuredClone(state),version:revision};},async write(v,s){if(v!==revision)return false;state=checkEvergreenState(structuredClone(s));revision++;return true;}};
const realHandler=createEvergreen({store,secret:randomBytes(32),verifyProof:verifyWalletProof,chain:{observeMany:async()=>new Map()},nativeHandoffConfig:{issuer,snapshot:async address=>{snapshots++;if(down)throw Error('provider');return {network,verifiedPreprod:true,address,balanceCbor:'1a00989680',utxos:[]};}}});

const send=(res,status,data,type='application/json',headers={})=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...headers});res.end(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));};
const read=async req=>{const a=[];for await(const x of req)a.push(x);return JSON.parse(Buffer.concat(a).toString('utf8')||'{}');};
const api='/api/v2/evergreen/native-handoff-';
const parentServer=createServer(async(req,res)=>{
 const u=new URL(req.url,parent),path=u.pathname;
 if(path==='/v2'||path==='/v2/merchant'){
  const html=readFileSync(resolve(extras,'v2.html'),'utf8').replaceAll(realParent,parent);
  const script=/<script>([\s\S]*?)<\/script>/.exec(html)[1],hash=createHash('sha256').update(script).digest('base64');
  return send(res,200,html,'text/html; charset=utf-8',{'Content-Security-Policy':`default-src 'none'; script-src 'self' 'wasm-unsafe-eval' 'sha256-${hash}'; style-src 'self'; connect-src 'self' ${signer}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`});
 }
 if(path==='/native-wallet-pins.mjs')return send(res,200,`export const nativePin={enabled:true,parent:${JSON.stringify(parent)},signer:${JSON.stringify(signer)}};`,'text/javascript');
 if(path==='/wallet.mjs')return send(res,200,readFileSync(resolve(root,'client/wallet.mjs')),'text/javascript');
 if(path==='/evergreen-policy.mjs')return send(res,200,readFileSync(resolve(root,'core/scripts/evergreen-policy.mjs')),'text/javascript');
 if(path.startsWith('/api/')){
  const body=req.method==='POST'?await read(req):{},reply=(value,status=200)=>send(res,status,{network,version,...value});
  if(path.startsWith(api)||path==='/api/v2/evergreen/pay-positions'||path==='/api/v2/evergreen/pay-portfolio-revoke'){
   if(req.method==='POST'&&req.headers.origin!==parent)return reply({code:'origin'},403);
   if(path===api+'start')starts++;if(path===api+'redeem')parentRedeems++;if(path==='/api/v2/evergreen/pay-positions')payReads++;
   const r=await realHandler(new Request(realParent+path,{method:req.method,headers:req.method==='POST'?{origin:realParent,'content-type':'application/json','sec-fetch-site':'same-origin','sec-fetch-mode':'cors'}:{},...(req.method==='POST'?{body:JSON.stringify(body)}:{})}));
   const data=await r.json();if(path===api+'start'&&r.ok)active.set(data.state,{...data,expectedOwner:body.expectedOwner});return send(res,r.status,data);
  }
  if(path==='/api/v2/evergreen')return reply({listings:[]});
  if(path==='/api/v2/evergreen/public-profile')return reply({profile:null});
  if(path==='/api/v2/evergreen/positions')return reply({groups:[]});
  if(path==='/api/v2/autopay/terms'||path==='/api/v3/pay-wallet/terms')return reply({code:'autopay-disabled'},404);
  if(path==='/api/demo-creator')return reply({registered:false,delegated:false});
  if(path==='/api/google-wallet/config')return reply({},404);
  if(/(?:quote|assemble|challenge|prove|submit)/.test(path))transactionCalls++;
  return reply({code:'not-found'},404);
 }
 const name=path.slice(1),source=resolve(extras,name),file= name==='parity/merge-witness.mjs'?resolve(built,'../.work/off-chain/dist/client',name):(name==='v2.pay-wallet-ledger.mjs'||name.includes('/'))?resolve(built,name):existsSync(source)?source:resolve(built,name);
 if(!name.includes('..')&&existsSync(file))return send(res,200,readFileSync(file),extname(file)==='.css'?'text/css':extname(file)==='.mjs'||extname(file)==='.js'?'text/javascript':'application/octet-stream');
 return send(res,404,'missing','text/plain');
}).listen(18748,'127.0.0.1');
const signerServer=createServer(async(req,res)=>{
 const u=new URL(req.url,signer),path=u.pathname;
 if(path==='/fixture/read-handoff-protocol.mjs')return send(res,200,readFileSync(signerProtocolPath),'text/javascript');
 if(path==='/fixture/pins.mjs')return send(res,200,`export const nativePin={parent:${JSON.stringify(realParent)},signer:'https://dyad-native-wallet-preprod.vercel.app'};`,'text/javascript');
 if(path==='/wallet')return send(res,200,`<!doctype html><meta charset=utf-8><meta name=referrer content=no-referrer><button id=consent disabled>Google &amp; Passkey fixture consent</button><button id=cancel>Cancel</button><script type=module>import {captureReadHandoff} from '/fixture/read-handoff-protocol.mjs';const flow=captureReadHandoff({location,history,storage:sessionStorage});if(!flow)throw Error('invalid flow');const button=document.querySelector('#consent');button.disabled=false;button.onclick=async()=>{const r=await fetch('/fixture/complete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(flow)});const x=await r.json();location.assign(${JSON.stringify(parent+'/v2#dyad-native-return=')}+x.code)};document.querySelector('#cancel').onclick=()=>location.assign(${JSON.stringify(parent+'/v2')});</script>`,'text/html; charset=utf-8');
 if(path==='/fixture/complete'){
  const b=await read(req),a=active.get(b.state);assert(a&&a.challenge===b.challenge&&a.startAuth===b.startAuth&&a.expiresAt===b.expiresAt&&a.mode===b.mode);assert(verify(null,Buffer.from(signerProtocol.handoffStartMessage(b)),parentIssuerKey.publicKey,Buffer.from(b.startAuth,'hex')));signerCompletes++;a.address=nextOwner;a.code=rand();a.sessionBinding=h('session'+a.state);a.credentialBinding=h('cred'+a.state);const w=a.address===owner?wallet1:wallet2;a.proof=w.proof(signerProtocol.readHandoffMessage(b,a.address,a.sessionBinding,a.credentialBinding));return send(res,200,{code:wrongCode?rand():a.code});
 }
 if(path==='/api/native-wallet/handoff/redeem'){
  if(req.headers.origin!==parent)return send(res,403,{code:'origin'});
  const cors={'Access-Control-Allow-Origin':parent,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type','Vary':'Origin'};
  if(req.method==='OPTIONS')return send(res,204,'','application/json',cors);
  assert.equal(req.method,'POST');assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.referer,undefined);signerRedeems++;
  const b=await read(req),a=active.get(b.state);if(!a||a.redeemed||a.code!==b.code||a.challenge!==h(b.verifier))return send(res,403,{code:'denied'},'application/json',cors);
  a.redeemed=true;a.attestedAt=Date.now();a.issuerSignature=sign(null,Buffer.from(signerProtocol.handoffIssuerMessage(a,h(a.code),h(JSON.stringify([a.proof.signature,a.proof.key])))),signerIssuerKey.privateKey).toString('hex');return send(res,200,{state:a.state,challenge:a.challenge,address:a.address,expiresAt:a.expiresAt,sessionBinding:a.sessionBinding,credentialBinding:a.credentialBinding,proof:a.proof,issuerSignature:a.issuerSignature,attestedAt:a.attestedAt},'application/json',cors);
 }
 return send(res,404,{});
}).listen(18749,'127.0.0.1');
const chromium=(await import(process.env.DYAD_CHROMIUM_MODULE)).default,puppeteer=(await import(process.env.DYAD_PUPPETEER_MODULE)).default;
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'),executablePath:await chromium.executablePath(),headless:true});
try{
 const makePage=async(width,height,mobile)=>{const p=await browser.newPage();await p.setViewport({width,height,isMobile:mobile,hasTouch:mobile});await p.evaluateOnNewDocument(skew=>{Object.defineProperty(navigator,'language',{get:()=> 'zh-TW'});window.open=()=>{throw Error('unexpected popup');};if(skew){const now=Date.now.bind(Date);Date.now=()=>now()+skew;}},mobile?0:-75000);await p.setRequestInterception(true);p.on('request',r=>/^http:\/\/(localhost:18748|127\.0\.0\.1:18749)(\/|$)/.test(r.url())?r.continue():r.abort());p.on('popup',()=>popups++);p.on('pageerror',e=>console.error('fixture page error',e.message));p.on('console',m=>{if(m.type()==='error')console.error('fixture console',m.text());});p.on('response',r=>{if(r.status()>=400&&!['/api/google-wallet/config','/api/v2/autopay/terms'].includes(new URL(r.url()).pathname))console.error('fixture HTTP',r.status(),new URL(r.url()).pathname);});return p;};
 const launch=async p=>{await p.goto(parent+'/v2?view=subscriptions',{waitUntil:'domcontentloaded'});await p.click('#wallet-toggle');await p.waitForFunction(()=>!document.querySelector('#wallet-google').disabled);await p.click('#wallet-google');await p.waitForFunction(()=>document.querySelector('#consent')&&!document.querySelector('#consent').disabled);assert.equal(new URL(p.url()).origin,signer);assert.equal(new URL(p.url()).hash,'');};
 const returnFromSigner=async p=>{await p.click('#consent');await p.waitForFunction(()=>location.origin==='http://localhost:18748');await p.waitForSelector('#wallet-toggle');assert.equal(new URL(p.url()).hash,'');};
 const ready=async p=>{try{await p.waitForFunction(()=>document.querySelector('#wallet-toggle').textContent.includes('唯讀')||document.querySelector('#wallet-toggle').textContent.includes('read-only'),{timeout:15000});}catch(e){console.error('ready diagnostic',JSON.stringify(await p.evaluate(()=>({url:location.href,toggle:document.querySelector('#wallet-toggle')?.textContent,wallet:document.querySelector('#wallet-message')?.textContent,feedback:document.querySelector('#evergreen-feedback')?.textContent,banner:document.querySelector('#native-portfolio-title')?.textContent,pending:!!sessionStorage.getItem('dyad.native.read.handoff.v1'),owner:!!sessionStorage.getItem('dyad.native.read.last-owner.v1')}))),{starts,signerCompletes,signerRedeems,parentRedeems,snapshots,payReads});throw e;}await p.waitForFunction(()=>document.querySelector('#native-portfolio-banner').hidden);assert.equal(await p.evaluate(()=>location.hash),'');assert.equal(await p.evaluate(()=>globalThis.__DYAD_NATIVE_HANDOFF_RETURN__),undefined);};
 const mobile=await makePage(390,844,true);await launch(mobile);await returnFromSigner(mobile);await ready(mobile);assert.equal(starts,1);assert.equal(signerCompletes,1);assert.equal(signerRedeems,1);assert.equal(parentRedeems,1);assert(snapshots>0);assert(payReads>0);
 const desktop=await makePage(1440,900,false);await launch(desktop);await returnFromSigner(desktop);await ready(desktop);assert.equal(parentRedeems,2);
 const cancelled=await makePage(390,844,true);await launch(cancelled);await cancelled.click('#cancel');await cancelled.waitForFunction(()=>location.origin==='http://localhost:18748');await cancelled.waitForSelector('#wallet-toggle');await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);
 const bad=await makePage(390,844,true);wrongCode=true;await launch(bad);await returnFromSigner(bad);await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);wrongCode=false;
 // Existing expected owner preserved in tab-local storage across full pages.
 nextOwner=other;await launch(mobile);await returnFromSigner(mobile);await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);
 // Explicit account switch intentionally signs a fresh switch start and installs the new owner.
 await mobile.click('#wallet-toggle');await mobile.waitForFunction(()=>!document.querySelector('#wallet-google').disabled);await mobile.waitForFunction(()=>[...document.querySelectorAll('#wallet-choices button')].some(b=>b.textContent==='切換 Google 帳號'));await mobile.evaluate(()=>[...document.querySelectorAll('#wallet-choices button')].find(b=>b.textContent==='切換 Google 帳號').click());await mobile.waitForFunction(()=>document.querySelector('#consent')&&!document.querySelector('#consent').disabled);await returnFromSigner(mobile);await ready(mobile);assert.equal(parentRedeems,3);assert.equal(await mobile.evaluate(()=>sessionStorage.getItem('dyad.native.read.last-owner.v1')),other);nextOwner=owner;
 // Callback in unrelated tab does not have verifier/state; no redemption.
 const otherTab=await makePage(1440,900,false);const before=signerRedeems;await otherTab.goto(parent+'/v2#dyad-native-return='+rand(),{waitUntil:'domcontentloaded'});await new Promise(r=>setTimeout(r,400));assert.equal(signerRedeems,before);assert.equal(new URL(otherTab.url()).hash,'');
 const failed=await makePage(390,844,true);down=true;await launch(failed);await returnFromSigner(failed);await failed.waitForFunction(()=>document.querySelector('#wallet-message').textContent.includes('暫時無法'),{timeout:15000});assert.equal(parentRedeems,4);down=false;
 assert.equal(popups,0);assert.equal(transactionCalls,0);
 assert.equal(state.nativeReadSessions?.length>0,true);assert.equal((state.paySessions??[]).length,0);console.log('PASS combined exact parent route + real V2 DOM + actual signer protocol capture/CIP8/Ed25519 canonical bytes over two distinct browser origins, mobile390/desktop1440 -75s, read-only header/portfolio and actual parent CAS, fragment strip, no popup, wrong code/owner/other-tab/cancellation/provider failure. Synthetic Google/Passkey and signer storage/chain; no real funds.');
}finally{await browser.close();parentServer.close();signerServer.close();rmSync(temp,{recursive:true,force:true});}
