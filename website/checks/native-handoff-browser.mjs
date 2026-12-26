// Actual Chromium two distinct loopback origins (mobile/desktop), real parent
// DOM and same-tab module. Signer Google/Passkey and chain are synthetic only;
// no real credentials, accounts, private wallet files, money or external calls.
import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {createHash,randomBytes} from 'node:crypto';
import assert from 'node:assert/strict';
const root=resolve('website'),extras=resolve(root,'extras'),built=process.env.DYAD_FIXTURE_PUBLIC;if(!built)throw Error('DYAD_FIXTURE_PUBLIC');
const parent='http://localhost:18748',signer='http://127.0.0.1:18749',realParent='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app',protocol='dyad-native-read-handoff-v1',owner='00'+'12'.repeat(56),other='00'+'34'.repeat(56),network='preprod',version='dyad-evergreen-v1',h=x=>createHash('sha256').update(x).digest('hex'),rand=()=>randomBytes(32).toString('hex');
let starts=0,signerCompletes=0,signerRedeems=0,parentRedeems=0,snapshots=0,payReads=0,popups=0,transactionCalls=0,wrongCode=false,nextOwner=owner,down=false,active=new Map(),consumed=new Set();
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
  if(path===api+'terms')return reply({protocol,readOnly:true});
  if(path===api+'start'){
   starts++;const state=rand(),challenge=body.challenge,expiresAt=Date.now()+599000,ticket=rand()+'.'+'a'.repeat(43),startAuth='ab'.repeat(64);active.set(state,{state,challenge,expiresAt,ticket,startAuth,expectedOwner:body.expectedOwner,mode:body.mode});return reply({protocol,state,challenge,expiresAt,ticket,startAuth,mode:body.mode});
  }
  if(path===api+'redeem'){
   parentRedeems++;const a=active.get(body.state);if(!a||consumed.has(a.state)||!a.redeemed||a.code!==body.code||a.challenge!==h(body.verifier)||a.ticket!==body.ticket||a.address!==body.address||a.sessionBinding!==body.sessionBinding||a.credentialBinding!==body.credentialBinding||a.issuerSignature!==body.issuerSignature||a.expectedOwner&&a.expectedOwner!==body.address)return reply({code:'native-handoff-proof'},403);
   consumed.add(a.state);return reply({address:a.address,accessPass:'fixture-'+a.state,accessPassExpiresAt:Date.now()+1799000,readOnly:true});
  }
  if(path===api+'snapshot'){snapshots++;if(down)return reply({code:'native-handoff-chain'},503);return reply({verifiedPreprod:true,address:body.wallet.changeAddress,balanceCbor:'1a00989680',utxos:[]});}
  if(path==='/api/v2/evergreen')return reply({listings:[]});
  if(path==='/api/v2/evergreen/public-profile')return reply({profile:null});
  if(path==='/api/v2/evergreen/positions')return reply({groups:[]});
  if(path==='/api/v2/evergreen/pay-positions'){payReads++;assert(body.accessPass.startsWith('fixture-'));return reply({memberships:[]});}
  if(path==='/api/v2/evergreen/pay-portfolio-revoke')return reply({revoked:true});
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
 if(path==='/wallet')return send(res,200,`<!doctype html><meta charset=utf-8><meta name=referrer content=no-referrer><button id=consent>Google &amp; Passkey fixture consent</button><button id=cancel>Cancel</button><script>const p=new URLSearchParams(location.hash.slice(1));const flow={state:p.get('dyad-native-flow'),challenge:p.get('challenge'),expiresAt:Number(p.get('expiresAt')),startAuth:p.get('auth'),mode:p.get('mode')};history.replaceState(null,'','/wallet');document.querySelector('#consent').onclick=async()=>{const r=await fetch('/fixture/complete',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(flow)});const x=await r.json();location.assign(${JSON.stringify(parent+'/v2#dyad-native-return=')}+x.code)};document.querySelector('#cancel').onclick=()=>location.assign(${JSON.stringify(parent+'/v2')});</script>`,'text/html; charset=utf-8');
 if(path==='/fixture/complete'){
  const b=await read(req),a=active.get(b.state);assert(a&&a.challenge===b.challenge&&a.startAuth===b.startAuth&&a.expiresAt===b.expiresAt&&a.mode===b.mode);signerCompletes++;a.address=nextOwner;a.code=rand();a.sessionBinding=h('session'+a.state);a.credentialBinding=h('cred'+a.state);a.attestedAt=Date.now();a.issuerSignature='cd'.repeat(64);return send(res,200,{code:wrongCode?rand():a.code});
 }
 if(path==='/api/native-wallet/handoff/redeem'){
  if(req.headers.origin!==parent)return send(res,403,{code:'origin'});
  const cors={'Access-Control-Allow-Origin':parent,'Access-Control-Allow-Methods':'POST','Access-Control-Allow-Headers':'content-type','Vary':'Origin'};
  if(req.method==='OPTIONS')return send(res,204,'','application/json',cors);
  assert.equal(req.method,'POST');assert.equal(req.headers.cookie,undefined);assert.equal(req.headers.referer,undefined);signerRedeems++;
  const b=await read(req),a=active.get(b.state);if(!a||a.redeemed||a.code!==b.code||a.challenge!==h(b.verifier))return send(res,403,{code:'denied'},'application/json',cors);
  a.redeemed=true;return send(res,200,{state:a.state,challenge:a.challenge,address:a.address,expiresAt:a.expiresAt,sessionBinding:a.sessionBinding,credentialBinding:a.credentialBinding,proof:{signature:'aa',key:'bb'},issuerSignature:a.issuerSignature,attestedAt:a.attestedAt},'application/json',cors);
 }
 return send(res,404,{});
}).listen(18749,'127.0.0.1');
const chromium=(await import(process.env.DYAD_CHROMIUM_MODULE)).default,puppeteer=(await import(process.env.DYAD_PUPPETEER_MODULE)).default;
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'),executablePath:await chromium.executablePath(),headless:true});
try{
 const makePage=async(width,height,mobile)=>{const p=await browser.newPage();await p.setViewport({width,height,isMobile:mobile,hasTouch:mobile});await p.evaluateOnNewDocument(skew=>{Object.defineProperty(navigator,'language',{get:()=> 'zh-TW'});window.open=()=>{throw Error('unexpected popup');};if(skew){const now=Date.now.bind(Date);Date.now=()=>now()+skew;}},mobile?0:-75000);await p.setRequestInterception(true);p.on('request',r=>/^http:\/\/(localhost:18748|127\.0\.0\.1:18749)(\/|$)/.test(r.url())?r.continue():r.abort());p.on('popup',()=>popups++);p.on('pageerror',e=>console.error('fixture page error',e.message));p.on('console',m=>{if(m.type()==='error')console.error('fixture console',m.text());});p.on('response',r=>{if(r.status()>=400&&!['/api/google-wallet/config','/api/v2/autopay/terms'].includes(new URL(r.url()).pathname))console.error('fixture HTTP',r.status(),new URL(r.url()).pathname);});return p;};
 const launch=async p=>{await p.goto(parent+'/v2?view=subscriptions',{waitUntil:'domcontentloaded'});await p.click('#wallet-toggle');await p.waitForFunction(()=>!document.querySelector('#wallet-google').disabled);await p.click('#wallet-google');await p.waitForSelector('#consent');assert.equal(new URL(p.url()).origin,signer);assert.equal(new URL(p.url()).hash,'');};
 const returnFromSigner=async p=>{await p.click('#consent');await p.waitForFunction(()=>location.origin==='http://localhost:18748');await p.waitForSelector('#wallet-toggle');assert.equal(new URL(p.url()).hash,'');};
 const ready=async p=>{try{await p.waitForFunction(()=>document.querySelector('#wallet-toggle').textContent.includes('唯讀')||document.querySelector('#wallet-toggle').textContent.includes('read-only'),{timeout:15000});}catch(e){console.error('ready diagnostic',JSON.stringify(await p.evaluate(()=>({url:location.href,toggle:document.querySelector('#wallet-toggle')?.textContent,wallet:document.querySelector('#wallet-message')?.textContent,feedback:document.querySelector('#evergreen-feedback')?.textContent,banner:document.querySelector('#native-portfolio-title')?.textContent,pending:!!sessionStorage.getItem('dyad.native.read.handoff.v1'),owner:!!sessionStorage.getItem('dyad.native.read.last-owner.v1')}))),{starts,signerCompletes,signerRedeems,parentRedeems,snapshots,payReads});throw e;}await p.waitForFunction(()=>document.querySelector('#native-portfolio-banner').hidden);assert.equal(await p.evaluate(()=>location.hash),'');assert.equal(await p.evaluate(()=>globalThis.__DYAD_NATIVE_HANDOFF_RETURN__),undefined);};
 const mobile=await makePage(390,844,true);await launch(mobile);await returnFromSigner(mobile);await ready(mobile);assert.equal(starts,1);assert.equal(signerCompletes,1);assert.equal(signerRedeems,1);assert.equal(parentRedeems,1);assert(snapshots>0);assert(payReads>0);
 const desktop=await makePage(1440,900,false);await launch(desktop);await returnFromSigner(desktop);await ready(desktop);assert.equal(parentRedeems,2);
 const cancelled=await makePage(390,844,true);await launch(cancelled);await cancelled.click('#cancel');await cancelled.waitForFunction(()=>location.origin==='http://localhost:18748');await cancelled.waitForSelector('#wallet-toggle');await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);
 const bad=await makePage(390,844,true);wrongCode=true;await launch(bad);await returnFromSigner(bad);await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);wrongCode=false;
 // Existing expected owner preserved in tab-local storage across full pages.
 nextOwner=other;await launch(mobile);await returnFromSigner(mobile);await new Promise(r=>setTimeout(r,400));assert.equal(parentRedeems,2);
 // Explicit account switch intentionally signs a fresh switch start and installs the new owner.
 await mobile.click('#wallet-toggle');await mobile.waitForFunction(()=>!document.querySelector('#wallet-google').disabled);await mobile.waitForFunction(()=>[...document.querySelectorAll('#wallet-choices button')].some(b=>b.textContent==='切換 Google 帳號'));await mobile.evaluate(()=>[...document.querySelectorAll('#wallet-choices button')].find(b=>b.textContent==='切換 Google 帳號').click());await mobile.waitForSelector('#consent');await returnFromSigner(mobile);await ready(mobile);assert.equal(parentRedeems,3);assert.equal(await mobile.evaluate(()=>sessionStorage.getItem('dyad.native.read.last-owner.v1')),other);nextOwner=owner;
 // Callback in unrelated tab does not have verifier/state; no redemption.
 const otherTab=await makePage(1440,900,false);const before=signerRedeems;await otherTab.goto(parent+'/v2#dyad-native-return='+rand(),{waitUntil:'domcontentloaded'});await new Promise(r=>setTimeout(r,400));assert.equal(signerRedeems,before);assert.equal(new URL(otherTab.url()).hash,'');
 const failed=await makePage(390,844,true);down=true;await launch(failed);await returnFromSigner(failed);await failed.waitForFunction(()=>document.querySelector('#wallet-message').textContent.includes('暫時無法'),{timeout:15000});assert.equal(parentRedeems,4);down=false;
 assert.equal(popups,0);assert.equal(transactionCalls,0);
 console.log('PASS actual Chromium mobile390 and desktop1440 real V2 DOM, distinct local origins and browser CORS: one same-tab flow, fragment stripped, header/read-only subscriptions, no manual popup/proof, cancellation/wrong code/owner switch and other-tab replay denied. Synthetic signer/portfolio/provider, no real Google or funds.');
}finally{await browser.close();parentServer.close();signerServer.close();}
