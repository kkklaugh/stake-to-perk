import {readFileSync} from 'node:fs';
export function practiceAssets(assets){
 const get=path=>Buffer.from(assets[path].base64,'base64').toString();
 const page=get('/demo.html').replace('/parity/live.mjs','/practice.mjs').replace('<html lang','<html data-practice lang')
  .replace('<div class="header-tools">','<div class="header-tools"><a class="sim-home" href="/" data-t="simHome">Home</a>')
  .replace('<button type="button" class="secondary" id="checkCleanup"', '<a href="/" class="sim-home" data-t="simHome">Home</a><button type="button" class="secondary" id="checkCleanup"')
  .replace('CARDANO · PREPROD','DEMO · SIMULATION').replace('Stake to Perk · Dyad subscription','Stake to Perk · Demo')
  .replace('<body>','<body><div class="sim-banner">DEMO · <span data-t="prepConsent"></span></div>')
  .replace('<h2 id="review"','<small class="sim-banner">DEMO · <span data-t="badge"></span></small><h2 id="review"')
  .replace(/<a href="https:[^>]+data-t="faucet"><\/a>/,'');
 const code=get('/parity/live.mjs').replace(/^import \{mergeWitness\}.*$/m,'').replace('import {copy,language}', 'import {copy as baseCopy,language}')
  .replaceAll('window.cardano','simWallets()').replaceAll('localStorage','practiceStore').replaceAll('sessionStorage','practiceStore')
  .replace('await fetch(path,','await practiceRequest(path,').replace('},8000);\n paintBackground();','},1100);\n paintBackground();')
  .replace("['/demo','/demo.html']", "['/practice']").replaceAll('https://preprod.cardanoscan.io/transaction/','#mock-')
  .replace("if(!url)continue;", "if(!url||key==='projectTx')continue;")
  .replace("view='member';render();$('switchHeading')","view='member';walletOptions();render();$('switchHeading')");
 const source=readFileSync('scripts/practice-adapter.js','utf8')+'\n'+code;
 if(/window\.cardano|\bfetch\(|merge-witness|\/parity\/live\.mjs/.test(source+page))throw Error('Simulation isolation check failed');
 assets['/practice']={mime:assets['/demo.html'].mime,base64:Buffer.from(page).toString('base64')};
 assets['/practice.mjs']={mime:assets['/parity/live.mjs'].mime,base64:Buffer.from(source).toString('base64')};
}
