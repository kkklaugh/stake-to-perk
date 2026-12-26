// Dormant server flow. No route is exposed by this module. A durable CAS adapter
// MUST implement one-time consume, unique account binding, and revocation.
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {verifyWalletProof} from '../wallet-proof.mjs';
const random=()=>randomBytes(32).toString('base64url');
const id=/^[a-zA-Z0-9_-]{20,128}$/;
const addr=/^00[0-9a-f]{112}$/;
const same=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const subject=claims=>createHash('sha256').update('https://accounts.google.com\0'+claims.sub).digest('base64url');
export function validatedGoogleClaims(claims,{clientId,nonce,now=Date.now()}){
 if(!claims||!['https://accounts.google.com','accounts.google.com'].includes(claims.iss)||claims.aud!==clientId||
 (claims.azp!==undefined&&claims.azp!==clientId)||typeof claims.sub!=='string'||!/^[A-Za-z0-9._-]{1,255}$/.test(claims.sub)||
 !Number.isSafeInteger(claims.iat)||!Number.isSafeInteger(claims.exp)||claims.iat*1000>now+60000||claims.exp*1000<=now||
 now-claims.iat*1000>10*60*1000||!same(claims.nonce,nonce))throw Error('invalid-google-identity');
 return subject(claims);
}
// oauthClient is an injected official google-auth-library OAuth2Client configured
// with exact client ID/secret and redirect URI. State+nonce+PKCE records expire
// and are atomically consumed; browser-bound random flow cookie must match.
export async function beginGoogle({oauthClient,store,origin,clientId,browser,now=Date.now()}){
 if(!id.test(browser))throw Error('invalid-browser');
 const state=random(),nonce=random(),verifier=random();
 await store.createFlow({state,nonce,verifier,browser,origin,expires:now+300000});
 return oauthClient.generateAuthUrl({scope:['openid'],response_type:'code',access_type:'online',prompt:'select_account',state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',redirect_uri:origin+'/api/native-wallet/oauth/callback',client_id:clientId});
}
export async function finishGoogle({oauthClient,store,origin,clientId,browser,state,code,now=Date.now()}){
 if(!id.test(browser)||!id.test(state)||typeof code!=='string'||code.length>2048)throw Error('invalid-callback');
 const flow=await store.consumeFlow({state,browser,origin,now});
 if(!flow||flow.expires<=now||!same(flow.state,state)||!same(flow.browser,browser)||flow.origin!==origin)throw Error('invalid-flow');
 const {tokens}=await oauthClient.getToken({code,codeVerifier:flow.verifier,redirect_uri:origin+'/api/native-wallet/oauth/callback'});
 const ticket=await oauthClient.verifyIdToken({idToken:tokens.id_token,audience:clientId});
 const sub=validatedGoogleClaims(ticket.getPayload(),{clientId,nonce:flow.nonce,now});
 const bearer=random(),sessionId=random();
 await store.createSession({bearer,sessionId,subject:sub,origin,expires:now+900000});
 return bearer;
}
export const sessionCookie=session=>'__Host-dyad-native='+session+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=900';
export function assertSession(session,origin,now=Date.now()){
 if(!session||!id.test(session.sessionId)||!id.test(session.subject)||session.origin!==origin||session.expires<=now)throw Error('session-expired');
 return session;
}
export async function createBindingChallenge({store,session,origin,address,now=Date.now()}){
 assertSession(session,origin,now);
 if(!addr.test(address))throw Error('invalid-address');
 const existing=await store.getBinding(session.subject);
 if(existing&&existing!==address)throw Error('restore-existing-wallet');
 const nonce=random(),message=Buffer.from(JSON.stringify(['Dyad native wallet binding v1',origin,session.subject,session.sessionId,address,nonce]));
 await store.createChallenge({nonce,subject:session.subject,session:session.sessionId,origin,address,expires:now+120000});
 return {nonce,payload:message.toString('hex')};
}
export async function bindWallet({store,session,origin,address,nonce,proof,now=Date.now()}){
 assertSession(session,origin,now);
 if(!addr.test(address)||!id.test(nonce))throw Error('invalid-binding');
 const challenge=await store.consumeChallenge({nonce,subject:session.subject,session:session.sessionId,origin,address,now});
 if(!challenge||challenge.expires<=now||challenge.nonce!==nonce||challenge.subject!==session.subject||challenge.session!==session.sessionId||challenge.origin!==origin||challenge.address!==address)throw Error('invalid-challenge');
 const message=Buffer.from(JSON.stringify(['Dyad native wallet binding v1',origin,session.subject,session.sessionId,address,nonce]));
 if(!verifyWalletProof(proof,address,message))throw Error('invalid-wallet-proof');
 // Atomic create-if-absent or same address, NEVER replace existing address.
 if(!await store.bindOnce(session.subject,address,session.sessionId,origin,now))throw Error('restore-existing-wallet');
 return {address};
}
