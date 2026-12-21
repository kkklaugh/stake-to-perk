let Web3Wallet,Serialization,Cardano;

const preprod='https://preprod.koios.rest/api/v1/';
const hash=/^[0-9a-f]{64}$/;
const hex=/^(?:[0-9a-f]{2})+$/i;
const el=id=>document.getElementById(id);
let hosted,active,mode='loading',connectionIssue='googleHostedUnavailable';
const isZh=()=>document.documentElement.lang.startsWith('zh');
const messages={
  loading:['Checking Google wallet availability…','正在確認 Google 錢包設定…'],
  ready:['Use two different Google accounts for the creator and member roles. Allow the official UTXOS wallet window to open.','創作者和會員請使用不同的 Google 帳號。請允許開啟 UTXOS 官方錢包視窗。'],
  unavailable:['Google sign-in is waiting for UTXOS configuration. You can use the Preprod extension-wallet experience now.','Google 登入尚待設定 UTXOS。你仍可使用 Preprod 外掛錢包體驗。'],
  connected:['Google wallet connected to Preprod. Check the address before funding or signing.','Google 錢包已連接 Preprod。領取測試幣或簽名前請核對地址。'],
  preprodUnavailable:['UTXOS returned a wallet, but Preprod could not check its balance. Reconnect after the chain service recovers.','UTXOS 已交回錢包，但暫時無法查詢 Preprod 餘額。請稍後重新連線。'],
  hostedUnavailable:['UTXOS did not return a usable Cardano testnet wallet. Check the allowed Preview origin and use the Google account that created the wallet.','UTXOS 沒有交回可用的 Cardano 測試網錢包。請確認已允許此 Preview 網址，並使用建立錢包時的 Google 帳號。'],
  popupBlocked:['Allow popups for this site, then connect again.','請允許此網站開啟彈出視窗，然後重新連接。'],
  popupClosed:['The UTXOS window closed before returning a wallet. Reopen it and complete the Google sign-in.','UTXOS 視窗在交回錢包前已關閉。請重新開啟並完成 Google 登入。'],
  wrongNetwork:['The wallet returned a non-testnet Cardano address. Reconnect through the Preprod Google entry.','錢包回傳的不是 Cardano 測試網地址。請從 Preprod 的 Google 入口重新連接。'],
  disconnected:['Hosted wallet disconnected. Select the other Google account when reconnecting as a member.','已中斷 UTXOS 連線。以會員身分重新連線時，請選擇另一個 Google 帳號。'],
  logoutPending:['Check the UTXOS window to complete sign-out.','請查看 UTXOS 視窗，完成登出。'],
  logoutFailed:['Sign-out was not confirmed. Switch accounts in the UTXOS window and reconnect.','尚未確認登出。請在 UTXOS 視窗切換帳號後重新連線。'],
  verified:['Wallet message signature verified. This check does not unlock membership.','已驗證錢包訊息簽名。這項檢查不會解鎖會員內容。'],
  invalid:['Could not verify the wallet message signature.','無法驗證錢包訊息簽名。'],
  cancelled:['Message signing was cancelled or verification could not complete.','已取消訊息簽名，或暫時無法完成驗證。'],
};
function updateCopy(){
  el('google-status').textContent=messages[mode][isZh()?1:0];
  for(const item of document.querySelectorAll('[data-google-en]'))item.textContent=isZh()?item.dataset.googleZh:item.dataset.googleEn;
}
function say(kind){mode=kind;updateCopy();}
if(globalThis.document){
  new MutationObserver(updateCopy).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  updateCopy();
}
const post=async (base,path,body,content='application/json')=>{
  const response=await fetch(base+path,{method:'POST',headers:{'content-type':content},body,redirect:'error',
    cache:'no-store',signal:AbortSignal.timeout(15000)});
  if(response.ok)return response.json();
  throw new Error('preprod-provider');
};
function normalizeAddress(raw) {
  if(typeof raw!=='string')throw new Error('wallet-address');
  const candidate=raw.toLowerCase();
  const address=hex.test(candidate)?Cardano.Address.fromBytes(candidate):Cardano.Address.fromBech32(candidate);
  if(!address||address.getNetworkId()!==0)throw new Error('wallet-network');
  const encoded=address.toBytes().toString().toLowerCase();
  if(!/^00[0-9a-f]{112}$/.test(encoded))throw new Error('wallet-payment-and-stake');
  return {hex:encoded,bech32:address.toBech32()};
}
function uint(value){
  const n=BigInt(value);
  if(n<0n||n>18446744073709551615n)throw new Error('coin-range');
  if(n<=23n)return n.toString(16).padStart(2,'0');
  for(const [limit,tag,bytes] of [[255n,'18',2],[65535n,'19',4],[4294967295n,'1a',8],[18446744073709551615n,'1b',16]]) {
    if(n<=limit)return tag+n.toString(16).padStart(bytes,'0');
  }
}
function snapshot(c) {
  return post('','/api/google-wallet/funding',JSON.stringify({address:c.hex})).then(rows=>{
    if(!Array.isArray(rows)||rows.length>1)throw new Error('preprod-provider');
    if(rows.length===0)return {balance:'0',utxos:[]};
    const [row]=rows;
    if(row.address!==c.bech32||row.script_address!==false||!/^(0|[1-9][0-9]{0,19})$/.test(row.balance)||
      !Array.isArray(row.utxo_set)||row.utxo_set.length>64)throw new Error('preprod-provider');
    const refs=new Set();
    const utxos=[];
    let sum=0n;
    for(const u of row.utxo_set){
      if(!hash.test(u.tx_hash)||!Number.isSafeInteger(u.tx_index)||u.tx_index<0||u.tx_index>65535||
        !/^[1-9][0-9]{0,19}$/.test(u.value)||!Array.isArray(u.asset_list))throw new Error('preprod-provider');
      const ref=u.tx_hash+':'+u.tx_index;
      if(refs.has(ref))throw new Error('preprod-provider');
      refs.add(ref);sum+=BigInt(u.value);
      if(!u.asset_list.length&&!u.datum_hash&&!u.inline_datum&&!u.reference_script) {
        utxos.push('82825820'+u.tx_hash+uint(u.tx_index)+'825839'+c.hex+uint(u.value));
      }
    }
    if(sum!==BigInt(row.balance)||utxos.length>32)throw new Error('preprod-provider');
    return {balance:row.balance,utxos};
  });
}
function bytes(cbor){
  if(typeof cbor!=='string'||cbor.length>90000||!hex.test(cbor))throw Error('invalid-cbor');
  return Uint8Array.from(cbor.match(/../g),x=>Number.parseInt(x,16));
}
function asWitness(raw, original, allowEmpty=false){
  if(typeof raw!=='string'||!hex.test(raw)||raw.length>90000)throw Error('invalid-signature');
  // SDK 0.2.9 documents the third argument as returnFullTx. Handle either
  // representation and reject a signed body that differs from the preview.
  let bundle=null;
  try{bundle=Serialization.Transaction.fromCbor(raw);}catch{}
  if(bundle){
    if(bundle.getId()!==Serialization.Transaction.fromCbor(original).getId())throw Error('changed-transaction');
  }
  const witness=bundle?bundle.witnessSet():Serialization.TransactionWitnessSet.fromCbor(raw);
  if(!witness.vkeys()?.size()&&!allowEmpty)throw Error('empty-witness');
  return witness.toCbor();
}
async function assertAccount(wallet, credential){
  if(wallet.networkId!==0||await wallet.cardano.getNetworkId()!==0)throw Error('wallet-network');
  const found=normalizeAddress(await wallet.cardano.getChangeAddress());
  if(found.hex!==credential.hex)throw Error('wallet-changed');
}
async function adapt(wallet){
  if(wallet.networkId!==0||await wallet.cardano.getNetworkId()!==0)throw Error('wallet-network');
  const c=normalizeAddress(await wallet.cardano.getChangeAddress());
  return {
    getNetworkId:async()=>{await assertAccount(wallet,c);return 0;},
    getChangeAddress:async()=>{await assertAccount(wallet,c);return c.hex;},
    getUsedAddresses:async()=>[c.hex],
    getUtxos:async()=>{
      await assertAccount(wallet,c);
      try{return (await snapshot(c)).utxos;}
      catch(error){
        connectionIssue='googlePreprodUnavailable';
        say('preprodUnavailable');
        throw error;
      }
    },
    getBalance:async()=>uint((await snapshot(c)).balance),
    async signTx(cbor,partial=true,{allowEmpty=false}={}){
      await assertAccount(wallet,c);
      return asWitness(await wallet.cardano.signTx(cbor,partial,false),cbor,allowEmpty);
    },
    async signData(address,payload){
      await assertAccount(wallet,c);
      if(address.toLowerCase()!==c.hex||!hex.test(payload)||payload.length>3000)throw Error('wallet-address');
      // CIP-30 callers supply the serialized hex address, but UTXOS 0.2.9
      // forwards the address verbatim to its hosted Bech32 signing screen.
      // Preserve the exact same base credentials and message bytes.
      const r=await wallet.cardano.signData(c.bech32,payload);
      await assertAccount(wallet,c);
      if(!hex.test(r?.signature??'')||!hex.test(r?.key??''))throw Error('invalid-signature');
      return {signature:r.signature,key:r.key};
    },
    async submitTx(cbor){
      await assertAccount(wallet,c);
      const tx=Serialization.Transaction.fromCbor(cbor);
      if(!tx.witnessSet().vkeys()?.size()||tx.body().outputs().some(o=>o.address().getNetworkId()!==0))throw Error('not-preprod-tx');
      const expected=tx.getId();
      const result=await post(preprod,'submittx',bytes(cbor),'application/cbor');
      if(result!==expected)throw Error('invalid-submission-receipt');
      return result;
    },
  };
}

