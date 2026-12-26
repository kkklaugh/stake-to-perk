import assert from 'node:assert/strict';
import {createHash,createHmac,generateKeyPairSync,randomBytes,sign,verify} from 'node:crypto';
import {createRequire} from 'node:module';
import {mkdtempSync,copyFileSync,symlinkSync,rmSync,mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createEvergreen,emptyEvergreen,checkEvergreenState} from '../core/scripts/evergreen-core.mjs';
import {nativeHandoffMessage,nativeHandoffStartBytes,nativeHandoffRedeemBytes,nativeHandoffParentIssuer,nativeHandoffScope,reviewedNativeHandoffIssuerPins} from '../core/scripts/native-handoff.mjs';
import {nativeTermsStageOrigin as origin,nativeTermsStageProject as project} from '../core/scripts/native-terms-scope.mjs';
const root=resolve(new URL('..',import.meta.url).pathname),require=createRequire(join(root,'google-src/package.json')),cbor=require('cbor'),{blake2b}=require('@noble/hashes/blake2b');
mkdirSync(join(root,'.work'),{recursive:true});const dir=mkdtempSync(join(root,'.work/native-handoff-parent-'));
const rawPublic=k=>k.export({format:'der',type:'spki'}).subarray(-32).toString('hex'),rawSeed=k=>k.export({format:'der',type:'pkcs8'}).subarray(-32).toString('hex'),h=x=>createHash('sha256').update(x).digest('hex');
const parent=generateKeyPairSync('ed25519'),signer=generateKeyPairSync('ed25519');
const pin={parentPublicKey:rawPublic(parent.publicKey),signerPublicKey:rawPublic(signer.publicKey)},env={VERCEL_PROJECT_ID:project,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:origin,DYAD_NATIVE_SAME_TAB_ENABLED:'1',DYAD_NATIVE_READ_HANDOFF_PARENT_SEED:rawSeed(parent.privateKey),DYAD_NATIVE_READ_HANDOFF_SIGNER_PUBLIC_KEY:pin.signerPublicKey};
const scope={walletV3:{mode:'preview',uiEnabled:true,writesEnabled:false,chargesEnabled:false}};
assert.equal(reviewedNativeHandoffIssuerPins,null);assert.equal(nativeHandoffParentIssuer(env),null);const issuer=nativeHandoffParentIssuer(env,pin);assert(issuer);assert.equal(nativeHandoffParentIssuer({...env,DYAD_NATIVE_PROBE_SECRET:env.DYAD_NATIVE_READ_HANDOFF_PARENT_SEED},pin),null);assert.equal(nativeHandoffParentIssuer({...env,DYAD_NATIVE_READ_HANDOFF_SIGNER_PUBLIC_KEY:pin.parentPublicKey},pin),null);
assert(nativeHandoffScope(env,origin,scope));for(const bad of [{...env,VERCEL_ENV:'production'},{...env,VERCEL_GIT_COMMIT_REF:'main'},{...env,DYAD_NATIVE_SAME_TAB_ENABLED:'0'}])assert(!nativeHandoffScope(bad,origin,scope));assert(!nativeHandoffScope(env,origin,{walletV3:{...scope.walletV3,writesEnabled:true}}));assert(!nativeHandoffScope(env,'https://evil.invalid',scope));
try{
 copyFileSync(join(root,'gate/dyad-preprod-gate/api/wallet-proof.mjs'),join(dir,'wallet-proof.mjs'));symlinkSync(join(root,'google-src/node_modules'),join(dir,'node_modules'),'dir');const {verifyWalletProof}=await import(pathToFileURL(join(dir,'wallet-proof.mjs')).href);
 function wallet(){const {privateKey,publicKey}=generateKeyPairSync('ed25519'),pub=publicKey.export({format:'der',type:'spki'}).subarray(-32),address='00'+Buffer.from(blake2b(pub,{dkLen:28})).toString('hex')+randomBytes(28).toString('hex');return {address,proof(message){const header=cbor.encode(new Map([[1,-8],['address',Buffer.from(address,'hex')]]));return {signature:cbor.encode([header,new Map([['hashed',false]]),message,sign(null,cbor.encode(['Signature1',header,Buffer.alloc(0),message]),privateKey)]).toString('hex'),key:cbor.encode(new Map([[1,1],[3,-8],[-1,6],[-2,pub]])).toString('hex')};}};}
 const owner=wallet(),other=wallet();let state=emptyEvergreen(),revision=0,now=1_800_000_000_000,loss=false,down=false,snapshots=0;
 const store={async read(){return {state:structuredClone(state),version:revision};},async write(v,s){if(v!==revision)return false;state=checkEvergreenState(structuredClone(s));revision++;if(loss)throw Error('lost CAS response');return true;}};
 const core={store,secret:randomBytes(32),verifyProof:verifyWalletProof,chain:{observeMany:async()=>new Map()},clock:()=>now};
 const handle=createEvergreen({...core,nativeHandoffConfig:{issuer,snapshot:async address=>{snapshots++;if(down)throw Error('provider');return {network:'preprod',verifiedPreprod:true,address,balanceCbor:'00',utxos:[]};}}});
 async function call(path,body,opts={}){const r=await handle(new Request((opts.urlOrigin??origin)+'/api/v2/evergreen/'+path,{method:body?'POST':'GET',headers:body?{'content-type':'application/json',origin:opts.origin??origin,'sec-fetch-site':opts.site??'same-origin','sec-fetch-mode':'cors'}:{},...(body?{body:JSON.stringify(body)}:{})}));return {...await r.json(),http:r.status};}
 assert.equal((await call('native-handoff-terms')).http,200);
 const verifier=randomBytes(32).toString('hex'),challenge=h(verifier);
 assert.equal((await call('native-handoff-start',{challenge,expectedOwner:null,mode:'connect'},{origin:'https://evil.invalid'})).http,403);
 assert.equal((await call('native-handoff-start',{challenge,expectedOwner:null,mode:'connect'},{site:'cross-site'})).http,403);
 async function start(expectedOwner=null){const x=await call('native-handoff-start',{challenge,expectedOwner,mode:'connect'});assert.equal(x.http,200);assert(verify(null,nativeHandoffStartBytes(x),parent.publicKey,Buffer.from(x.startAuth,'hex')));return x;}
 function packet(x,w=owner,overrides={}){const p={state:x.state,verifier,ticket:x.ticket,code:randomBytes(32).toString('hex'),address:w.address,expiresAt:x.expiresAt,sessionBinding:h('session-'+x.state),credentialBinding:h('credential-'+x.state),attestedAt:now,...overrides};p.proof=w.proof(nativeHandoffMessage({...p,challenge}));p.issuerSignature=sign(null,nativeHandoffRedeemBytes({...p,challenge}),signer.privateKey).toString('hex');return p;}
 const x=await start(owner.address),p=packet(x);assert.equal(revision,0);
 for(const bad of [{...p,verifier:'11'.repeat(32)},{...p,state:'22'.repeat(32)},{...p,code:'33'.repeat(32)},{...p,sessionBinding:'44'.repeat(32)},{...p,credentialBinding:'55'.repeat(32)},{...p,issuerSignature:'66'.repeat(64)},{...p,attestedAt:now-31000},{...p,address:other.address},{...p,ticket:x.ticket.slice(0,-1)+(x.ticket.endsWith('a')?'b':'a')},packet(x,other)])assert.equal((await call('native-handoff-redeem',bad)).http,403);
 const fake=packet(x);fake.issuerSignature=sign(null,nativeHandoffRedeemBytes({...fake,challenge}),parent.privateKey).toString('hex');assert.equal((await call('native-handoff-redeem',fake)).http,403);assert.equal(revision,0);
 const race=await Promise.all([call('native-handoff-redeem',p),call('native-handoff-redeem',p)]);assert.deepEqual(race.map(r=>r.http).sort(),[200,409]);const pass=race.find(r=>r.http===200);assert(pass.readOnly);assert.equal(pass.address,owner.address);assert.equal(revision,1);assert.equal(state.nativeReadSessions.length,1);assert.equal((state.paySessions??[]).length,0);
 const [passBody,passMac]=pass.accessPass.split('.');const legacyMac=createHmac('sha256',core.secret).update('dyad-evergreen-v1:pay-portfolio:').update(passBody).digest('base64url');assert.notEqual(legacyMac,passMac);
 const legacyFactory=process.env.DYAD_LEGACY_EVERGREEN_MODULE?(await import(pathToFileURL(process.env.DYAD_LEGACY_EVERGREEN_MODULE).href)).createEvergreen:createEvergreen;const legacy=legacyFactory(core);const oldRead=await legacy(new Request(origin+'/api/v2/evergreen/pay-positions',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({wallet:{networkId:0,changeAddress:owner.address},accessPass:pass.accessPass})}));assert.equal(oldRead.status,403);
 const read={wallet:{networkId:0,changeAddress:owner.address},accessPass:pass.accessPass};assert.equal((await call('native-handoff-snapshot',read)).http,200);assert.equal(snapshots,1);assert.equal((await call('native-handoff-snapshot',{...read,wallet:{networkId:0,changeAddress:other.address}})).http,403);assert.equal(snapshots,1);
 assert.equal((await call('pay-positions',read)).http,200);assert.equal((await call('pay-quote',read)).code,'native-handoff-read-only');
 down=true;assert.equal((await call('native-handoff-snapshot',read)).http,503);down=false;
 const lost=packet(await start());loss=true;assert.equal((await call('native-handoff-redeem',lost)).http,503);loss=false;assert.equal((await call('native-handoff-redeem',lost)).http,409);
 const stale=packet(await start());now+=600001;assert.equal((await call('native-handoff-redeem',stale)).http,403);
 assert.equal((await call('pay-portfolio-revoke',read)).http,200);assert.equal((await call('native-handoff-snapshot',read)).http,403);
 console.log('PASS native same-tab parent real Ed25519 issuer keys + CIP8 proof, exact stage/owner/PKCE/code/session+credential/attestation/expiry binding, cross-origin and replay/CAS/lost-response denial, read-only portfolio/snapshot/revoke, no payment signing (synthetic catalog/provider).');
}finally{rmSync(dir,{recursive:true,force:true});}
