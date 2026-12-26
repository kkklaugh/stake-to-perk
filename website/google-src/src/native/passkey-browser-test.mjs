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
 if(process.env.DYAD_FIXTURE_MANAGEMENT==='1'){
  assert.match(await page.$eval('#recovery-readiness',e=>e.textContent),/1 recovery-verified passkey/);
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:false});
  const next=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',ctap2Version:'ctap2_1',transport:'usb',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true,hasHmacSecret:true}});
  await page.click('#add-passkey');
  await page.waitForSelector('#passkey-confirm:not([hidden])',{timeout:60000});
  await page.click('#confirm-passkey');
  await page.waitForFunction(()=>document.getElementById('confirm-passkey').textContent==='Verify existing passkey'&&!document.getElementById('confirm-passkey').disabled,{timeout:60000});
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:next.authenticatorId,enabled:false});
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:true});
  await page.click('#confirm-passkey');
  await page.waitForSelector('#passkey-use:not([hidden])',{timeout:60000});
  await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId:next.authenticatorId,enabled:true});
  const ids=await page.$$eval('#passkey-select option',els=>els.map(x=>x.value));if(ids.length!==2){console.log('Synthetic add status',await page.$eval('#status',e=>e.textContent));const a=await cdp.send('WebAuthn.getCredentials',{authenticatorId}),b=await cdp.send('WebAuthn.getCredentials',{authenticatorId:next.authenticatorId});console.log('Synthetic virtual credential counts',a.credentials.length,b.credentials.length);}assert.equal(ids.length,2);
  // Second credential was enrolled, but must independently complete a new
  // actual assertion and exact wallet recovery before the gate becomes ready.
  const statuses=await page.$$eval('#passkey-select option',els=>els.map(x=>x.textContent));
  const secondIndex=statuses.findIndex(x=>x.includes('not yet verified'));assert(secondIndex>=0);
  const target=ids[1-secondIndex],keeper=ids[secondIndex];await cdp.send('WebAuthn.setAutomaticPresenceSimulation',{authenticatorId,enabled:false});await page.select('#passkey-select',keeper);
  await page.click('#unlock-passkey');await page.waitForSelector('#ready:not([hidden])',{timeout:60000});
  assert.equal(await page.$eval('#address',e=>e.textContent),address);
  assert.match(await page.$eval('#recovery-readiness',e=>e.textContent),/2 distinct passkeys/);
  const staleSession=await page.evaluate(()=>fetch('/api/native-wallet/session').then(x=>x.json()));assert.equal(staleSession.passkeyRecoveryReady,true);
  await page.click('#manage-passkeys');await page.waitForSelector('#passkey-revoke:not([hidden])');
  await page.select('#revoke-target',target);await page.select('#revoke-authorizer',keeper);
  await page.click('#confirm-revoke');await page.waitForSelector('#login:not([hidden])',{timeout:60000});
  assert.match(await page.$eval('#status',e=>e.textContent),/Passkey revoked/);
  assert.equal(await page.evaluate(()=>fetch('/api/native-wallet/session').then(r=>r.status)),401);
  await page.goto('https://localhost:18740/fake-session');await page.waitForSelector('#passkey-use:not([hidden])');
  assert.deepEqual(await page.$$eval('#passkey-select option',els=>els.map(x=>x.value)),[keeper]);
  await page.click('#unlock-passkey');await page.waitForSelector('#ready:not([hidden])',{timeout:60000});
  assert.equal(await page.$eval('#address',e=>e.textContent),address);
  assert.match(await page.$eval('#recovery-readiness',e=>e.textContent),/1 recovery-verified passkey/);
  assert.match(await page.$eval('#funding-note',e=>e.textContent),/Do not fund/);
  await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId:next.authenticatorId});
  console.log('Actual Chromium managed recovery: distinct credentials, actual second restore, revoke and fresh surviving recovery same address, prior session denied, transaction gate returns to paused PASS');
 }
 await page.click('#lock');await page.waitForSelector('#passkey-use:not([hidden])');
 assert.equal(await page.$eval('#address',e=>e.textContent),'');
 await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId});
 console.log('Actual Chromium passkey-first UI + actual WebAuthn verifier + encrypted same-address fresh-session restore, no phrase/password shown or local wallet data, lock cleanup PASS (virtual authenticator; not real provider sync).');
}finally{await browser.close();}
