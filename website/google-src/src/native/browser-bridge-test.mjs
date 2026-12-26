import assert from 'node:assert/strict';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'&&x!=='--disable-site-isolation-trials').map(x=>x.replace(',IsolateOrigins,site-per-process','')),executablePath:await chromium.executablePath(),headless:true});
const password='synthetic browser test passphrase only';
try{
 const page=await browser.newPage();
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
 assert.equal(await sign.evaluate(()=>!!window.opener),true);
 await page.bringToFront();await page.click('#check');await page.waitForFunction(()=>document.querySelector('#status').textContent==='0');
 await sign.bringToFront();await sign.click('#lock');await sign.waitForSelector('#unlock:not([hidden])');
 await page.click('#check');await page.waitForFunction(()=>document.querySelector('#status').textContent==='denied');
 console.log('Actual Chromium cross-site parent→signer opener, standalone strict-COOP simulated auth redirect, same wallet recovery, RPC read and lock denial PASS');
}finally{await browser.close();}
