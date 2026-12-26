import {nativeManualPath} from './native-manual-owner-wire.mjs';
import {createNativeManualOwnerApi} from './native-manual-owner.mjs';
import {createNativeManualEndpoint} from './native-manual-owner-endpoint.mjs';
import {validNativeManualCatalog} from './native-manual-owner-schema.mjs';
import {createNativeHandoff} from './native-handoff.mjs';
import {walletPreparationPath,validPreparationRows,createWalletPreparationApi,preparationBlocks} from './wallet-preparation-api.mjs';
import {payWalletPath,createPayWalletApi,createPayWalletAccounting,validPayWalletRows} from './pay-wallet-api.mjs';
import {autopayPath,createAutopayApi,createAutopayAccounting,validAutopayRows,validAutopayRevenue} from './autopay-api.mjs';
import {createPay,manualPayBlocks,payMembershipKey,payAction,payMerchantRevenue,validPayments,validPayRevenue} from './evergreen-pay.mjs';
import {createPartnerApi,partnerPath} from './partner-api.mjs';
import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {evaluateAccess,evaluateEligibility, getTier, hash32, index, isSelf, merchantId, network, normalizeOffers, observesStake, stakeLovelace, stakeOffer, tiers, version, walletIdentity} from './evergreen-policy.mjs';

const path = '/api/v2/evergreen';
const statuses = {'cache-control':'no-store','x-content-type-options':'nosniff'};
const reply = (data,status=200) => Response.json({network,version,...data},{status,headers:statuses});
const reject = (code,status=400) => reply({code},status);
const maxOffers = 48;
const maxBody = 230000;
const challengeTTL = 90000;
const paySessionTTL = 8 * 60 * 60 * 1000;
const maxPaySessions = 120;
const noncePattern = /^[A-Za-z0-9_-]{22}$/;

function validNativeReadSessions(rows){return rows===undefined||Array.isArray(rows)&&rows.length<=maxPaySessions&&rows.every(r=>r&&Object.keys(r).length===3&&noncePattern.test(r.id??'')&&index(r.expires)&&hash32.test(r.addressDigest??''))&&new Set(rows.map(r=>r.id)).size===rows.length;}
function validPaySessions(sessions) {
  return sessions === undefined || (Array.isArray(sessions) && sessions.length <= maxPaySessions &&
    sessions.every(row => row && typeof row.id === 'string' && noncePattern.test(row.id) && index(row.expires)) &&
    new Set(sessions.map(row => row.id)).size === sessions.length);
}

async function jsonBody(req,limit=maxBody) {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json' || !req.body) throw Error('body');
  const reader = req.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const {value,done} = await reader.read();
    if (done) break;
    if ((size += value.length) > limit) { await reader.cancel(); throw Error('body'); }
    parts.push(value);
  }
  const raw = JSON.parse(Buffer.concat(parts).toString('utf8'));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('body');
  return raw;
}

