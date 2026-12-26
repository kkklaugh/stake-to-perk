import {randomBytes} from 'node:crypto';
import {nativePasskeyApi} from './passkey-api.mjs';
import {PASSKEY_ORIGIN,isCredentialId,isSubject} from './passkey-protocol.mjs';
import {nativeJournalTerminal} from './journal-terminal.mjs';
import {reservationMessage} from './reservation-proof.mjs';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {validateSignedJournal} from './journal-guard.mjs';
import {OAuth2Client} from 'google-auth-library';
import {beginGoogle,finishGoogle,sessionCookie,assertSession,createBindingChallenge,bindWallet} from './identity.mjs';
const id=/^[a-zA-Z0-9_-]{20,128}$/;
const hex=/^(?:[a-f0-9]{2})+$/;
const headers={'Cache-Control':'no-store, private','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
const json=(v,status=200,additional={})=>Response.json(v,{status,headers:{...headers,...additional}});
const flowCookie=v=>'__Host-dyad-native-flow='+v+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=300';
const clearCookie=name=>name+'=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0';
function cookie(req,name){
 const matches=(req.headers.get('cookie')??'').split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
 const value=matches.length===1?matches[0].slice(name.length+1):'';
 return id.test(value)?value:null;
}
async function bounded(req,max=200000){
 if(req.headers.get('content-type')!=='application/json')throw Error('invalid-request');
 const reader=req.body?.getReader();if(!reader)throw Error('invalid-request');
 let n=0,parts=[];
 for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>max){await reader.cancel();throw Error('large-request');}parts.push(Buffer.from(value));}
 return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
