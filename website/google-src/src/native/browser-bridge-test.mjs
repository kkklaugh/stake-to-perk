import assert from 'node:assert/strict';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'&&x!=='--disable-site-isolation-trials').map(x=>x.replace(',IsolateOrigins,site-per-process','')),executablePath:await chromium.executablePath(),headless:true});
const password='synthetic browser test passphrase only';
try{
 const page=await browser.newPage();
 await page.goto('http://localhost:18737/cors-probe');
 let corsMessage=false;const onConsole=m=>{if(m.text().includes('CORS policy'))corsMessage=true;};page.on('console',onConsole);
 const corsBlocked=await page.evaluate(async()=>{try{await fetch('http://127.0.0.1:18739/api/v1/genesis');return false;}catch(e){return e.name==='TypeError';}});
 assert(corsBlocked);page.off('console',onConsole);
 console.log('Actual Chromium direct cross-origin provider read without ACAO rejected (fixture).');
 const popup=async (page,click)=>{const p=browser.waitForTarget(t=>t.opener()===page.target());await page.click(click);return (await p).page();};
 await page.goto('http://localhost:18737/v2');
 const sign=await popup(page,'#open');
 await sign.waitForSelector('#standalone-login:not([hidden])');
 assert.equal(await sign.evaluate(()=>!!window.opener),true);
 assert.equal(await sign.$eval('#google',n=>n.hidden),true);
 // No opener in standalone: actual noopener hyperlink, then simulated Google
 // navigation through strict same-origin COOP and back to same signer origin.
 const prior=new Set((await browser.pages()).map(p=>p.target()));
 await sign.click('#standalone-login');
 const newTarget=await browser.waitForTarget(t=>t.type()==='page'&&!prior.has(t));
 const auth=await newTarget.page();await auth.waitForSelector('#google:not([hidden])');
 assert.equal(await auth.evaluate(()=>!!window.opener),false);
 await auth.goto('http://127.0.0.1:18738/fake-oauth');
 await auth.waitForSelector('#phrase:not([hidden])');
 const phrase=await auth.$eval('#phrase',el=>el.value);
 assert.equal(phrase.trim().split(/\s+/).length,24);
 await auth.type('#confirm',phrase);await auth.type('#pass',password);await auth.type('#pass2',password);await auth.click('#save');
 await auth.waitForSelector('#unlock:not([hidden])');
 await sign.bringToFront();await sign.click('#retry-login').catch(()=>{});
 await sign.waitForSelector('#unlock:not([hidden])');
 await sign.type('#unlock-pass',password);await sign.click('#unlock-button');
 await sign.waitForSelector('#ready:not([hidden])');
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='ready');
 assert.deepEqual(await page.evaluate(()=>window.api.getUtxos()),[]);
 assert.equal(await sign.evaluate(()=>!!window.opener),true);
 await page.bringToFront();await page.click('#check');await page.waitForFunction(()=>document.querySelector('#status').textContent==='0');
 // Actual V2-style concurrent RPCs over the real two-origin bridge into the
 // unchanged one-flight signer. Each reads the real synthetic bound identity.
 const values=await page.evaluate(()=>Promise.all([window.api.getNetworkId(),window.api.getChangeAddress(),window.api.getUsedAddresses(),window.api.getNetworkId()]));
 assert.equal(values[0],0);assert.equal(values[3],0);assert.equal(values[1],values[2][0]);assert.match(values[1],/^00[0-9a-f]{112}$/);
 const control=ms=>auth.evaluate(ms=>fetch('/fixture-delay?ms='+ms).then(r=>r.json()),ms);
 const counts=()=>auth.evaluate(()=>fetch('/fixture-stat').then(r=>r.json()));
 await control(500);
 await page.evaluate(()=>{window.pendingBatch=Promise.allSettled([window.api.getNetworkId(),window.api.getChangeAddress(),window.api.getUsedAddresses()]);});
 for(let i=0;i<100&&(await counts()).sessionReads===0;i++)await new Promise(r=>setTimeout(r,20));
 assert.equal((await counts()).sessionReads,1);
 await page.click('#close');const canceled=await page.evaluate(()=>window.pendingBatch);
 assert(canceled.every(x=>x.status==='rejected'));assert.equal((await counts()).sessionReads,1);
 await control(0);
 const reconnect=async()=>{
  const win=await popup(page,'#open');await win.waitForSelector('#unlock:not([hidden])');
  await win.type('#unlock-pass',password);await win.click('#unlock-button');await win.waitForSelector('#ready:not([hidden])');
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='ready');
  return win;
 };
 const timed=await reconnect();
 await control(3500);
 await page.evaluate(()=>{window.pendingBatch=Promise.allSettled([window.api.getNetworkId(),window.api.getChangeAddress(),window.api.getUsedAddresses()]);});
 const timeout=await page.evaluate(()=>window.pendingBatch);assert(timeout.every(x=>x.status==='rejected'));
 assert.equal((await counts()).sessionReads,1);for(let i=0;i<30&&!timed.isClosed();i++)await new Promise(r=>setTimeout(r,20));assert(timed.isClosed());
 await control(0);
 // Reproduce the reported automatic closure: on first actual getUtxos,
 // provider outage must close popup but parent gets a specific failure.
 await auth.evaluate(()=>fetch('/fixture-chain-fail?fail=1'));
 const broken=await popup(page,'#open');await broken.waitForSelector('#unlock:not([hidden])');
 await broken.type('#unlock-pass',password);await broken.click('#unlock-button');
 await page.waitForFunction(()=>document.querySelector('#status').textContent==='chain-unavailable',{timeout:15000});
 for(let i=0;i<50&&!broken.isClosed();i++)await new Promise(r=>setTimeout(r,20));assert(broken.isClosed());
 await auth.evaluate(()=>fetch('/fixture-chain-fail?fail=0'));
 const last=await reconnect();await last.bringToFront();await last.click('#lock');await last.waitForSelector('#unlock:not([hidden])');
 await page.click('#check');await page.waitForFunction(()=>document.querySelector('#status').textContent==='denied');
 console.log('Actual Chromium cross-site parent→signer opener, standalone strict-COOP simulated auth redirect, same wallet recovery and empty wallet via fixed same-origin proxy, concurrent FIFO reads, real popup cancellation/timeout, automatic close with explicit chain-unavailable status, recovered connection and lock denial PASS');
}finally{await browser.close();}
