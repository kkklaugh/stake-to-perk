// Feature remains disabled in the entrypoints until independent review.
// Reuse the same Google/CIP30 session; never ask for private keys.
const HOST='https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app';
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const validAddress=x=>typeof x==='string'&&/^00[0-9a-f]{112}$/.test(x);
const check=x=>{if(!x)throw Error('wallet-preparation-state');};
const samePayment=(a,b)=>validAddress(a)&&validAddress(b)&&a.slice(2,58)===b.slice(2,58);
const key=owner=>'dyad-preprod:wallet-preparation:v1:'+owner.slice(2,58);
export function bindWalletPreparation({context,request,guard,storage=globalThis.localStorage,origin=()=>globalThis.location?.origin,locks=globalThis.navigator?.locks}){
 let flight=false,prepared=null;
 const recoverable=()=>origin()===HOST&&guard?.ready?.()===true;
 const enabled=terms=>recoverable()&&terms?.walletPreparationEnabled===true&&typeof locks?.request==='function';
 async function current(captured){
  const c=context();check(c?.active&&c.accessPass&&(!captured||c.active===captured.active));
  const wallet=await c.snapshot({identityOnly:true});
  check(context()?.active===c.active&&wallet.networkId===0&&validAddress(wallet.changeAddress)&&(!captured||wallet.changeAddress===captured.owner));
  return {c,wallet,captured:{active:c.active,owner:wallet.changeAddress}};
 }
 function pending(owner){const x=storage.getItem(key(owner));if(x==null)return null;const r=JSON.parse(x);check(samePayment(r.owner,owner)&&hash(r.txHash)&&Number.isSafeInteger(r.expiresAtSlot)&&Array.isArray(r.inputs)&&typeof r.changeLovelace==='string');return r;}
 async function quote(terms,requiredOrdinary,failureTicket){
  check(enabled(terms)&&!flight&&typeof requiredOrdinary==='string'&&/^[1-9][0-9]{0,15}$/.test(requiredOrdinary)&&typeof failureTicket==='string');flight=true;prepared=null;
  try{
   const {c,captured}=await current();check(!pending(captured.owner));
   const wallet=await c.snapshot({allowEmpty:false});check(wallet.changeAddress===captured.owner&&wallet.networkId===0);await current(captured);
   const q=await request('/api/v3/wallet-preparation/quote',{wallet,accessPass:c.accessPass,failureTicket});
   await guard.assertQuote(q,wallet,requiredOrdinary);await current(captured);
   prepared={q,captured,requiredOrdinary};return q;
  }finally{flight=false;}
 }
 async function sign(terms,expected){
  check(enabled(terms)&&!flight&&prepared?.q===expected);const p=prepared;prepared=null;flight=true;
  try{
   // Same-browser atomic lock; server CAS must separately fence tabs/devices.
   return await locks.request(key(p.captured.owner),{ifAvailable:true},async lock=>{
    check(lock&&!pending(p.captured.owner));
    const {c}=await current(p.captured),wallet=await c.snapshot({allowEmpty:false});
    check(wallet.changeAddress===p.captured.owner);
    await guard.assertQuote(p.q,wallet,p.requiredOrdinary);await current(p.captured);
    // Reserve the exact signed-body hash BEFORE wallet approval is requested.
    // If signature/response is lost, status remains fenced until independent expiry.
    const reserved=await request('/api/v3/wallet-preparation/reserve',{ticket:p.q.ticket,wallet,accessPass:c.accessPass});
    check(reserved?.txHash===p.q.txHash&&reserved.reserved===true);
    const receipt={owner:p.captured.owner,txHash:p.q.txHash,expiresAtSlot:p.q.expiresAtSlot,changeLovelace:p.q.changeLovelace,inputs:p.q.inputs};
    storage.setItem(key(receipt.owner),JSON.stringify(receipt));check(pending(receipt.owner)?.txHash===receipt.txHash);
    await current(p.captured);
    const witness=await c.sign(p.q.unsignedCbor,{identityOnly:true,intentEnvelope:{kind:'wallet-preparation',quote:p.q,requiredOrdinary:p.requiredOrdinary}});await current(p.captured);
    const a=await request('/api/v3/wallet-preparation/assemble',{ticket:p.q.ticket,wallet:{networkId:0,changeAddress:p.captured.owner},accessPass:c.accessPass,witness});
    check(a?.txHash===p.q.txHash&&typeof a.signedCbor==='string');await guard.assertAssembled(p.q,a.signedCbor,p.captured.owner);
    await current(p.captured);
    try{await c.submit(a.signedCbor);}catch{/* unknown broadcast outcome remains pending */}
    return receipt;
   });
  }finally{flight=false;}
 }
 async function confirm(terms){
  if(!recoverable())return null;
  const {c,captured}=await current(),local=pending(captured.owner);
  // Retrieve a previously sealed reservation after lost local storage or on another device.
  const status=await request('/api/v3/wallet-preparation/status',{wallet:{networkId:0,changeAddress:captured.owner},accessPass:c.accessPass});
  await current(captured);
  let receipt=local??status?.receipt;if(!receipt)return null;
  if(local&&status?.receipt&&local.txHash!==status.receipt.txHash){const old=await guard.confirm(local,local.owner);check(['confirmed','expired-unconfirmed'].includes(old?.state));await current(captured);if(pending(captured.owner)?.txHash===local.txHash)storage.removeItem(key(captured.owner));receipt=status.receipt;}
  if(!local&&['confirmed','expired-unconfirmed'].includes(status?.state))return null;
  check(samePayment(receipt.owner,captured.owner)&&hash(receipt.txHash)&&(!status?.receipt||receipt.txHash===status.receipt.txHash));
  const proved=await guard.confirm(receipt,receipt.owner);
  if(!['confirmed','expired-unconfirmed'].includes(proved?.state)){await current(captured);if(status?.receipt?.txHash===receipt.txHash&&status.state==='pending'){const old=pending(captured.owner);if(!old||old.txHash===receipt.txHash){storage.setItem(key(captured.owner),JSON.stringify(receipt));check(pending(captured.owner)?.txHash===receipt.txHash);}}return {state:'pending'};}
  await current(captured);
  // Server status independently verifies and retires the same reservation.
  check(status?.state===proved.state&&status?.receipt?.txHash===receipt.txHash);
  const latest=pending(captured.owner);if(latest?.txHash===receipt.txHash)storage.removeItem(key(captured.owner));
  return proved;
 }
 return {enabled,recoverable,quote,sign,confirm,pending,clear:()=>{prepared=null;}};
}
