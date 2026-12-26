// Copy into isolated test directory with pinned headless Chromium+Puppeteer.
// CDP virtual authenticator proves browser PRF mechanics only, not a user's
// actual provider, OS, biometric or second-device passkey sync.
import assert from 'node:assert/strict';
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
const browser=await puppeteer.launch({args:chromium.args.filter(x=>x!=='--disable-web-security'&&x!=='--disable-site-isolation-trials').map(x=>x.replace(',IsolateOrigins,site-per-process','')),executablePath:await chromium.executablePath(),headless:true});
try{
 async function run(hasHmacSecret){
  const context=await browser.createBrowserContext(),page=await context.newPage();
  const cdp=await page.createCDPSession();await cdp.send('WebAuthn.enable');
  const {authenticatorId}=await cdp.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',ctap2Version:'ctap2_1',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true,hasHmacSecret}});
  try{
   await page.goto('http://localhost:18739/');
   await page.click('#run');
   await page.waitForFunction(()=>window.probeResult!==undefined,{timeout:60000});
   return await page.evaluate(()=>window.probeResult);
  }finally{await cdp.send('WebAuthn.removeVirtualAuthenticator',{authenticatorId}).catch(()=>{});await context.close();}
 }
 const positive=await run(true);assert.deepEqual(positive,{created:true,prfSupported:true,sameSaltStable:true,differentSaltDistinct:true,encrypted:true,sanitizedWire:true});
 const negative=await run(false);assert.equal(negative.prfSupported,false);assert.equal(negative.encrypted,false);
 console.log('Actual Chromium virtual WebAuthn create/get+PRF same salt stable/different salt distinct, local HKDF/AES roundtrip, sanitized wire and no-PRF negative PASS; synthetic only.');
}finally{await browser.close();}
