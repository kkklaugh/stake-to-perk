import {mkdirSync,readFileSync,writeFileSync,copyFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {updateHomeAssets} from './home-assets.mjs';

const source=dirname(fileURLToPath(import.meta.url));
const root=resolve(process.argv[2]??'.');
const dist=resolve(root,'dist/index.js');
const base=readFileSync(dist,'utf8');
const marker=/^var ASSETS = (.*);$/m;
const match=marker.exec(base);
if(!match)throw Error('Missing deployed Dyad assets');
const assets=JSON.parse(match[1]);
const get=path=>Buffer.from(assets[path].base64,'base64').toString();
function change(input,before,after) {
  if(input.split(before).length!==2)throw Error('Missing or ambiguous baseline asset marker '+before.slice(0,80));
  return input.replace(before,()=>after);
}
function output(path,contents){
  const f=resolve(root,path);
  mkdirSync(dirname(f),{recursive:true});
  writeFileSync(f,contents);
}

updateHomeAssets(assets);
writeFileSync(dist,base.replace(marker,()=> 'var ASSETS = '+JSON.stringify(assets)+';'));

const baseDemo=get('/demo.html');
const panel=`<section class="shell google-mode" aria-labelledby="google-title">
  <h2 id="google-title" data-google-en="Google wallet · Preprod preview" data-google-zh="Google 錢包 · Preprod 預覽">Google wallet · Preprod preview</h2>
  <p id="google-status" role="status">Checking Google wallet availability…</p>
  <div class="google-actions">
  <a id="google-extension" href="/demo" data-google-en="Use an extension wallet" data-google-zh="改用外掛錢包">Use an extension wallet</a>
  <button id="google-logout" type="button" class="secondary" hidden data-google-en="Sign out of hosted wallet" data-google-zh="登出 UTXOS 錢包">Sign out of hosted wallet</button>
  <button id="google-sign-check" type="button" class="secondary" hidden data-google-en="Test wallet message signature" data-google-zh="測試錢包訊息簽名">Test wallet message signature</button>
  </div>
</section>`;
const demo=change(change(change(baseDemo,'</head>','<link rel="stylesheet" href="/google/google.css"></head>'),
  '</header>','</header>'+panel), 'src="/parity/live.mjs"','src="/google/live.mjs"');
output('public/demo-google.html',demo);

let live=get('/parity/live.mjs');
live="import {walletProviders,googleConfigured,googleConnectionIssue} from '/google/google-wallet.mjs';\n"+live;
live=live.replaceAll('window.cardano','walletProviders');
live=change(live,'const session=new WalletSession();',`class GoogleSession extends WalletSession {
  async sign(tx, options) {
    const active=this.current;
    // Identity is checked again here. The builder selects confirmed inputs and
    // the server and ledger still verify the exact preview and witnesses.
    await this.snapshot({identityOnly:true});
    if(this.current!==active)throw Error('Wallet changed. Reconnect.');
    return active.api.signTx(tx,true,options);
  }
}
const session=new GoogleSession();`);
live=change(live,"$('connect').disabled=locked;","$('connect').disabled=locked||!googleConfigured;");
live=change(live,"error=$('walletPicker').value?'badWallet':'noExtension';",
  "error=$('walletPicker').value?googleConnectionIssue():'noExtension';");

live=change(live,"[location.origin,'https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site'].includes(url.origin)",
  "[location.origin,'https://stake-to-perk-showcase.cherrybeacon16.chatgpt.site','https://stake-to-perk-preprod.vercel.app'].includes(url.origin)");
live=change(live,"['/demo','/demo.html'].includes(url.pathname)","['/demo','/demo.html','/demo-google'].includes(url.pathname)");
live=change(live,'location.assign(location.origin+url.pathname+url.hash);',"location.assign(location.origin+'/demo-google'+url.hash);");
const i18n=get('/parity/live-i18n.mjs');
output('public/google/i18n.mjs',i18n+`
Object.assign(dictionary,{
 prepRoles:['Use one Google account for the creator and another for the member. For an invitation, you only need the member account.','創作者和會員須使用不同的 Google 帳號。透過邀請加入時，只需要會員帳號。'],
 roleHelp:['You are moving from creator to member. Sign out in the UTXOS window if needed, then connect with a different Google account.','接下來會由創作者切換為會員。必要時先登出 UTXOS，再用另一個 Google 帳號連接。'],
 directHelp:['Use a Google account different from the creator’s. You can join directly from this invitation.','此邀請可直接訂閱。請使用和創作者不同的 Google 帳號。'],
 noExtension:['Google wallet is unavailable','Google 錢包目前無法使用'],
 badWallet:['The wallet connection was interrupted. Reconnect and check the Google wallet status.','錢包連線已中斷。請重新連接，並查看上方的 Google 錢包狀態。'],
 googleHostedUnavailable:['UTXOS did not return a usable Cardano testnet wallet.','UTXOS 沒有交回可用的 Cardano 測試網錢包。'],
 googlePreprodUnavailable:['Wallet found. Preprod balance could not be checked. Try again shortly.','已找到錢包，暫時無法核對 Preprod 餘額。請稍後重試。'],
 googleWrongNetwork:['The address returned was not a Cardano testnet address.','錢包回傳的不是 Cardano 測試網地址。'],
 googlePopupClosed:['Complete login in the UTXOS window before closing it.','請先在 UTXOS 視窗完成登入，再關閉視窗。'],
 googlePopupBlocked:['Allow popups for this site and reconnect.','請允許此網站開啟彈出視窗後再連接。'],
 connect:['Connect Google wallet','連接 Google 錢包']
});
`);
output('public/google/live.mjs',change(live,"from '/parity/live-i18n.mjs'","from '/google/i18n.mjs'"));
for(const name of ['google-wallet.mjs','google.css'])copyFileSync(resolve(source,name),resolve(root,'public/google',name));

await Promise.all([
  build({absWorkingDir:dirname(source),entryPoints:['src/wallet-address.mjs'],bundle:true,platform:'browser',format:'esm',
    outfile:resolve(root,'public/wallet-address.mjs')}),
  build({absWorkingDir:dirname(source),entryPoints:['src/sdk.mjs'],bundle:true,platform:'browser',format:'esm',minify:true,
    inject:['src/buffer-shim.mjs'],define:{global:'globalThis'},alias:{stream:'stream-browserify',crypto:'crypto-browserify',
      'libsodium-wrappers-sumo':'./node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js'},
    outfile:resolve(root,'public/google/utxos-browser.mjs')}),
  build({absWorkingDir:dirname(source),entryPoints:['src/google-api.mjs'],bundle:true,platform:'node',format:'cjs',
    outfile:resolve(root,'server/google-api.cjs')}),
]);
