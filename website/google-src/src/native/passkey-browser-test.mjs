// Actual Chromium virtual authenticator + actual WebAuthn server verifier and
// signer UI under fixture-only localhost pins. No user credentials or funds.
import assert from 'node:assert/strict';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({args:[...chromium.args.filter(x=>x!=='--disable-web-security'&&x!=='--disable-site-isolation-trials').map(x=>x.replace(',IsolateOrigins,site-per-process','')),'--ignore-certificate-errors'],executablePath:await chromium.executablePath(),headless:true});
try{
 const page=await browser.newPage();
 page.on('response',r=>{const u=new URL(r.url());if(u.pathname.startsWith('/api/native-wallet/'))console.log('Synthetic HTTP',u.pathname,r.status());});
 const cdp=await page.createCDPSession();await cdp.send('WebAuthn.enable');
 const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',ctap2Version:'ctap2_1',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true,hasHmacSecret:true}});
 await page.goto('https://localhost:18740/fake-session');
 await page.waitForSelector('#passkey-create:not([hidden])');
 assert.equal(await page.$eval('#new',e=>e.hidden),true);
 assert.equal(await page.$eval('#protect',e=>e.hidden),true);
 await page.click('#create-passkey');
 await page.waitForSelector('#passkey-confirm:not([hidden])',{timeout:15000}).catch(async e=>{console.log('Synthetic UI status',await page.$eval('#status',x=>x.textContent));throw e;});
 await page.click('#confirm-passkey');
 await page.waitForSelector('#passkey-use:not([hidden])',{timeout:60000});
 assert.equal(await page.$eval('#unlock',e=>e.hidden),true);
 await page.click('#unlock-passkey');
 await page.waitForSelector('#ready:not([hidden])',{timeout:60000});
 const address=await page.$eval('#address',e=>e.textContent);
 assert(address.startsWith('addr_test1'));
 assert.equal(await page.evaluate(()=>localStorage.length),0);
 assert.equal(await page.$eval('#recovery-display',e=>e.value),'');
 assert.match(await page.$eval('#funding-note',e=>e.textContent),/Do not fund/);
 await page.click('#lock');
 await page.waitForSelector('#passkey-use:not([hidden])');
 await page.goto('https://localhost:18740/fake-session'); // new synthetic Google session
 await page.waitForSelector('#passkey-use:not([hidden])');
 await page.evaluate(()=>localStorage.clear());
 await page.click('#unlock-passkey');
 await page.waitForSelector('#ready:not([hidden])',{timeout:60000});
 assert.equal(await page.$eval('#address',e=>e.textContent),address);
 assert.equal(await page.evaluate(()=>localStorage.length),0);
 await page.click('#lock');await page.waitForSelector('#passkey-use:not([hidden])');
 assert.equal(await page.$eval('#address',e=>e.textContent),'');
 await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
 console.log('Actual Chromium passkey-first UI + actual WebAuthn verifier + encrypted same-address fresh-session restore, no phrase/password shown or local wallet data, lock cleanup PASS (virtual authenticator; not real provider sync).');
}finally{await browser.close();}
