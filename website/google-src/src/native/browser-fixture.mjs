// LOCAL synthetic integration only; never deployed or used with real Google.
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {verifyWalletProof} from '../wallet-proof.mjs';
import {randomBytes} from 'node:crypto';
const subject='synthetic-subject-0000000000002',sessionId='synthetic-session-0000000000002', challenges=new Map();
let bound=null;
const origin='http://127.0.0.1:18736';
const assets={'/wallet':['wallet.html','text/html'],'/wallet.css':['wallet.css','text/css'],'/wallet.mjs':['wallet.mjs','text/javascript']};
createServer(async(req,res)=>{
 const url=new URL(req.url,origin);
 if(assets[url.pathname]){const [file,type]=assets[url.pathname];res.writeHead(200,{'content-type':type,'cache-control':'no-store'});return res.end(readFileSync('native-public/'+file));}
 const json=(x,s=200)=>{res.writeHead(s,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(x));};
 const parts=[];for await(const b of req)parts.push(b);let d={};try{d=JSON.parse(Buffer.concat(parts).toString()||'{}');}catch{return json({},400);}
 if(url.pathname.endsWith('/session'))return json({subject,sessionId,bound:!!bound,address:bound});
 if(url.pathname.endsWith('/binding/challenge')){
 if(!/^00[0-9a-f]{112}$/.test(d.address)||bound&&d.address!==bound)return json({},403);
 const nonce=randomBytes(32).toString('base64url'),payload=Buffer.from(JSON.stringify(['Dyad native wallet binding v1',origin,subject,sessionId,d.address,nonce]));
 challenges.set(nonce,{address:d.address,payload});return json({nonce,payload:payload.toString('hex')});
 }
 if(url.pathname.endsWith('/binding/verify')){
 const c=challenges.get(d.nonce);challenges.delete(d.nonce);
 if(!c||c.address!==d.address||!verifyWalletProof(d.proof,d.address,c.payload)||bound&&bound!==d.address)return json({},403);
 bound=d.address;return json({address:bound});
 }
 return json({},404);
}).listen(18736,'127.0.0.1',()=>console.log('Synthetic native UI fixture ready'));
