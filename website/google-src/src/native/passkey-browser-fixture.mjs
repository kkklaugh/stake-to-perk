// Local TLS + synthetic Google identity, actual server WebAuthn verifier and
// actual signer UI. Fixture-only localhost pins. Never deploy this file.
import {createServer} from 'node:https';
import {readFileSync,mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
import {randomBytes,createHash} from 'node:crypto';
const signer='https://localhost:18740',parent='http://127.0.0.1:18741';
const random=()=>randomBytes(32).toString('base64url'),subject=random(),bindings=new Map(),flows=new Map(),credentials=new Map(),sessions=new Map(),revoked=new Set(),recovered=new Set(),verified=new Map();
const managed=process.env.DYAD_FIXTURE_MANAGEMENT==='1';
const fixturePin='export const nativePin=Object.freeze('+JSON.stringify({signer,parent,enabled:true,project:'synthetic',dbHost:null,dbPort:6543,dbCaSha256:null})+');';
const plugins=[{name:'local-only-fixture-pins',setup(b){
 b.onResolve({filter:/^\.\/pins\.mjs$/},()=>({path:'fixture-pin',namespace:'fixture'}));
 b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixturePin,loader:'js'}));
 b.onLoad({filter:/passkey-protocol\.mjs$/},args=>({contents:readFileSync(args.path,'utf8').replace("export const PASSKEY_RP_ID='dyad-native-wallet-preprod.vercel.app';","export const PASSKEY_RP_ID='localhost';").replace("export const PASSKEY_ORIGIN='https://'+PASSKEY_RP_ID;","export const PASSKEY_ORIGIN='https://localhost:18740';"),loader:'js',resolveDir:resolve('src/native')}));
}}];
const browser=await build({entryPoints:['src/native/wallet-ui.mjs'],bundle:true,nodePaths:[resolve('node_modules')],external:['/pay-wallet-v3-guard.mjs'],platform:'browser',format:'esm',minify:true,write:false,plugins,inject:['src/buffer-shim.mjs'],define:{global:'globalThis'},alias:{stream:'stream-browserify',crypto:'crypto-browserify','libsodium-wrappers-sumo':'./node_modules/libsodium-wrappers-sumo/dist/modules-sumo/libsodium-wrappers.js'}});
mkdirSync('.native-test',{recursive:true});const serverBundle=resolve('.native-test/passkey-browser-api-fixture.mjs');
await build({entryPoints:['src/native/passkey-api.mjs'],bundle:true,platform:'node',format:'esm',packages:'external',target:'node24',plugins,outfile:serverBundle});
const {nativePasskeyApi}=await import(pathToFileURL(serverBundle).href);
const live=s=>[...sessions.values()].some(x=>x.sessionId===s.sessionId&&x.subject===s.subject&&x.expires>Date.now());
const store={
 list:async sub=>[...credentials.values()].filter(x=>x.subject===sub&&!revoked.has(x.id)).map(({id,prfSalt,address})=>({id,prfSalt,address,...(managed?{recoveryVerified:recovered.has(id)}:{})})),
 createFlow:async f=>{if(!live(f)||flows.has(f.id))return false;flows.set(f.id,structuredClone(f));return true;},
 consumeFlow:async(s,id,phase)=>{const f=flows.get(id);if(!live(s)||!f||f.subject!==s.subject||f.sessionId!==s.sessionId||f.origin!==s.origin||f.phase!==phase||f.expires<=Date.now())return null;flows.delete(id);return f;},
 getCredential:async(s,id)=>{const x=credentials.get(id);return x?.subject===s&&!revoked.has(id)?structuredClone(x):null;},
 enroll:async(s,r)=>{if(!live(s)||credentials.has(r.id)||bindings.has(s.subject)&&bindings.get(s.subject)!==r.address||[...bindings].some(([sub,a])=>sub!==s.subject&&a===r.address))return false;bindings.set(s.subject,r.address);credentials.set(r.id,{...structuredClone(r),subject:s.subject});return true;},
 advanceCounter:async(s,c,a)=>{const x=credentials.get(c.id);if(!live(s)||x?.subject!==s.subject||revoked.has(c.id)||x.counter!==c.counter)return false;x.counter=a.counter;x.backupState=a.backupState;return true;}
};
const stateVersion=records=>createHash('sha256').update(JSON.stringify(records.map(r=>[r.id,r.recoveryVerified===true]).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0))).digest('hex');
const managementStore={
 async state(s,now){const rows=await store.list(s.subject),v=verified.get(s.sessionId),isVerified=!!v&&live(s)&&v.expires>now&&rows.some(x=>x.id===v.id&&x.recoveryVerified);
  return {recoveryReady:rows.filter(x=>x.recoveryVerified).length>=2,stateVersion:stateVersion(rows),passkeySessionVerified:isVerified,passkeyVerifiedCredentialId:isVerified?v.id:null,passkeyVerificationVersion:isVerified?v.version:null};},
 async recordRecovery(s,f,now){if(!live(s)||revoked.has(f.credentialId)||credentials.get(f.credentialId)?.subject!==s.subject)return false;recovered.add(f.credentialId);verified.set(s.sessionId,{id:f.credentialId,version:f.id,expires:Math.min(now+120000,s.expires)});return true;},
 async createRevokeFlow(f,now){const rows=await store.list(f.subject);if(stateVersion(rows)!==f.stateVersion||f.credentialId===f.targetId||!rows.some(x=>x.id===f.targetId)||!rows.some(x=>x.id===f.credentialId&&x.recoveryVerified))return false;return store.createFlow(f,now);},
 consumeRevokeFlow:(s,id,phase,now)=>store.consumeFlow(s,id,phase,now),
 async revoke(s,f,now){const rows=await store.list(s.subject);if(!live(s)||stateVersion(rows)!==f.stateVersion||f.credentialId===f.targetId||!rows.some(x=>x.id===f.targetId)||!rows.some(x=>x.id===f.credentialId&&x.recoveryVerified))return false;
  revoked.add(f.targetId);for(const [cookie,item] of sessions)if(item.subject===s.subject){sessions.delete(cookie);verified.delete(item.sessionId);}
  for(const [id,item] of flows)if(item.subject===s.subject)flows.delete(id);return true;}
};
const api=nativePasskeyApi({origin:signer,store,bindingStore:{getBinding:async s=>bindings.get(s)??null},...(managed?{managementStore}:{})});
const signerHeaders=JSON.parse(readFileSync('vercel.json')).routes[0].headers;
const text=(res,status,type,body,headers={})=>{res.writeHead(status,{'content-type':type,'cache-control':'no-store',...headers});res.end(body);};
const json=(res,x,s=200)=>text(res,s,'application/json',JSON.stringify(x));
if(!process.env.DYAD_FIXTURE_TLS_KEY||!process.env.DYAD_FIXTURE_TLS_CERT)throw Error('fixture TLS files required');
createServer({key:readFileSync(process.env.DYAD_FIXTURE_TLS_KEY),cert:readFileSync(process.env.DYAD_FIXTURE_TLS_CERT)},async(req,res)=>{
 const url=new URL(req.url,signer);
 if(url.pathname==='/wallet')return text(res,200,'text/html',readFileSync('src/native/wallet.html'),signerHeaders);
 if(url.pathname==='/wallet.css')return text(res,200,'text/css',readFileSync('src/native/wallet.css'));
 if(url.pathname==='/wallet.mjs')return text(res,200,'text/javascript',browser.outputFiles[0].contents);
 if(url.pathname==='/fake-session'){const cookie=random(),old=req.headers.cookie?.match(/(?:^|; )fixture_session=([^;]+)/)?.[1];if(old)sessions.delete(old);
  sessions.set(cookie,{subject,sessionId:random(),origin:signer,expires:Date.now()+900000});
  res.writeHead(303,{location:'/wallet','set-cookie':'fixture_session='+cookie+'; Secure; HttpOnly; SameSite=Lax; Path=/'});return res.end();}
 const cookie=req.headers.cookie?.match(/(?:^|; )fixture_session=([^;]+)/)?.[1],session=sessions.get(cookie);
 if(!session)return json(res,{},401);
 try{
  if(req.method==='POST'&&req.headers.origin!==signer){console.log('Synthetic wrong Origin header',req.headers.origin??'missing');return json(res,{},403);}
  if(url.pathname==='/api/native-wallet/session'){const m=managed?await managementStore.state(session,Date.now()):{};return json(res,{subject,sessionId:session.sessionId,bound:bindings.has(subject),address:bindings.get(subject)??null,passkeysEnabled:true,signingEnabled:false,...(managed?{passkeyRecoveryManagementEnabled:true,passkeyRecoveryReady:m.recoveryReady,passkeySessionVerified:m.passkeySessionVerified,passkeyVerifiedCredentialId:m.passkeyVerifiedCredentialId,passkeyVerificationVersion:m.passkeyVerificationVersion}:{})});}
  if(url.pathname==='/api/native-wallet/passkeys'&&req.method==='GET')return json(res,await api(session,'list'));
  const p='/api/native-wallet/passkeys/';
  if(url.pathname.startsWith(p)&&req.method==='POST'){
   const parts=[];let n=0;for await(const b of req){n+=b.length;if(n>200000)return json(res,{},400);parts.push(b);}
   const data=JSON.parse(Buffer.concat(parts).toString('utf8'));
   return json(res,await api(session,url.pathname.slice(p.length),data));
  }
  if(url.pathname==='/api/native-wallet/logout'&&req.method==='POST'){sessions.delete(cookie);return json(res,{ok:true});}
  return json(res,{},404);
 }catch(e){const code=/^[a-z][a-z-]{1,60}$/.test(e?.message??'')?e.message:e?.name??'verification-error';console.log('Synthetic route denied',url.pathname,code);return json(res,{code:'fixture-denied'},403);}
}).listen(18740,'127.0.0.1',()=>console.log('Local synthetic passkey UI/API TLS fixture ready'));
