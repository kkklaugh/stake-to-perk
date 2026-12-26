import assert from 'node:assert/strict';
import {nativeHttp} from './http.mjs';
import {reservationMessage,messageHex} from './reservation-proof.mjs';
import {Serialization} from '@cardano-sdk/core';
import cbor from 'cbor';
import {generateRecovery,recoveryAddress,sealRecovery,unlockRecovery,signProof,signWitness} from './vault.mjs';
const origin='https://native-wallet.example.test',clientId='synthetic-client',now=Date.now(),flows=new Map(),sessions=new Map(),bindings=new Map(),challenges=new Map();let claims;
let journal=null;
const store={journalReserve:async(sub,r)=>{journal={...r,attempted:false};return true;},journalRead:async()=>journal,createFlow:async r=>flows.set(r.state,r),consumeFlow:async r=>{const x=flows.get(r.state);if(x&&x.origin===r.origin&&x.browser===r.browser){flows.delete(r.state);return x;}},
 createSession:async r=>sessions.set(r.bearer,r),getSession:async bearer=>sessions.get(bearer),revokeSession:async bearer=>sessions.delete(bearer),
 getBinding:async sub=>bindings.get(sub),createChallenge:async r=>challenges.set(r.nonce,r),consumeChallenge:async r=>{const x=challenges.get(r.nonce);if(x?.session===r.session&&x.subject===r.subject&&x.address===r.address){challenges.delete(r.nonce);return x;}},
 bindOnce:async(s,a)=>{if(bindings.has(s)&&bindings.get(s)!==a)return false;bindings.set(s,a);return true;}};
const oauthClient={generateAuthUrl:p=>{claims={iss:'https://accounts.google.com',sub:'123456789012345678901',aud:clientId,nonce:p.nonce,iat:Math.floor(now/1000),exp:Math.floor(now/1000)+300};assert.equal(p.code_challenge_method,'S256');return 'https://accounts.google.com/o/oauth2/auth?state='+p.state;},
 getToken:async({code,codeVerifier})=>{assert.equal(code,'mock-code');assert(codeVerifier.length>=43);return {tokens:{id_token:'mock-verified-only'}};},verifyIdToken:async({audience})=>{assert.equal(audience,clientId);return {getPayload:()=>claims};}};
const handler=nativeHttp({origin,clientId,clientSecret:'synthetic',store,oauthClient,now:()=>now,proveTerminal:async()=>null,signingEnabled:true});
function req(path,{body,cookie,site='same-origin',source=origin}={}){return new Request(origin+'/api/native-wallet/'+path,{method:body===undefined?'GET':'POST',headers:{...(body===undefined?{}:{'content-type':'application/json',origin:source,'sec-fetch-site':site}),...(cookie?{cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});}
assert.equal((await handler(req('oauth/start',{body:{},source:'https://evil.test'}))).status,403);
const first=await handler(req('oauth/start',{body:{}})),flow=first.headers.get('set-cookie').split(';')[0],state=new URL((await first.json()).url).searchParams.get('state');
assert.match(first.headers.get('set-cookie'),/HttpOnly; SameSite=Lax/);
const path='oauth/callback?state='+state+'&code=mock-code';
assert.equal((await handler(req(path))).status,403);
const response=await handler(req(path,{cookie:flow}));assert.equal(response.status,303);
const cookie=response.headers.getSetCookie()[0].split(';')[0],bearer=cookie.split('=')[1];
assert.equal((await handler(req(path,{cookie:flow}))).status,403);
const current=await (await handler(req('session',{cookie}))).json();assert.equal(current.bound,false);assert(!JSON.stringify(current).includes(bearer));
const phrase=generateRecovery(),address=await recoveryAddress(phrase),password='synthetic test password only longer';
const vault=await sealRecovery({subject:current.subject,phrase,confirmedPhrase:phrase,password,expectedAddress:null}),wallet=await unlockRecovery({envelope:vault,subject:current.subject,password,expectedAddress:address});
const challenge=await (await handler(req('binding/challenge',{cookie,body:{address}}))).json();
assert(!Buffer.from(challenge.payload,'hex').toString().includes(bearer));
const proof=signProof(wallet,address,challenge.payload);
assert.equal((await handler(req('binding/verify',{cookie,body:{address,nonce:challenge.nonce,proof}}))).status,200);
assert.equal((await handler(req('binding/verify',{cookie,body:{address,nonce:challenge.nonce,proof}}))).status,403);
assert.equal((await (await handler(req('session',{cookie}))).json()).address,address);
const unsigned=cbor.encode([new Map([[0,[[Buffer.alloc(32,1),0]]],[1,[[Buffer.from(address,'hex'),5000000]]],[2,170000],[3,1000]]),new Map(),true,null]).toString('hex');
const txHash=Serialization.Transaction.fromCbor(unsigned).getId(),witness=signWitness(wallet,unsigned,txHash);
const fields={origin,sessionId:current.sessionId,address,hash:txHash,kind:'wallet-preparation',action:'prepare'};
const validProof=signProof(wallet,address,messageHex(reservationMessage(fields)));
const wrongProof=signProof(wallet,address,messageHex(reservationMessage({...fields,sessionId:'x'.repeat(43)})));
const reservation={address,hash:txHash,unsigned,witness,kind:'wallet-preparation',action:'prepare'};
assert.equal((await handler(req('journal/reserve',{cookie,body:{...reservation,proof:wrongProof}}))).status,403);
assert.equal((await handler(req('journal/reserve',{cookie,body:{...reservation,proof:validProof}}))).status,200);
const pending=(await (await handler(req('journal/read',{cookie,body:{address}}))).json()).pending;
assert.deepEqual(Object.keys(pending).sort(),['address','attempted','hash']);
assert(!JSON.stringify(pending).includes(witness));assert(!JSON.stringify(pending).includes(unsigned));

const standalone=nativeHttp({origin,clientId,clientSecret:'synthetic',store,oauthClient,now:()=>now,proveTerminal:async()=>null});
assert.equal((await (await standalone(req('session',{cookie}))).json()).signingEnabled,false);
assert.equal((await standalone(req('journal/reserve',{cookie,body:{...reservation,proof:validProof}}))).status,503);
assert.equal((await standalone(req('journal/attempt',{cookie,body:{address,hash:txHash}}))).status,503);
assert.equal((await standalone(req('journal/read',{cookie,body:{address}}))).status,200);
assert.equal((await standalone(req('stp-terms',{cookie}))).status,503);
console.log('Standalone identity server denies new reservation/attempt/terms, preserves pending recovery read PASS');
assert.equal((await handler(req('logout',{cookie,body:{}}))).status,200);
assert.equal((await handler(req('session',{cookie}))).status,403);
wallet.close();console.log('native OAuth route fixture: secure cookies, state/PKCE replay, CSRF, non-bearer challenge, actual proof, logout PASS');