function shopName(raw) {
  if (typeof raw !== 'string' || raw.length > 120 || !/^[\p{L}\p{M}\p{N} .,&'’()·・-]+$/u.test(raw)) return null;
  const name = raw.normalize('NFC').trim().replace(/ +/g,' ');
  return [...name].length <= 40 && /[\p{L}\p{N}]/u.test(name) ? name : null;
}
function validShop(shop) {
  if (!shop || !merchantId.test(shop.id) || !walletIdentity(shop.address) ||
      typeof shop.public !== 'boolean' || (shop.hadStake!==undefined && typeof shop.hadStake!=='boolean') || (shop.activationFee!=null&&typeof shop.activationFee!=='boolean') || shopName(shop.name) !== shop.name) return false;
  const offers=normalizeOffers(shop.offers);
  const payOffers=shop.payOffers===undefined ? [] : normalizeOffers(shop.payOffers,{pay:true});
  return offers!==null && JSON.stringify(offers)===JSON.stringify(shop.offers) && payOffers!==null &&
    (shop.payOffers===undefined || JSON.stringify(payOffers)===JSON.stringify(shop.payOffers));
}
export const emptyEvergreen = () => ({version,shops:[],consumed:[],joins:[]});
export function checkEvergreenState(state) {
  if (state?.version !== version || !Array.isArray(state.shops) || state.shops.length > maxOffers ||
      !state.shops.every(validShop) || new Set(state.shops.map(s=>s.id)).size !== state.shops.length ||
      new Set(state.shops.map(s=>walletIdentity(s.address).payment)).size !== state.shops.length ||
      new Set(state.shops.map(s=>walletIdentity(s.address).stake)).size !== state.shops.length ||
      (state.joins!=null && (!Array.isArray(state.joins)||state.joins.length>240||!state.joins.every(row=>hash32.test(row?.key)&&hash32.test(row?.txHash)&&index(row.until))||new Set(state.joins.map(row=>row.key)).size!==state.joins.length))||
      !validNativeManualCatalog(state) || !validPreparationRows(state.walletPreparations) || !validPayWalletRows(state.payWallets) || !validAutopayRows(state.autopayVaults) || !validAutopayRevenue(state.autopayRevenue) || !validPaySessions(state.paySessions) || !validNativeReadSessions(state.nativeReadSessions) || !validPayments(state.payments) || !validPayRevenue(state.payRevenue) || !Array.isArray(state.consumed) || state.consumed.length > 80 ||
      !state.consumed.every(r=>Array.isArray(r) && r.length===2 && /^[A-Za-z0-9_-]{22}$/.test(r[0]) && index(r[1]))) throw Error('state');
  return state;
}

export function createEvergreen({store,secret,verifyProof,chain,clock=Date.now,partnerConfig=[],autopayFactory,legacyAutopayFactory,keeperAccess,keeperNamespace,enrollmentAllowed=()=>true,allowLegacyManualForMigrationFixture=false,walletFactory,walletConfig,walletKeeperAccess,walletDeploymentSha,preparationRuntime,nativeTermsAccess,nativeStakeQuoteAllowed=false,nativeHandoffConfig,nativeManualConfig}) {
  const mac = (purpose,data) => createHmac('sha256',secret).update(version+':'+purpose+':').update(data).digest();
  const shopId = identity => mac('shop',identity.payment).toString('hex').slice(0,32);
  const seal = (purpose,payload) => {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return body+'.'+mac(purpose,body).toString('base64url');
  };
  const open = (purpose,token,origin) => {
    if (typeof token !== 'string' || token.length > 206000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const [payload,signature] = token.split('.');
    const signatureBytes=Buffer.from(signature,'base64url'),payloadBytes=Buffer.from(payload,'base64url');
    if(signatureBytes.toString('base64url')!==signature||payloadBytes.toString('base64url')!==payload||!timingSafeEqual(signatureBytes,mac(purpose,payload)))return null;
    const data = JSON.parse(Buffer.from(payload,'base64url'));
    return data?.origin === origin && index(data.expires) && clock() < data.expires ? data : null;
  };
  const offerLine = ({id,perks,lovelace,enabled}) => id+': '+perks+
    (lovelace===undefined?'':' | '+lovelace+' lovelace')+(enabled===undefined?'':enabled?' | enabled':' | disabled');
  const message = ({operation,origin,address,expires,nonce,shop,name,offers,payOffers,activationFee}) => Buffer.from([
    'Dyad '+version, network, operation, origin, address, nonce, new Date(expires).toISOString(),
    ...(shop ? [shop] : []), ...(name ? [name] : []),
    ...(operation==='pay-portfolio'?['Read my Pay memberships and my merchant Pay totals (no transaction, revocable, up to 8 hours)']:[]),
    ...(offers ? offers.length ? offers.map(offerLine) : ['Stake: clear all tiers'] : []),
    ...(offers || activationFee!==undefined ? ['Activation fee: '+(activationFee?'enabled (waived below ledger minimum)':'disabled')] : []),
    ...(payOffers ? payOffers.length ? ['Pay (30 days)',...payOffers.map(offerLine)] : ['Pay: clear all tiers'] : [])
  ].join('\n'));
  const read = async (forWrite=false) => {
    try{
      const record=await store.read({forWrite});
      return {...record,state:checkEvergreenState(record.state)};
    }catch(error){if(error?.code==='catalog-conflict')throw error;throw Object.assign(Error('catalog read unavailable'),{code:'directory-unavailable'});}
  };
  const write=async(revision,state)=>{
    const pending=(state.payments??[]).filter(row=>row.confirmedAt===undefined).length;
    if (Buffer.byteLength(JSON.stringify(state))+pending*190>196608)
      throw Object.assign(Error('catalog write exceeds bound'),{code:'directory-full'});
    try{return await store.write(revision,state);}
    catch{throw Object.assign(Error('catalog write unavailable'),{code:'directory-unavailable'});}
  };
  const publicShop = (shop,privateProfile=false) => {
    const visible=offers=>offers.filter(o=>privateProfile||o.enabled!==false);
    return {id:shop.id,name:shop.name,activationFee:shop.activationFee===true,
      offers:visible(shop.offers).map(o=>({...getTier(o.id),...o,enabled:o.enabled!==false})),
      payOffers:visible(shop.payOffers??[]).map(o=>({...o,enabled:o.enabled!==false,paymentDays:30,...(walletConfig?.uiEnabled?{recipientAddress:shop.address}:{})}))};
  };
  const listed=shop=>shop.public && [...shop.offers,...(shop.payOffers??[])].some(o=>o.enabled!==false);
  const retryDelay=attempt=>new Promise(resolve=>setTimeout(resolve,Math.min(1400,120*2**attempt)+Math.floor(Math.random()*80)));
  async function consume(claim,update) {
    for (let attempt=0;attempt<6;attempt++) {
      if(attempt)await retryDelay(attempt-1);
      let record;
      try{record=await read(true);}catch(error){if(error?.code==='catalog-conflict')continue;throw error;}
      if (clock() >= claim.expires) return reject('expired',409);
      const consumed = record.state.consumed.filter(([,expires])=>expires>clock());
      if (consumed.some(([nonce])=>nonce===claim.nonce)) return reject('used',409);
      if(consumed.length>=80){console.warn('[evergreen] catalog nonce rate limit');return reject('directory-rate-limit',429);}
      const result = await update(record.state.shops,record.state);
      if (result.error) return reject(result.error,result.status??409);
      const shops = result.shops ?? record.state.shops;
      if (shops.length > maxOffers) return reject('directory-full',409);
      if (await write(record.version,{...record.state,version,shops,...(result.paySessions ? {paySessions:result.paySessions} : {}),...(result.nativeReadSessions?{nativeReadSessions:result.nativeReadSessions}:{}),consumed:[...consumed,[claim.nonce,claim.expires]]})) return result.reply;
    }
    console.warn('[evergreen] catalog compare-and-swap retries exhausted');
    return reject('busy',409);
  }

  const joinKey=(shop,member)=>mac('join-reservation',shop+':'+member.payment).toString('hex');
  async function reserveJoin(prepared,member,owner){
    // A fully signed but not-yet-included transaction can race another browser.
    // Compare-and-swap prevents issuing two independent signed joins within its validity window.
    const key=joinKey(prepared.shop,member);
    const txHash=prepared.preview.txHash;
    for(let attempt=0;attempt<4;attempt++){
      if(attempt)await retryDelay(attempt-1);
      let head,record;
      try{[head,record]=await Promise.all([chain.tip(),read(true)]);}catch(error){if(error?.code==='catalog-conflict')continue;throw error;}
      if(head.slot>=prepared.preview.expiresAtSlot)return 'preview-expired';
      const current=record.state.shops.find(s=>s.id===prepared.shop&&s.public);
      const offer=current&&stakeOffer(current.offers,prepared.tier);
      if(!offer||Boolean(current.activationFee)!==Boolean(prepared.activationFee)||walletIdentity(current.address).payment!==owner.payment||walletIdentity(current.address).stake!==owner.stake)return 'not-listed';
      if(stakeLovelace(offer)!==(prepared.stakeLovelace??getTier(prepared.tier)?.lovelace))return 'price-changed';
      const joins=(record.state.joins??[]).filter(row=>row.until>head.slot);
      const existing=joins.find(row=>row.key===key);
      if(existing)return existing.txHash===txHash?null:'join-pending';
      if(await chain.hasPosition(owner,member))return 'already-subscribed';
      if(joins.length>=240)return 'busy';
      if(await write(record.version,{...record.state,joins:[...joins,{key,txHash,until:prepared.preview.expiresAtSlot+120}]}))return null;
    }
    return 'busy';
  }
  async function position(shop,address,supplied) {
    const member = walletIdentity(address);
    const owner = walletIdentity(shop.address);
    if (!member || !owner) return {error:'wallet-address'};
    if (isSelf(member,owner)) return {error:'same-role'};
    const evidence = supplied??await chain.observe(owner,member);
    const freeLegacy=!shop.activationFee&&evidence.currentlyDelegated===true;
    const status = evaluateAccess({offers:shop.offers,...evidence,freeLegacy});
    return {...status,merchantName:shop.name,positions:evidence.positions.map(p=>{
      const {txHash,outputIndex,tier,lovelace,confirmed}=p;
      const individual=evaluateAccess({offers:shop.offers,...evidence,freeLegacy,positions:[p]});
      const epoch=evidence.currentEpoch ?? evidence.activeEpoch;
      const reason=individual.state==='eligible'?'eligible':individual.state==='inactive'?'notAvailable':
        (p.transactionConfirmed??confirmed)===false?'pendingConfirmation':
        Number.isSafeInteger(epoch)&&Number.isSafeInteger(p.epoch)&&epoch<p.epoch+2?'pendingSnapshot':'pendingEvidence';
      // Reward attribution is distinct from whether a merchant still offers this tier.
      const activeReward=evaluateEligibility({...evidence,offers:[{id:tier,lovelace}],positions:[p]}).state==='eligible';
      return {txHash,outputIndex,tier,lovelace,confirmed,reason,activationLovelace:p.activationLovelace??null,rewardActive:activeReward,rewardWindow:activeReward?evidence.rewardWindow??null:null,rewardRate:(activeReward?evidence.activePoolRate:evidence.currentPoolRate)??null};
    }), observedAtEpoch:evidence.activeEpoch ?? null};
  }
  function readPaySession(input,origin) {
    const claim = open('pay-portfolio',input.accessPass,origin);
    const address = input.wallet?.changeAddress;
    return claim && input.wallet?.networkId === 0 && walletIdentity(address) && claim.address === address &&
      typeof claim.id === 'string' && noncePattern.test(claim.id) ? claim : null;
  }

  function allowsPayPortfolio(input,origin,state) {
    const claim = readPaySession(input,origin);
    return claim !== null && (state.paySessions??[]).some(row=>row.id===claim.id && row.expires===claim.expires);
  }

  const addressDigest=address=>createHash('sha256').update(address).digest('hex');
  function readNativeSession(input,origin){
    if(!nativeHandoffConfig)return null;
    const claim=open('native-read-portfolio',input.accessPass,origin),address=input.wallet?.changeAddress;
    return claim&&claim.kind==='native-read-only'&&input.wallet?.networkId===0&&walletIdentity(address)&&claim.address===address&&noncePattern.test(claim.id??'')?claim:null;
  }
  function allowsNativeReadPortfolio(input,origin,state){
    const c=readNativeSession(input,origin);return !!c&&(state.nativeReadSessions??[]).some(r=>r.id===c.id&&r.expires===c.expires&&r.addressDigest===addressDigest(c.address));
  }
  // Dedicated purpose accepted only by explicitly read-only data routes.
  // No older validator can open the same token under pay-portfolio.
  const allowsReadPortfolio=(input,origin,state)=>allowsPayPortfolio(input,origin,state)||allowsNativeReadPortfolio(input,origin,state);
  async function revokePaySession(input,origin) {
    const native=readNativeSession(input,origin),claim=native??readPaySession(input,origin),field=native?'nativeReadSessions':'paySessions';
    if (!claim) return reject('proof',403);
    for (let attempt=0;attempt<6;attempt++) {
      if (attempt) await retryDelay(attempt-1);
      let record;
      try { record=await read(true); }
      catch (error) { if (error?.code==='catalog-conflict') continue; throw error; }
      const sessions=record.state[field]??[];
      if (!sessions.some(row=>row.id===claim.id && row.expires===claim.expires&&(!native||row.addressDigest===addressDigest(claim.address)))) return reply({revoked:true});
      const remaining=sessions.filter(row=>row.id!==claim.id && row.expires>clock());
      if (await write(record.version,{...record.state,[field]:remaining})) return reply({revoked:true});
    }
    return reject('busy',409);
  }

  const handoffReadOnly=(input,origin)=>!!readNativeSession(input,origin);
  const nativeHandoff=nativeHandoffConfig&&createNativeHandoff({enabled:true,clock,seal,open,verifyProof,consume,reply,reject,snapshot:nativeHandoffConfig.snapshot,issuer:nativeHandoffConfig.issuer,
    readPortfolio:async (input,origin)=>allowsNativeReadPortfolio(input,origin,(await read()).state),
    issuePortfolio:({claim,state,address,origin})=>{
      const now=clock(),active=(state.nativeReadSessions??[]).filter(row=>row.expires>now);
      if(active.length>=maxPaySessions)return {error:'portfolio-capacity',status:429};
      const accessPassExpiresAt=now+30*60*1000;
      const session={id:claim.nonce,expires:accessPassExpiresAt,addressDigest:addressDigest(address)};
      const accessPass=seal('native-read-portfolio',{id:session.id,expires:session.expires,origin,address,kind:'native-read-only'});
      return {nativeReadSessions:[...active,session],reply:reply({address,accessPass,accessPassExpiresAt,readOnly:true})};
    }});

  const autopayChain=autopayFactory&&autopayFactory(mac);
  const legacyAccounting=createAutopayAccounting({autopay:autopayChain,legacyAutopay:legacyAutopayFactory&&legacyAutopayFactory(mac),mac});
  const manualBlocks=(state,shop,member)=>manualPayBlocks(state,shop,member,mac,clock());
  const walletChain=walletFactory&&walletFactory(mac);
  const walletAccounting=createPayWalletAccounting({walletChain,mac,now:clock});
  const manualEndpoint=nativeManualConfig&&walletChain&&createNativeManualEndpoint({
    mode:nativeManualConfig.mode,now:clock,authorize:nativeManualConfig.authorize,currentSigner:nativeManualConfig.currentSigner,
    verifyLocalJournalAttestation:nativeManualConfig.verifyLocalJournalAttestation,
    serviceFor:async ({phase,payload,guard,verifyAttemptAttestation})=>{
      const scoped=async (p,x)=>{if(p!==phase||x!==payload)return false;await guard();return true;};
      return createNativeManualOwnerApi({walletChain,accounting:walletAccounting,read,write,snapshot:nativeManualConfig.snapshot,seal,open,verifyProof,
        verifySigner:scoped,authorize:scoped,verifyAttemptAttestation,proveTerminal:nativeManualConfig.proveTerminal,preparationFence:(state,owner)=>preparationBlocks(state,mac,owner),allowedOwnerDigest:nativeManualConfig.mode.pin.ownerDigest,clock});
    }
  });
  const autopayAccounting={
    ...legacyAccounting,
    async access(state,shop,member){return [...await legacyAccounting.access(state,shop,member),...await walletAccounting.access(state,shop,member)];},
    async blocksManual(state,shop,member){return await legacyAccounting.blocksManual(state,shop,member)||await walletAccounting.blocksLegacy(state,shop,member);},
    async revenue(state,shop){const a=await legacyAccounting.revenue(state,shop),b=await walletAccounting.revenue(state,shop);return {total:String(BigInt(a.total)+BigInt(b.total)),count:a.count+b.count,activePayments:[...new Set([...a.activePayments,...b.activePayments])],coverage:a.coverage==='all-recorded'&&b.coverage==='all-recorded'?'all-recorded':'retained-plus-new'};}
  };
  const walletApi=walletChain&&createPayWalletApi({walletChain,accounting:walletAccounting,legacyBlocks:async(state,shop,member)=>manualBlocks(state,shop,member)||await legacyAccounting.blocksManual(state,shop,member),read,write,retryDelay,clock,seal,open,reply,reject,allowsPayPortfolio,allowsReadPortfolio,config:walletConfig??{},keeperNamespace,preparationFence:(state,owner)=>preparationBlocks(state,mac,owner)});

  const preparationApi=preparationRuntime&&walletChain&&createWalletPreparationApi({
    ...preparationRuntime,config:walletConfig??{},read,write,mac,seal,open,clock,allowsPayPortfolio,reply,reject,
    recheckFailure:async(claim,input,origin)=>{
      const {op,...intent}=claim.intent??{};if(!['open','topup','withdraw','mandate','cancel','prune','close'].includes(op))return false;
      const fields=Object.fromEntries(Object.entries(intent).filter(([,v])=>v!==null));
      const response=await walletApi(op+'-quote',{...fields,wallet:input.wallet,accessPass:input.accessPass},origin,false);
      if(response.status!==409)return false;const data=await response.json();return data.code==='wallet-collateral'&&data.requiredOrdinary===claim.requiredOrdinary&&typeof data.failureTicket==='string';
    },
    blocksV3:async(state,owner)=>{
      const rows=walletAccounting.related(state,owner);
      for(const row of rows){const r=await walletAccounting.inspect(row);
        if(r.pending||(!r.latest&&!r.reclaimable)||(r.latest&&!r.latest.confirmed))return true;}
      return false;
    }
  });
  const pay=createPay({chain,read,write,retryDelay,clock,mac,seal,open,reply,reject,allowsPayPortfolio,allowsReadPortfolio,autopayAccounting,recurringOnly:Boolean(autopayChain||walletChain)&&!allowLegacyManualForMigrationFixture});
  const partnerApi=createPartnerApi({config:partnerConfig,secret,read,consume,verifyProof,chain,clock});
  const autopay=autopayChain&&createAutopayApi({autopay:autopayChain,accounting:legacyAccounting,externalBlocks:walletAccounting.blocksLegacy,manualBlocks,read,write,retryDelay,clock,seal,open,mac,
    reply,reject,allowsPayPortfolio,allowsReadPortfolio,enrollmentAllowed:async terms=>!walletConfig?.uiEnabled&&await enrollmentAllowed(terms),keeperNamespace});

  return async function evergreen(req) {
    const url = new URL(req.url);
    if(url.pathname===nativeManualPath)return manualEndpoint?manualEndpoint(req):reject('native-manual-paused',503);
    if(/^\/api\/v2\/evergreen\/native-handoff-(?:terms|start|redeem|snapshot)$/.test(url.pathname)){
      if(!nativeHandoff||url.search)return reject('native-handoff-unavailable',503);
      const action=url.pathname.split('/').at(-1);
      if(action==='native-handoff-terms')return req.method==='GET'?nativeHandoff(action,{},url.origin):reject('method',405);
      if(req.method!=='POST'||req.headers.get('origin')!==url.origin||req.headers.get('sec-fetch-site')!=='same-origin'||req.headers.get('sec-fetch-mode')!=='cors')return reject('origin',403);
      let input;try{const len=req.headers.get('content-length');if(len!==null&&(!/^\d+$/.test(len)||Number(len)>20000))throw Error('size');input=await jsonBody(req,20000);}catch{return reject('bad-request');}
      try{return await nativeHandoff(action,input,url.origin);}catch{return reject('native-handoff-unavailable',503);}
    }
    const preparationRoute=walletPreparationPath.exec(url.pathname);
    if(preparationRoute){
      if(!preparationApi)return reject('wallet-preparation-disabled',503);
      if(req.method!=='POST')return reject('method',405);
      if(req.headers.get('origin')!==url.origin)return reject('origin',403);
      let input;try{input=await jsonBody(req);}catch{return reject('bad-request');}
      if(handoffReadOnly(input,url.origin))return reject('native-handoff-read-only',403);
      return preparationApi(preparationRoute[1],input,url.origin);
    }
    const walletRoute=payWalletPath.exec(url.pathname);
    if(walletRoute){
      const action=walletRoute[1];
      if(!walletApi)return action==='terms'&&req.method==='GET'?reply({scheme:'dyad-pay-wallet-v3',uiEnabled:false,writesEnabled:false}):reject('wallet-disabled',503);
      const method=action==='terms'?'GET':'POST';
      if(req.method!==method)return reject('method',405);
      if(method==='GET')return walletApi(action,{},url.origin);
      if(req.headers.get('origin')!==url.origin)return reject('origin',403);
      let input;try{input=await jsonBody(req);}catch{return reject('bad-request');}
      if(handoffReadOnly(input,url.origin)&&!['positions','status'].includes(action))return reject('native-handoff-read-only',403);
      const keeper=walletKeeperAccess?.(req,url.origin)===true;
      if(keeper&&(typeof walletDeploymentSha!=='string'||!/^[a-f0-9]{40}$/.test(walletDeploymentSha)))return reject('wallet-unavailable',503);
      const response=await walletApi(action,input,url.origin,keeper);
      // Only authenticated isolated V3 worker requests get the exact actual
      // deployment identity; never trust a request header or public UI value.
      if(keeper)response.headers.set('x-dyad-v3-deployment-sha',walletDeploymentSha);
      return response;
    }
    const autopayRoute=autopayPath.exec(url.pathname);
    if (autopayRoute) {
      const action=autopayRoute[1];
      if (['keeper-vaults'].includes(action) && !keeperAccess?.(req,url.origin)) return reject('autopay-not-found',404);
      if (!autopay) return reject('autopay-disabled',503);
      const method=action==='terms'?'GET':'POST';
      if (req.method!==method) return reject('method',405);
      if (method==='GET') return autopay(action,{},url.origin);
      if (req.headers.get('origin')!==url.origin) return reject('origin',403);
      let input;
      try {input=await jsonBody(req);} catch {return reject('bad-request');}
      if(handoffReadOnly(input,url.origin)&&!['positions','status'].includes(action))return reject('native-handoff-read-only',403);
      return autopay(action,input,url.origin);
    }
    if(partnerPath.test(url.pathname))return partnerApi(req);
    const action = url.pathname.slice(path.length).replace(/^\//,'') || 'directory';
    if (req.method==='GET'&&action==='native-terms') {
      if(typeof nativeTermsAccess!=='function'||!nativeTermsAccess(req,url.origin)||!walletConfig?.uiEnabled)return reject('native-terms-disabled',403);
      try{
        const {state}=await read();
        return reply({listings:state.shops.filter(listed).map(s=>({id:s.id,name:s.name,stakeRecipientAddress:s.address,activationFee:s.activationFee===true,offers:publicShop(s).offers,payOffers:publicShop(s).payOffers}))});
      }catch{return reject('directory-unavailable',503);}
    }
    if (req.method === 'GET' && action === 'directory') {
      try {
        const {state} = await read();
        return reply({tiers,listings:state.shops.filter(listed).map(shop=>publicShop(shop))});
      } catch { return reject('directory-unavailable',503); }
    }
    if (req.method !== 'POST' || req.headers.get('origin') !== url.origin) return reject('origin',403);
    let input;
    try { input = await jsonBody(req); } catch { return reject('bad-request'); }
    try {
      if (payAction.test(action)){if(handoffReadOnly(input,url.origin)&&!['pay-positions','pay-status','pay-access-check'].includes(action))return reject('native-handoff-read-only',403);return await pay.handle(action,input,url.origin);}
      if (action === 'challenge') {
        const {operation,address} = input;
        if (!['register','publish','unlist','profile','access','pay-access','pay-portfolio'].includes(operation) || !walletIdentity(address)) return reject('bad-request');
        const name = operation==='register' || operation==='publish' ? shopName(input.name) : undefined;
        const publish=operation==='publish';
        const access=operation==='access'||operation==='pay-access';
        const offers = publish && input.offers!==undefined ? normalizeOffers(input.offers) : undefined;
        const payOffers = publish && input.payOffers!==undefined ? normalizeOffers(input.payOffers,{pay:true}) : undefined;
        const shop = access ? input.shop : undefined;
        const activationFee=publish ? input.activationFee : undefined;
        if ((operation==='register' && !name) || offers===null || payOffers===null ||
            (publish && (!name || offers===undefined && payOffers===undefined)) ||
            (activationFee!==undefined && typeof activationFee!=='boolean') || (access && !merchantId.test(shop)))
          return reject('bad-request');
        const claim = {operation,address,origin:url.origin,name,offers,payOffers,shop,activationFee,expires:clock()+challengeTTL,nonce:randomBytes(16).toString('base64url')};
        const text = message(claim);
        if (text.length>1500) return reject('perks-too-long');
        return reply({challenge:seal('challenge',claim),message:text.toString('hex')});
      }
      if (action === 'prove') {
        const claim = open('challenge',input.challenge,url.origin);
        if (!claim || !verifyProof(input.signature,claim.address,message(claim))) return reject('proof',403);
        const owner = walletIdentity(claim.address);
        if (claim.operation === 'pay-portfolio') {
          return consume(claim,(_shops,state)=>{
            const now=clock();
            const active=(state.paySessions??[]).filter(row=>row.expires>now);
            if (active.length>=maxPaySessions) return {error:'portfolio-capacity',status:429};
            const accessPassExpiresAt=now+paySessionTTL;
            const session={id:claim.nonce,expires:accessPassExpiresAt};
            const accessPass=seal('pay-portfolio',{...session,origin:url.origin,address:claim.address});
            return {paySessions:[...active,session],reply:reply({accessPass,accessPassExpiresAt})};
          });
        }
        if (claim.operation === 'pay-access') {
          return await consume(claim,async(shops,state)=>{
            if (!shops.some(shop=>shop.id===claim.shop)) return {error:'not-found'};
            const {state:status,tier,expiresAt}=await pay.paymentStatus(state,claim.shop,owner);
            const passExpiresAt=tier?Math.min(expiresAt,clock()+60000):null;
            const accessPass=tier?seal('pay-access',{origin:url.origin,expires:passExpiresAt,address:claim.address,shop:claim.shop}):null;
            return {reply:reply({state:status,tier,expiresAt,accessPass,accessPassExpiresAt:passExpiresAt})};
          });
        }
        if (claim.operation === 'access') {
          const {state} = await read();
          const shop = state.shops.find(s=>s.id===claim.shop);
          if (!shop) return reject('not-found',404);
          const result = await position(shop,claim.address);
          if (result.error) return reject(result.error,result.status??409);
          return consume(claim,shops=>{
            const current = shops.find(s=>s.id===shop.id);
            if (current && JSON.stringify(current.offers) === JSON.stringify(shop.offers) && Boolean(current.activationFee)===Boolean(shop.activationFee)) {
              const expiresAt=clock()+60_000;
              const accessPass=result.state==='eligible'?seal('access',{origin:url.origin,expires:expiresAt,address:claim.address,shop:shop.id,tier:result.tier}):null;
              return {reply:reply({state:result.state,tier:result.tier,accessPass,expiresAt:accessPass?expiresAt:null})};
            }
            return {error:'changed'};
          });
        }
        const id = shopId(owner);
        if(claim.operation==='register'){
          if(!await chain.verifyMerchant(owner))return reject('merchant-proof',409);
        }else if(claim.operation==='publish'){
          // Registration (or legacy first publication) already cryptographically bound both
          // payment and stake credentials. A publish still requires the registered wallet's
          // signed challenge AND a current on-chain registered/delegated stake credential.
          // Re-reading the historical delegation tx each time just makes publication brittle.
          const {state}=await read();
          const current=state.shops.find(shop=>shop.id===id);
          if(!current)return reject('merchant-unregistered',409);
          if(walletIdentity(current.address).stake!==owner.stake)return reject('merchant-wallet',409);
          if(current.name!==claim.name)return reject('merchant-name-locked',409);
          let delegated;
          try{delegated=await chain.registered(owner.stake);}
          catch{
            try{delegated=await chain.registered(owner.stake);}
            catch{console.warn('[evergreen] publish: current stake query unavailable');return reject('stake-query-unavailable',503);}
          }
          if(!delegated)return reject('stake-registration',409);
        }
        return consume(claim,shops=>{
          const current = shops.find(s=>s.id===id);
          if ((current && walletIdentity(current.address).stake!==owner.stake) ||
              shops.some(s=>s.id!==id && walletIdentity(s.address).stake===owner.stake)) return {error:'merchant-wallet'};
          if (claim.operation==='profile') return {reply:reply({profile:current ? {...publicShop(current,true),public:current.public} : null})};
          // Existing records (including pre-upgrade published shops) are already registered.
          // No operation in this API may change the canonical name without a future verified fee flow.
          if (claim.operation==='register' && current) return {error:'already-registered'};
          if (claim.operation==='publish' && !current) return {error:'merchant-unregistered'};
          if (claim.operation==='publish' && claim.name!==current.name) return {error:'merchant-name-locked'};
          if (!current && claim.operation==='unlist') return {error:'not-found'};
          const nextOffers=claim.offers??current?.offers??[];
          const record = claim.operation==='register'
            ? {id,address:claim.address,name:claim.name,offers:[],hadStake:false,public:false}
            : claim.operation==='publish'
              ? {...current,offers:nextOffers,hadStake:observesStake(current)||nextOffers.some(o=>o.enabled!==false),
                payOffers:claim.payOffers??current.payOffers??[],
                activationFee:claim.activationFee??current.activationFee??false,public:true}
              : {...current,public:false};
          return {shops:[...shops.filter(s=>s.id!==id),record],
            reply:reply({profile:{...publicShop(record,true),public:record.public}})};
        });
      }
      if(action==='access-check'){
        const claim=open('access',input.accessPass,url.origin);
        if(!claim||!merchantId.test(claim.shop)||!walletIdentity(claim.address))return reject('proof',403);
        const {state}=await read();
        const shop=state.shops.find(s=>s.id===claim.shop);
        if(!shop)return reject('not-found',404);
        const result=await position(shop,claim.address);
        if(result.error)return reject(result.error,409);
        const tier=result.state==='eligible'&&tiers.findIndex(t=>t.id===result.tier)>=tiers.findIndex(t=>t.id===claim.tier)?claim.tier:null;
        return reply({state:tier?'eligible':result.state==='pending'?'pending':'inactive',tier});
      }
      if(action==='public-profile'){
        const owner=walletIdentity(input.wallet?.changeAddress);
        if(!owner||input.wallet?.networkId!==0)return reject('wallet-address');
        const {state}=await read();
        const shop=state.shops.find(s=>listed(s)&&s.id===shopId(owner)&&walletIdentity(s.address).stake===owner.stake);
        return reply({profile:shop?{...publicShop(shop),public:true}:null});
      }
      if (action==='pay-portfolio-revoke') return revokePaySession(input,url.origin);
      if(action==='merchant-revenue'){
        // Only aggregate publicly observable Preprod ledger data. Require the
        // exact registered payment + stake pairing. Legacy publicly observable
        // Stake figures can still be requested without a wallet proof.
        const owner=walletIdentity(input.wallet?.changeAddress);
        if(!owner||input.wallet?.networkId!==0)return reject('wallet-address');
        const {state}=await read();
        const shop=state.shops.find(s=>s.id===shopId(owner)&&walletIdentity(s.address).stake===owner.stake);
        if(!shop)return reject('merchant-unregistered',404);
        let payRevenue;
        if (input.accessPass!==undefined) {
          if (!allowsPayPortfolio(input,url.origin,state)) return reject('proof',403);
          const manual=payMerchantRevenue(state,shop.id,clock());
          const recurring=await autopayAccounting.revenue(state,shop.id);
          const active=new Set((state.payments??[]).filter(row=>row.shop===shop.id&&row.expiresAt>clock()).map(row=>row.key));
          for (const payment of recurring.activePayments) active.add(payMembershipKey(mac,shop.id,{payment}));
          payRevenue={payConfirmedTotal:String(BigInt(manual.payConfirmedTotal)+BigInt(recurring.total)),
            payConfirmedCount:manual.payConfirmedCount+recurring.count,payActiveMembers:active.size,
            payRevenueCoverage:manual.payRevenueCoverage==='all-recorded'&&recurring.coverage==='all-recorded'?
              'all-recorded':'retained-plus-new'};
        }
        return reply({revenue:{...await chain.merchantRevenue(owner),...payRevenue}});
      }
      if(action==='positions'){
        const member=walletIdentity(input.wallet?.changeAddress);
        if(!member||input.wallet?.networkId!==0)return reject('wallet-address');
        const {state}=await read();
        const shops=state.shops.filter(shop=>observesStake(shop)&&!isSelf(member,walletIdentity(shop.address)));
        const owners=shops.map(shop=>walletIdentity(shop.address));
        const matches=await chain.observeMany(owners,member);
        const groups=[];
        for(const shop of shops){
          const evidence=matches.get(walletIdentity(shop.address).payment);
          if(!evidence?.positions.length)continue;
          groups.push({shop:shop.id,...await position(shop,input.wallet.changeAddress,evidence)});
        }
        return reply({groups});
      }
      if (action === 'assemble') {
        const prepared = open('transaction',input.ticket,url.origin);
        if (!prepared || (await chain.tip()).slot>=prepared.preview.expiresAtSlot) return reject('preview-expired',409);
        if (prepared.action==='join') {
          const {state} = await read();
          const shop = state.shops.find(s=>s.id===prepared.shop && s.public && stakeOffer(s.offers,prepared.tier));
          if (!shop || !await chain.registered(walletIdentity(shop.address).stake)) return reject('not-listed',409);
          const member=prepared.member,owner=walletIdentity(shop.address);
          if(!member||!hash32.test(prepared.preview.txHash)||isSelf(member,owner))return reject('bad-request');
          const signed=await chain.assemble(prepared.preview,input.witness);
          if(signed.txHash!==prepared.preview.txHash)return reject('witness-mismatch',409);
          const blocked=await reserveJoin(prepared,member,owner);
          if(blocked)return reject(blocked,409);
          return reply(signed);
        }
        return reply(await chain.assemble(prepared.preview,input.witness));
      }
      if(action==='native-stake-quote'){
        if(nativeStakeQuoteAllowed!==true||walletConfig?.mode!=='preview'||walletConfig?.uiEnabled!==true||walletConfig?.writesEnabled!==true||!['register','delegate'].includes(input.creatorAction)||input.wallet?.networkId!==0||!walletIdentity(input.wallet.changeAddress))return reject('wallet-disabled',503);
        return reply(await chain.nativeStake(input.wallet,input.creatorAction));
      }
      if (!['position','quote'].includes(action)) return reject('not-found',404);
      const {wallet} = input;
      if (wallet?.networkId!==0 || !walletIdentity(wallet.changeAddress)) return reject('wallet-address');
      let preview,activationFee=false,requestedStake;
      if (action==='quote' && input.action==='exit') {
        if (!hash32.test(input.txHash??'') || !index(input.outputIndex) || input.outputIndex>65535) return reject('outpoint');
        preview = await chain.exit(wallet,input.txHash,input.outputIndex);
      } else {
        if (!merchantId.test(input.shop)) return reject('bad-request');
        const {state} = await read();
        const shop = state.shops.find(s=>s.id===input.shop);
        if (!shop) return reject('not-found',404);
        if (action==='position') {
          const result = await position(shop,wallet.changeAddress);
          return result.error ? reject(result.error,409) : reply(result);
        }
        const offer=stakeOffer(shop.offers,input.tier);
        if (input.action!=='join' || !shop.public || !offer) return reject('not-listed',409);
        requestedStake=stakeLovelace(offer);
        if ((input.lovelace!==undefined || offer.lovelace!==undefined) && requestedStake!==input.lovelace)
          return reject('price-changed',409);
        const owner = walletIdentity(shop.address);
        if (isSelf(walletIdentity(wallet.changeAddress),owner)) return reject('same-role',409);
        if (!await chain.registered(owner.stake)) return reject('stake-registration',409);
        const member=walletIdentity(wallet.changeAddress);
        const pending=(state.joins??[]).find(row=>row.key===joinKey(shop.id,member));
        if(pending&&pending.until>(await chain.tip()).slot)return reject('join-pending',409);
        if(await chain.hasPosition(owner,member))return reject('already-subscribed',409);
        activationFee=shop.activationFee===true;
        preview = await chain.join(wallet,owner,{...getTier(input.tier),lovelace:requestedStake},activationFee);
      }
      const {previewRecord,...summary} = preview;
      return reply({...summary,ticket:seal('transaction',{origin:url.origin,expires:clock()+120000,action:input.action,
        shop:input.shop,tier:input.tier,activationFee,stakeLovelace:requestedStake,member:input.action==='join'?walletIdentity(wallet.changeAddress):undefined,preview:{network,txHash:summary.txHash,expiresAtSlot:summary.expiresAtSlot,previewRecord}})});
    } catch (e) {
      const safe = new Set(['no-funds','same-role','unverified-wallet','wallet-size','wallet-address','no-stake','exit-output','witness-format','witness-mismatch','witness-incomplete','activation-unavailable','epoch-transition','pay-amount','directory-full']);
      if(e?.code==='directory-unavailable'){
        console.warn('[evergreen] catalog unavailable');
        return reject('directory-unavailable',503);
      }
      if(safe.has(e?.code))return reject(e.code,409);
      console.warn('[evergreen] '+(action==='prove'?'proof':action==='quote'?'quote':action==='positions'?'positions':'request')+': upstream unavailable');
      return reject('preprod-unavailable',503);
    }
  };
}