function only(o,keys){if(!o||typeof o!=='object'||Array.isArray(o)||Object.keys(o).sort().join(',')!==[...keys].sort().join(','))throw Error('invalid-request');}
export function nativeHttp({origin,clientId,clientSecret,store,oauthClient,now=Date.now,proveTerminal=nativeJournalTerminal(),merchantTerms,chainRead,transactionsEnabled=false,signingEnabled=false,passkeysEnabled=false,passkeyStore,managementStore,authorizePasskeyJournal}){
 const prefix='/api/native-wallet/';
 const redirect=origin+prefix+'oauth/callback';
 if(new URL(origin).origin!==origin||!origin.startsWith('https://')||!clientId||!clientSecret||!store)throw Error('native-wallet-unconfigured');
 const passkeys=passkeysEnabled===true?nativePasskeyApi({origin,store:passkeyStore,bindingStore:store,managementStore,now}):null;
 const oauth=oauthClient??new OAuth2Client({clientId,clientSecret,redirectUri:redirect});
 return async req=>{
  const url=new URL(req.url);
  if(url.origin!==origin||!url.pathname.startsWith('/api/native-wallet/'))return json({code:'not-found'},404);
  if(req.method==='POST'&&(req.headers.get('origin')!==origin||req.headers.get('sec-fetch-site')!=='same-origin'))return json({code:'origin'},403);
  try{
   if(url.pathname===prefix+'oauth/start'&&req.method==='POST'){
    only(await bounded(req,100),[]);
    const browser=randomBytes(32).toString('base64url');
    const target=await beginGoogle({oauthClient:oauth,store,origin,clientId,browser,now:now()});
    const u=new URL(target);if(u.origin!=='https://accounts.google.com')throw Error('oauth-endpoint');
    return json({url:target},200,{'Set-Cookie':flowCookie(browser)});
   }
   if(url.pathname===new URL(redirect).pathname&&req.method==='GET'){
    if(url.searchParams.getAll('state').length!==1||url.searchParams.getAll('code').length!==1)throw Error('invalid-callback');
    const browser=cookie(req,'__Host-dyad-native-flow');
    const bearer=await finishGoogle({oauthClient:oauth,store,origin,clientId,browser,state:url.searchParams.get('state'),code:url.searchParams.get('code'),now:now()});
    const old=cookie(req,'__Host-dyad-native');if(old)await store.revokeSession(old,origin);
    const h=new Headers({...headers,Location:origin+'/wallet'});h.append('Set-Cookie',sessionCookie(bearer));h.append('Set-Cookie',clearCookie('__Host-dyad-native-flow'));
    return new Response(null,{status:303,headers:h});
   }
   const bearer=cookie(req,'__Host-dyad-native');
   if(!bearer)return json({code:'unauthenticated'},401);
   const session=await store.getSession(bearer,origin,now());if(!session)return json({code:'unauthenticated'},401,{'Set-Cookie':clearCookie('__Host-dyad-native')});assertSession(session,origin,now());
   if(url.pathname===prefix+'logout'&&req.method==='POST'){only(await bounded(req,100),[]);await store.revokeSession(bearer,origin);return json({ok:true},200,{'Set-Cookie':clearCookie('__Host-dyad-native')});}
   const address=await store.getBinding(session.subject);
   const management=!!passkeys&&!!managementStore&&typeof authorizePasskeyJournal==='function';
   const recovery=management?await managementStore.state(session,now()):null;
   const managedSigning=signingEnabled===true&&(origin!==PASSKEY_ORIGIN&&!passkeys||management&&recovery?.recoveryReady===true&&recovery?.passkeySessionVerified===true);
   const authorize=(data)=>management?(c)=>authorizePasskeyJournal(c,session,address,now(),data.credentialId,data.verificationVersion):undefined;
   const journalFields=management?['credentialId','verificationVersion']:[];
   const assertTicket=data=>{if(management&&(!isCredentialId(data.credentialId)||!isSubject(data.verificationVersion)||data.credentialId!==recovery.passkeyVerifiedCredentialId||data.verificationVersion!==recovery.passkeyVerificationVersion))throw Error('stale-passkey-authorization');};
   if(url.pathname===prefix+'session'&&req.method==='GET')return json({subject:session.subject,sessionId:session.sessionId,bound:!!address,address,signingEnabled:managedSigning,transactionsEnabled:managedSigning&&transactionsEnabled===true,passkeysEnabled:passkeys!==null,passkeyRecoveryManagementEnabled:management,passkeyRecoveryReady:recovery?.recoveryReady===true,passkeySessionVerified:recovery?.passkeySessionVerified===true,passkeyVerifiedCredentialId:recovery?.passkeyVerifiedCredentialId??null,passkeyVerificationVersion:recovery?.passkeyVerificationVersion??null});
   if(url.pathname===prefix+'stp-terms'&&req.method==='GET'){
    if(!managedSigning||!address||typeof merchantTerms!=='function')return json({code:'native-terms-unavailable'},503);
    return json(await merchantTerms());
   }
   if(url.pathname===prefix+'passkeys'&&req.method==='GET')return json(passkeys?await passkeys(session,'list'):{enabled:false,credentials:[]});
   if(req.method!=='POST')return json({code:'method'},405);
   if(url.pathname.startsWith(prefix+'passkeys/')){if(!passkeys)return json({code:'native-passkeys-paused'},503);const action=url.pathname.slice((prefix+'passkeys/').length);const value=await passkeys(session,action,await bounded(req,48000));return action==='revoke/prove'&&value.revoked===true?json(value,200,{'Set-Cookie':clearCookie('__Host-dyad-native')}):json(value);}
   if(url.pathname===prefix+'chain-read'){
    if(origin!==PASSKEY_ORIGIN||!management||!managedSigning||!address||typeof chainRead!=='function')return json({code:'native-chain-read-paused'},503);
    const input=await bounded(req,16384);only(input,['path','body','address','credentialId','verificationVersion']);assertTicket(input);
    if(input.address!==address)throw Error('wrong-wallet');
    const rows=await chainRead({path:input.path,body:input.body,address});
    // No response after session logout/revocation, address or proof change,
    // or verification expiry during the network read.
    const fresh=await store.getSession(bearer,origin,now());assertSession(fresh,origin,now());
    if(fresh.subject!==session.subject||fresh.sessionId!==session.sessionId||await store.getBinding(fresh.subject)!==address)throw Error('stale-chain-read');
    const state=await managementStore.state(fresh,now());
    if(!state.recoveryReady||!state.passkeySessionVerified||state.passkeyVerifiedCredentialId!==input.credentialId||state.passkeyVerificationVersion!==input.verificationVersion)throw Error('stale-chain-read');
    return json(rows);
   }
   const data=await bounded(req);
   if(url.pathname===prefix+'binding/challenge'){if(passkeys&&!address)return json({code:'passkey-enrollment-required'},503);only(data,['address']);return json(await createBindingChallenge({store,session,origin,address:data.address,now:now()}));}
   if(url.pathname===prefix+'binding/verify'){if(passkeys&&!address)return json({code:'passkey-enrollment-required'},503);only(data,['address','nonce','proof']);return json(await bindWallet({store,session,origin,...data,now:now()}));}
   if(!address)return json({code:'binding-required'},409);
   if(url.pathname===prefix+'journal/read'){only(data,['address']);if(data.address!==address)throw Error('wrong-wallet');const pending=await store.journalRead(session.subject,address);if(pending){const terminal=await proveTerminal(pending);if(terminal&&await store.journalTerminal(session.subject,address,pending.hash,terminal))return json({pending:null,terminal});}return json({pending:pending?{address:pending.address,hash:pending.hash,attempted:pending.attempted}:null});}
   if(url.pathname===prefix+'journal/reserve'){
    if(!managedSigning||origin===PASSKEY_ORIGIN&&transactionsEnabled!==true)return json({code:'native-signing-paused'},503);
    only(data,['address','hash','unsigned','witness','kind','action','proof',...journalFields]);assertTicket(data);
    if(data.address!==address||!/^[a-f0-9]{64}$/.test(data.hash)||typeof data.unsigned!=='string'||data.unsigned.length>90000||!hex.test(data.unsigned)||typeof data.witness!=='string'||data.witness.length>10000||!hex.test(data.witness)||!validateSignedJournal(data)||!verifyWalletProof(data.proof,address,Buffer.from(reservationMessage({origin,sessionId:session.sessionId,address,hash:data.hash,kind:data.kind,action:data.action,credentialId:data.credentialId,verificationVersion:data.verificationVersion}))))throw Error('invalid-journal');
    return json({ok:await store.journalReserve(session.subject,data,authorize(data))});
   }
   if(url.pathname===prefix+'journal/attempt'){if(!managedSigning||origin===PASSKEY_ORIGIN&&transactionsEnabled!==true)return json({code:'native-signing-paused'},503);only(data,['address','hash',...journalFields]);assertTicket(data);if(address!==data.address||!/^[a-f0-9]{64}$/.test(data.hash))throw Error('wrong-wallet');return json({ok:await store.journalMark(session.subject,address,data.hash,authorize(data))});}
   return json({code:'not-found'},404);
  }catch{return json({code:'native-wallet-denied'},403);}
 };
}
