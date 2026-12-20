import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
const root=resolve(process.argv[2]??'.'),dry=process.argv.includes('--check');
const files=new Map();
const read=(p)=>files.get(p)??readFileSync(resolve(root,p),'utf8');
const put=(p,s)=>files.set(p,s);
const change=(s,a,b)=>{if(s.split(a).length!==2)throw Error('Expected exactly one occurrence: '+a.slice(0,100));return s.replace(a,()=>b);};
const page='public/demo-google.html', live='public/google/live.mjs', adapter='public/google/google-wallet.mjs', i18n='public/google/i18n.mjs';
let html=read(page);
html=html.replace(/  <a id="google-extension"[^\n]+\n/,'');
html=html.replaceAll('Google wallet · Preprod preview','Wallet options').replaceAll('Google 錢包 · Preprod 預覽','錢包選項');
put(page,html);
let g=read(adapter);
g=change(g,"The wallet returned a non-testnet Cardano address. Reconnect through the Preprod Google entry.","The wallet returned a non-testnet Cardano address. Reconnect using UTXOS on Preprod.");
g=change(g,"錢包回傳的不是 Cardano 測試網地址。請從 Preprod 的 Google 入口重新連接。","錢包回傳的不是 Cardano 測試網地址。請重新選擇 UTXOS 錢包連接 Preprod。");
g=change(g,"Check the allowed Preview origin","Check the allowed site origin");
g=change(g,"請確認已允許此 Preview 網址","請確認已允許此網站網域");
g=change(g,"Use two different Google accounts for the creator and member roles. Allow the official UTXOS wallet window to open.","Cardano wallets use a browser extension. UTXOS uses Google sign-in in the official wallet window.");
g=change(g,"創作者和會員請使用不同的 Google 帳號。請允許開啟 UTXOS 官方錢包視窗。","Cardano 錢包使用瀏覽器外掛；UTXOS 錢包會開啟官方視窗，以 Google 帳號登入。");
const setupA=g.indexOf('let config;'),setupB=g.indexOf('const provider=',setupA);
if(setupA<0||setupB<0)throw Error('Missing UTXOS setup');
g=g.slice(0,setupA)+[
 "export const walletProviderID='__dyad_utxos';",
 "export let googleConfigured=false;",
 "let config;",
 "async function loadProvider(){",
 "  try{",
 "    const r=await fetch('/api/google-wallet/config',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(7000)});",
 "    if(r.ok)config=await r.json();",
 "    if(config?.network==='preprod'&&typeof config.projectId==='string'&&/^[a-zA-Z0-9_-]{8,100}$/.test(config.projectId)){",
 "      ({Web3Wallet,Serialization,Cardano}=await import('./utxos-browser.mjs'));",
 "      googleConfigured=true;",
 "    }",
 "  }catch{}",
 "  if(globalThis.document){say(googleConfigured?'ready':'unavailable');window.dispatchEvent(new Event('dyad-wallet-provider-ready'));}",
 "}",
 ""
].join('\n')+g.slice(setupB);
g=change(g,'if(!configured)throw Error','if(!googleConfigured)throw Error');
g=change(g,"export const googleConfigured=Boolean(configured);\nexport const googleConnectionIssue=()=>connectionIssue;\nexport const walletProviders=googleConfigured?{google:provider}:{};",
  "export const googleConnectionIssue=()=>connectionIssue;\nexport const availableWalletProviders=()=>Object.assign(Object.create(null),window.cardano,googleConfigured?{[walletProviderID]:provider}:{});\nexport function clearHostedConnection(){active=null;if(globalThis.document)el('google-sign-check').hidden=true;}\nvoid loadProvider();");
g=change(g,"el('disconnect').addEventListener('click',()=>{ active=null;el('google-sign-check').hidden=true; });",
  "el('disconnect').addEventListener('click',clearHostedConnection);");