let config;
try{
  const r=await fetch('/api/google-wallet/config',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(7000)});
  if(r.ok)config=await r.json();
}catch{}
let configured=config?.network==='preprod'&&typeof config.projectId==='string'&&/^[a-zA-Z0-9_-]{8,100}$/.test(config.projectId);
if(configured){
  try{({Web3Wallet,Serialization,Cardano}=await import('./utxos-browser.mjs'));}
  catch{configured=false;}
}
if(globalThis.document){
  say(configured?'ready':'unavailable');
  const extension=el('google-extension');
  const updateExtensionLink=()=>{extension.href='/demo'+(/^#plan=[A-Za-z0-9_-]{1,5000}$/.test(location.hash)?location.hash:'');};
  updateExtensionLink();
  window.addEventListener('hashchange',updateExtensionLink);
}
const provider={
  name:'Google wallet · UTXOS',
  async enable(){
    if(!configured)throw Error('google-unconfigured');
    connectionIssue='googleHostedUnavailable';
    try{
      const wallet=await Web3Wallet.enable({projectId:config.projectId,directTo:'google',networkId:0});
      const session=await adapt(wallet);
      hosted=wallet;active=session;
      el('google-logout').hidden=false;el('google-sign-check').hidden=false;
      say('connected');
      return session;
    }catch(error){
      const message=String(error?.info??error?.message??'');
      if(message==='wallet-network'){
        connectionIssue='googleWrongNetwork';say('wrongNetwork');
      }else if(/popup blocked/i.test(message)){
        connectionIssue='googlePopupBlocked';say('popupBlocked');
      }else if(/window was closed/i.test(message)){
        connectionIssue='googlePopupClosed';say('popupClosed');
      }else say('hostedUnavailable');
      throw error;
    }
  },
};
export const googleConfigured=Boolean(configured);
export const googleConnectionIssue=()=>connectionIssue;
export const walletProviders=googleConfigured?{google:provider}:{};

if(globalThis.document) {
el('disconnect').addEventListener('click',()=>{ active=null;el('google-sign-check').hidden=true; });
el('google-logout').addEventListener('click',async()=>{
  if(!hosted)return;
  if(el('disconnect').disabled)return;
  el('google-logout').disabled=true;
  say('logoutPending');
  try{
    await hosted.disable();
    hosted=active=null;
    el('disconnect').click();
    el('google-logout').hidden=el('google-sign-check').hidden=true;
    say('disconnected');
  }catch{say('logoutFailed');}
  finally{el('google-logout').disabled=false;}
});
el('google-sign-check').addEventListener('click',async()=>{
  if(!active||el('disconnect').disabled||el('disconnect').hidden)return;
  const api=active;
  const button=el('google-sign-check');
  button.disabled=true;
  try{
    const address=await api.getChangeAddress();
    const raw=crypto.getRandomValues(new Uint8Array(32));
    const nonce=Array.from(raw,x=>x.toString(16).padStart(2,'0')).join('');
    const input='Dyad Preprod wallet signature check (no transaction)\n'+location.origin+'\n'+nonce;
    const payload=Array.from(new TextEncoder().encode(input),x=>x.toString(16).padStart(2,'0')).join('');
    const signature=await api.signData(address,payload);
    const verified=await post('','/api/google-wallet/proof',JSON.stringify({address,nonce,signature}));
    if(active===api)say(verified.valid?'verified':'invalid');
  }catch{if(active===api)say('cancelled');}
  finally{button.disabled=false;}
});
}
export {adapt,normalizeAddress,asWitness,uint};
