// Local browser fixture only: actual e849-derived V2 DOM and code, synthetic
// wallet bridge/API. No real Google, wallet, network transaction or protected data.
import {createServer} from 'node:http';
import {readFileSync,existsSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
const deps=process.env.DYAD_FIXTURE_PUBLIC;
if(!deps)throw Error('DYAD_FIXTURE_PUBLIC must point to locally built dependency assets');
const root=resolve('website'),extras=resolve(root,'extras'),origin='http://localhost:18747';
const bridge=`
export const nativeWalletId='dyad-native';export const nativeWalletAvailable=()=>true;
let reject,resolveProof;window.__fixture={signs:0,focus:0,clears:0,tx:0};
export const focusNativeConnection=()=>{window.__fixture.focus++;return true;};
export const clearNativeConnection=()=>{window.__fixture.clears++;reject?.(Error('wallet-disconnected'));reject=null;resolveProof=null;};
window.__approve=()=>{resolveProof?.({signature:'fixture',key:'fixture'});resolveProof=null;reject=null;};
export const getNativeWalletProvider=()=>({name:'Dyad fixture',enable:async()=>({getNetworkId:async()=>0,getChangeAddress:async()=>'00'+'ab'.repeat(56),getUsedAddresses:async()=>['00'+'ab'.repeat(56)],getUtxos:async()=>[],getBalance:async()=>'00',signTx:async()=>{window.__fixture.tx++;throw Error('forbidden');},submitTx:async()=>{window.__fixture.tx++;throw Error('forbidden');},signData:async()=>{window.__fixture.signs++;return new Promise((r,j)=>{resolveProof=r;reject=j;});}})});
`;
let challenges=0,proofs=0;
const reply=(res,status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type,'Cache-Control':'no-store'});res.end(typeof data==='string'||Buffer.isBuffer(data)?data:JSON.stringify(data));};
const version='dyad-evergreen-v1',network='preprod';
const server=createServer(async(req,res)=>{
 const url=new URL(req.url,origin),path=url.pathname;
 if(path==='/v2')return reply(res,200,readFileSync(resolve(extras,'v2-merchant.html')),'text/html; charset=utf-8');
 if(path==='/native-wallet-bridge.mjs')return reply(res,200,bridge,'text/javascript');
 if(path.startsWith('/api/')){
  if(path==='/api/v2/evergreen/challenge'){challenges++;return reply(res,200,{version,network,challenge:'fixture',message:'00'});}
  if(path==='/api/v2/evergreen/prove'){proofs++;return reply(res,200,{version,network,accessPass:'fixture-only',accessPassExpiresAt:Date.now()+3600000});}
  if(path==='/api/v2/evergreen')return reply(res,200,{version,network,listings:[]});
  if(path==='/api/v2/evergreen/public-profile')return reply(res,200,{version,network,profile:null});
  if(path==='/api/v2/evergreen/positions')return reply(res,200,{version,network,groups:[]});
  if(path==='/api/v2/evergreen/pay-positions')return reply(res,200,{version,network,memberships:[]});
  if(path==='/api/v2/autopay/terms'||path==='/api/v3/pay-wallet/terms')return reply(res,404,{code:'autopay-disabled'});
  if(path==='/api/demo-creator')return reply(res,200,{network,registered:false,delegated:false});
  if(path==='/api/google-wallet/config')return reply(res,404,{});
  if(path==='/api/v2/evergreen/pay-portfolio-revoke')return reply(res,200,{version,network});
  return reply(res,404,{code:'not-found'});
 }
 if(path==='/wallet.mjs')return reply(res,200,readFileSync(resolve(root,'client/wallet.mjs')),'text/javascript');
 if(path==='/evergreen-policy.mjs')return reply(res,200,readFileSync(resolve(root,'core/scripts/evergreen-policy.mjs')),'text/javascript');
 // The exact hotfix's unbundled V2 source and CSS; other generated dependencies
 // come from pinned local build, not any live site.
 const name=path.slice(1),source=resolve(extras,name),built=resolve(deps,name);
 const f=name==='parity/merge-witness.mjs'?resolve(deps,'../.work/off-chain/dist/client',name):(name==='v2.pay-wallet-ledger.mjs'||name.includes('/'))?built:existsSync(source)?source:built;
 if(!name.includes('..')&&existsSync(f)){const type=extname(f)==='.css'?'text/css':extname(f)==='.mjs'||extname(f)==='.js'?'text/javascript':'application/octet-stream';return reply(res,200,readFileSync(f),type);}
 return reply(res,404,'missing','text/plain');
}).listen(18747,'127.0.0.1');
const chromium=(await import(process.env.DYAD_CHROMIUM_MODULE)).default;
const puppeteer=(await import(process.env.DYAD_PUPPETEER_MODULE)).default;
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'),executablePath:await chromium.executablePath(),headless:true});
try{
 const page=await browser.newPage();await page.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'zh-TW'}));await page.setViewport({width:390,height:844,isMobile:true,hasTouch:true});
 await page.setRequestInterception(true);page.on('request',r=>r.url().startsWith(origin)?r.continue():r.abort());
 const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message);});page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text());});page.on('response',r=>{if(r.status()>=400)console.error('HTTP',r.status(),new URL(r.url()).pathname);});
 const connect=async()=>{
  await page.click('#wallet-toggle');await page.waitForFunction(()=>!document.querySelector('#wallet-google').disabled,{timeout:5000});await page.click('#wallet-google');
  await page.waitForSelector('#native-portfolio-banner:not([hidden])');
  await page.waitForFunction(()=>document.querySelector('#native-portfolio-title').textContent.includes('錢包已連接'));
 };
 await page.goto(origin+'/v2?view=subscriptions',{waitUntil:'domcontentloaded'});await connect();
 assert.equal(await page.evaluate(()=>window.__fixture.signs),0);assert.equal(challenges,0);
 await page.click('#native-portfolio-action');await page.waitForFunction(()=>window.__fixture.signs===1);
 assert((await page.$eval('#native-portfolio-title',n=>n.textContent)).includes('等待錢包確認'));
 await page.click('#native-portfolio-action');assert.equal(await page.evaluate(()=>window.__fixture.focus),1);assert.equal(await page.evaluate(()=>window.__fixture.signs),1);
 await page.evaluate(()=>window.__approve());await page.waitForFunction(()=>document.querySelector('#native-portfolio-banner').hidden);
 assert.equal(challenges,1);assert.equal(proofs,1);assert.equal(await page.evaluate(()=>window.__fixture.tx),0);
 await page.reload({waitUntil:'domcontentloaded'});await connect();await page.click('#native-portfolio-action');await page.waitForFunction(()=>window.__fixture.signs===1);
 await page.evaluate(()=>{const real=Date.now.bind(Date);Date.now=()=>real()+91000;document.dispatchEvent(new Event('visibilitychange'));});
 await page.waitForFunction(()=>document.querySelector('#native-portfolio-title').textContent.includes('驗證等候逾時'));
 assert.equal(await page.evaluate(()=>window.__fixture.tx),0);assert.equal(proofs,1);assert.equal(await page.evaluate(()=>window.__fixture.signs),1);
 await page.click('#native-portfolio-action');await page.waitForSelector('#wallet-chooser[open]');
 assert.equal(errors.length,0,errors.join('; '));
 const desktop=await browser.newPage();await desktop.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'language',{get:()=> 'en-US'}));await desktop.setViewport({width:1440,height:900});
 await desktop.setRequestInterception(true);desktop.on('request',r=>r.url().startsWith(origin)?r.continue():r.abort());
 await desktop.goto(origin+'/v2?view=subscriptions',{waitUntil:'domcontentloaded'});await desktop.click('#wallet-toggle');await desktop.waitForFunction(()=>!document.querySelector('#wallet-google').disabled);await desktop.click('#wallet-google');
 await desktop.waitForSelector('#native-portfolio-banner:not([hidden])');assert.equal(await desktop.evaluate(()=>window.__fixture.signs),0);
 await desktop.click('#native-portfolio-action');await desktop.waitForFunction(()=>window.__fixture.signs===1);await desktop.click('#native-portfolio-action');assert.equal(await desktop.evaluate(()=>window.__fixture.focus),1);assert.equal(await desktop.evaluate(()=>window.__fixture.signs),1);
 await desktop.evaluate(()=>window.__approve());await desktop.waitForFunction(()=>document.querySelector('#native-portfolio-banner').hidden);assert.equal(await desktop.evaluate(()=>window.__fixture.tx),0);
 console.log('Actual Chromium 390px mobile / 1440px desktop V2 DOM, synthetic native bridge: no hidden proof on connect, explicit message once, return-focus not duplicate, verified state clears banner, suspended timer wall-deadline safe reconnect; no transaction PASS');
}finally{await browser.close();server.close();}