put(adapter,g);
let m=read(live);
m=change(m,"import {walletProviders,googleConfigured,googleConnectionIssue} from '/google/google-wallet.mjs';","import {availableWalletProviders,walletProviderID,googleConfigured,googleConnectionIssue,clearHostedConnection} from '/google/google-wallet.mjs';");
m=change(m,"const $=id=>document.getElementById(id);","if(/^\\/demo-google(?:\\.html)?\\/?$/.test(location.pathname))history.replaceState(history.state,'','/demo'+location.search+location.hash);\nconst $=id=>document.getElementById(id);");
m=change(m,"class GoogleSession extends WalletSession {\n  async sign(tx, options) {\n    const active=this.current;","class UnifiedWalletSession extends WalletSession {\n  disconnect(){super.disconnect();clearHostedConnection();}\n  async sign(tx, options) {\n    const active=this.current;\n    if(active?.id!==walletProviderID)return super.sign(tx,options);");
m=change(m,"const session=new GoogleSession();","const session=new UnifiedWalletSession();");
m=change(m," location.assign(location.origin+'/demo-google'+url.hash);"," location.assign(location.origin+'/demo'+url.hash);");
m=change(m," return location.origin+location.pathname+'#plan='"," return location.origin+'/demo#plan='");
m=change(m," const choices=discoverWallets(walletProviders);"," const choices=discoverWallets(availableWalletProviders()).filter(w=>w.id!==walletProviderID||googleConfigured);");
m=change(m,"choices.filter(c=>c.name===w.name).length>1?w.name+\" · \"+w.id:w.name,w.id,false,w.id===old","w.id===walletProviderID?t('walletUTXOSChoice'):choices.filter(c=>c.name===w.name).length>1?w.name+\" · \"+w.id:w.name,w.id,false,w.id===old");
m=change(m," if(!choices.length)$('walletPicker').append(new Option(t('noExtension'),''));syncMenu();"," if(!choices.length)$('walletPicker').append(new Option(t('noExtension'),''));syncMenu();");
const menuA=m.indexOf(" walletList.replaceChildren(...Array.from(picker.options,opt=>{");
const menuB=m.indexOf(" walletList.hidden=false;",menuA);
if(menuA<0||menuB<0)throw Error('Missing wallet menu');
m=m.slice(0,menuA)+[
 " const optionButton=opt=>{",
 "  const b=document.createElement('button');",
 "  b.type='button';b.textContent=opt.textContent;b.disabled=!opt.value;",
 "  if(opt.selected&&opt.value)b.setAttribute('aria-current','true');",
 "  b.onclick=()=>{picker.value=opt.value;closeMenu();syncMenu();toggle.focus();render()};",
 "  return b;",
 " };",
 " const group=(label,options,empty)=>{",
 "  const box=document.createElement('div');box.className='dyad-wallet-group';box.setAttribute('role','group');box.setAttribute('aria-label',label);",
 "  const h=document.createElement('span');h.className='dyad-wallet-group-label';h.textContent=label;box.append(h);",
 "  if(options.length)box.append(...options.map(optionButton));",
 "  else{const note=document.createElement('span');note.className='dyad-wallet-group-empty';note.textContent=empty;box.append(note);}",
 "  return box;",
 " };",
 " const options=Array.from(picker.options).filter(o=>o.value);",
 " walletList.replaceChildren(group(t('walletCardanoType'),options.filter(o=>o.value!==walletProviderID),t('noExtension')),",
 "  group(t('walletUTXOSType'),options.filter(o=>o.value===walletProviderID),t('walletUTXOSUnavailable')));",
 ""
].join('\n')+m.slice(menuB);
m=change(m," walletList.querySelector('[aria-current]')?.focus();"," (walletList.querySelector('[aria-current]')??walletList.querySelector('button:not(:disabled)'))?.focus();");
m=change(m," const items=[...walletList.children],i=items.indexOf(document.activeElement);"," const items=[...walletList.querySelectorAll('button:not(:disabled)')],i=items.indexOf(document.activeElement);\n if(!items.length)return;");
m=change(m,"$('connect').disabled=locked||!googleConfigured;","$('connect').disabled=locked||(!state?.demoRoom&&!picker.value);");
m=change(m," await session.connect(walletProviders,$('walletPicker').value);"," const walletID=picker.value;\n await session.connect(availableWalletProviders(),walletID);");
m=change(m,"error=$('walletPicker').value?googleConnectionIssue():'noExtension';","error=walletID===walletProviderID?googleConnectionIssue():walletID?'badWallet':'noExtension';");
m=change(m,"$('walletPicker').onfocus=walletOptions;","$('walletPicker').onfocus=walletOptions;\nwindow.addEventListener('dyad-wallet-provider-ready',()=>{walletOptions();render()});");
put(live,m);
let l=read(i18n);
const start=l.lastIndexOf('Object.assign(dictionary,{');
if(start<0)throw Error('Missing wallet texts');
const base=l.slice(0,start);
const google=l.slice(start).split('\n').filter(x=>!/^\s*(prepRoles|roleHelp|directHelp|noExtension|badWallet|connect):/.test(x)).join('\n');
const tail=google.lastIndexOf('});');
put(i18n,base+google.slice(0,tail)+[
 " walletCardanoType:['Cardano wallets','Cardano 錢包'],",
 " walletUTXOSType:['UTXOS wallet','UTXOS 錢包'],",
 " walletUTXOSChoice:['Continue with Google','使用 Google 帳號'],",
 " walletUTXOSUnavailable:['Google sign-in is currently unavailable.','Google 登入目前暫時無法使用。'],",
 " prepRoles:['Use different Preprod wallets for the creator and member. You can choose a Cardano extension or UTXOS with Google. If you have an invitation, only the member needs a wallet.','創作者與會員請使用不同的 Preprod 錢包，可選 Cardano 外掛或 UTXOS Google 登入。有邀請連結時，只需準備會員錢包。'],",
 " roleHelp:['Connect a different wallet from the creator. If using UTXOS for both roles, select a different Google account.','請連接與創作者不同的錢包。若兩個角色都用 UTXOS，請切換至另一個 Google 帳號。'],",
 " directHelp:['You can join this invitation directly with a wallet different from the creator’s.','可以用與創作者不同的錢包，直接透過邀請加入。'],",
 "});",
 ""
].join('\n'));
const css='public/google/google.css';
put(css,read(css)+"\n.dyad-wallet-group{display:grid;gap:.2rem;padding:.38rem .25rem}.dyad-wallet-group+.dyad-wallet-group{border-top:1px solid #78887f4d}.dyad-wallet-group-label,.dyad-wallet-group-empty{display:block;padding:.25rem .4rem;font-size:.78rem}.dyad-wallet-group-label{font-weight:650}.dyad-wallet-group-empty{opacity:.75;font-weight:400}\n");
const dist='dist/index.js',bundle=read(dist),marker=/^var ASSETS = (.*);$/m,match=marker.exec(bundle);
if(!match)throw Error('Missing site assets');
const assets=JSON.parse(match[1]),home=Buffer.from(assets['/index.html'].base64,'base64').toString();
let h=change(home,'href="/demo-google" lang="en">Google Wallet Preprod','href="/demo">Start Preprod experience');
h=h.replace(/<a class="secondary dyad-action home-extension" href="\/demo"[^>]*>[\s\S]*?<\/a>/,'');
if(h===home||/home-extension/.test(h))throw Error('Could not remove separate wallet entrance');
assets['/index.html']={...assets['/index.html'],base64:Buffer.from(h).toString('base64')};
put(dist,bundle.replace(marker,()=> 'var ASSETS = '+JSON.stringify(assets)+';'));
const route=JSON.parse(read('vercel.json')), walletRoute=route.routes.find(r=>r.dest==='/demo-google.html');
if(!walletRoute)throw Error('Missing protected popup headers');
walletRoute.src='/demo(?:-google)?(?:\\.html)?/?';
put('vercel.json',JSON.stringify(route,null,2)+'\n');
{
const adapter=files.get('public/google/google-wallet.mjs');
let a=change(adapter,'export let googleConfigured=false;','export let googleConfigured=false;\nexport let googleReady=false;\nlet sdkLoad;\nexport function ensureHostedWallet(){\n if(!googleConfigured||googleReady||sdkLoad)return sdkLoad;\n sdkLoad=import("./utxos-browser.mjs").then(({Web3Wallet:w,Serialization:s,Cardano:c})=>{\n  Web3Wallet=w;Serialization=s;Cardano=c;googleReady=true;\n }).catch(()=>{googleConfigured=false;if(globalThis.document)say("unavailable");}).finally(()=>{\n  if(globalThis.document)window.dispatchEvent(new Event("dyad-wallet-provider-ready"));\n });\n return sdkLoad;\n}');
a=change(a,"      ({Web3Wallet,Serialization,Cardano}=await import('./utxos-browser.mjs'));\n","");
a=change(a,"if(!googleConfigured)throw Error('google-unconfigured');","if(!googleReady)throw Error('google-unconfigured');");
a=change(a,"    await hosted.disable();\n    hosted=active=null;\n    el('disconnect').click();","    const connectedToHosted=!!active;\n    await hosted.disable();\n    hosted=active=null;\n    if(connectedToHosted)el('disconnect').click();");
// Make the existing hosted provider reusable from V2, which doesn't have
// the legacy Google-panel DOM. Loading never opens a wallet window.
a=change(a,"  el('google-status').textContent=messages[mode][isZh()?1:0];",
  "  const status=el('google-status');if(status)status.textContent=messages[mode][isZh()?1:0];");
a=change(a,"  new MutationObserver(updateCopy).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});",
  "  if(el('google-status'))new MutationObserver(updateCopy).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});");
a=change(a,"      el('google-logout').hidden=false;el('google-sign-check').hidden=false;",
  "      for(const id of ['google-logout','google-sign-check']){const control=el(id);if(control)control.hidden=false;}");
a=change(a,"export function clearHostedConnection(){active=null;if(globalThis.document)el('google-sign-check').hidden=true;}",
  "export function clearHostedConnection(){active=null;const check=globalThis.document?.getElementById('google-sign-check');if(check)check.hidden=true;}");
a=change(a,"void loadProvider();",
  "const configLoad=loadProvider();\nexport async function prepareHostedWallet(){await configLoad;if(googleConfigured)await ensureHostedWallet();return googleReady;}\nexport const getHostedWalletProvider=()=>googleReady?provider:null;");
a=change(a,"el('disconnect').addEventListener('click',clearHostedConnection);",
  "el('disconnect')?.addEventListener('click',clearHostedConnection);");
a=change(a,"el('google-logout').addEventListener('click',async()=>{",
  "el('google-logout')?.addEventListener('click',async()=>{");
a=change(a,"el('google-sign-check').addEventListener('click',async()=>{",
  "el('google-sign-check')?.addEventListener('click',async()=>{");
put('public/google/google-wallet.mjs',a);
let b=change(files.get('public/google/live.mjs'),'walletProviderID,googleConfigured,googleConnectionIssue','walletProviderID,googleConfigured,googleReady,ensureHostedWallet,googleConnectionIssue');
b=change(b,"if(/^\\/demo-google(?:\\.html)?\\/?$/.test(location.pathname))history.replaceState","const preferHosted=/^\\/demo-google(?:\\.html)?\\/?$/.test(location.pathname);\nlet preferHostedPending=preferHosted;\nif(preferHosted)history.replaceState");
b=change(b,"if(!choices.length)$('walletPicker').append(new Option(t('noExtension'),''));syncMenu();","if(!choices.length)$('walletPicker').append(new Option(t('noExtension'),''));\n if(preferHostedPending&&googleConfigured){picker.value=walletProviderID;preferHostedPending=false;}\n if(started&&picker.value===walletProviderID)void ensureHostedWallet();\n syncMenu();");
b=change(b,"picker.value=opt.value;closeMenu();","picker.value=opt.value;preferHostedPending=false;if(opt.value===walletProviderID)void ensureHostedWallet();closeMenu();");
b=change(b,"$('connect').disabled=locked||(!state?.demoRoom&&!picker.value);","$('connect').disabled=locked||(!state?.demoRoom&&(!picker.value||(picker.value===walletProviderID&&!googleReady)));");
b=change(b,'discoverWallets(walletProviders).find(x=>x.id===active.id)?.name','discoverWallets(availableWalletProviders()).find(x=>x.id===active.id)?.name');
if(/\bwalletProviders\b/.test(b))throw Error('Stale wallet provider binding');
put('public/google/live.mjs',b);
}
if(dry){
  if(!/<a class="primary home-google" href="\/demo"/.test(h)||h.includes('href="/demo-google"'))throw Error('Homepage route');
  for(const p of ['/demo','/demo.html','/demo-google','/demo-google.html','/demo/'])if(!new RegExp('^'+walletRoute.src+'$').test(p))throw Error('Bad route '+p);
  for(const p of ['/demo2','/practice','/api/google-wallet/config','/access-demo','/demo-google.html/a'])if(new RegExp('^'+walletRoute.src+'$').test(p))throw Error('Overbroad route '+p);
  for(const s of [page,live,adapter,i18n])if(!files.has(s))throw Error('Missing '+s);
  if(process.env.DYAD_DUMP_SOURCE)process.stdout.write(files.get(process.env.DYAD_DUMP_SOURCE));
  else console.log('Transform, homepage canonical entry, controlled route aliases and untouched API route verified.');
}else for(const [p,s] of files)writeFileSync(resolve(root,p),s);
