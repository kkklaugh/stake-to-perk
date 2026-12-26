// Deterministic synthetic parent bridge fixture. No browser or network access.
// Uses exact production module source with fixture-only origins and fake time.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const signer='https://signer.fixture.invalid',parent='https://parent.fixture.invalid';
const source=readFileSync(new URL('../../../extras/native-wallet-bridge.mjs',import.meta.url),'utf8').replace("import {nativePin as NATIVE_PIN} from './native-wallet-pins.mjs';",`const NATIVE_PIN={signer:'${signer}',parent:'${parent}',enabled:true};`);
const real={window:globalThis.window,location:globalThis.location,setTimeout:globalThis.setTimeout,clearTimeout:globalThis.clearTimeout,setInterval:globalThis.setInterval,clearInterval:globalThis.clearInterval,now:Date.now};
let now=100,start=0;const timers=new Map(),listeners=new Map(),popups=[];
function timer(fn,ms,repeat){const key=++start;timers.set(key,{fn,ms,repeat,due:now+ms});return key;}
function advance(ms){
 const end=now+ms;
 for(;;){
  const next=[...timers].filter(([,x])=>x.due<=end).sort((a,b)=>a[1].due-b[1].due||a[0]-b[0])[0];if(!next)break;
  const [key,t]=next;now=t.due;if(t.repeat)t.due+=t.ms;else timers.delete(key);t.fn();
 }now=end;
}
function emit(type,event){for(const listener of [...listeners.get(type)??[]])listener(event);}
function fakePopup(){
 const p={closed:false,sent:[],focused:0,postMessage(data,origin){assert.equal(origin,signer);this.sent.push(structuredClone(data));},focus(){this.focused++;},close(){this.closed=true;}};
 popups.push(p);return p;
}
globalThis.location={origin:parent};
globalThis.window={open:url=>{assert.equal(url,signer+'/wallet');return fakePopup();},addEventListener(type,fn){if(!listeners.has(type))listeners.set(type,new Set());listeners.get(type).add(fn);},removeEventListener(type,fn){listeners.get(type)?.delete(fn);}};
globalThis.setTimeout=(fn,ms)=>timer(fn,ms,false);globalThis.clearTimeout=k=>timers.delete(k);
globalThis.setInterval=(fn,ms)=>timer(fn,ms,true);globalThis.clearInterval=k=>timers.delete(k);Date.now=()=>now;
try{
 const {nativeWalletAvailable,getNativeWalletProvider,clearNativeConnection,focusNativeConnection}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
 assert(nativeWalletAvailable());assert.equal(focusNativeConnection(),false);globalThis.location={origin:'https://public.fixture.invalid'};assert(!nativeWalletAvailable());assert.equal(getNativeWalletProvider(),null);globalThis.location={origin:parent};
 const requests=p=>p.sent.filter(x=>x.type==='dyad-native-request');
 function response(p,data,origin=signer,source=p){emit('message',{source,origin,data:{channel:p.sent[0].channel,...data}});}
 async function connect(){
  const pending=getNativeWalletProvider().enable(),p=popups.at(-1);assert.equal(p.sent[0].type,'dyad-native-hello');
  response(p,{type:'dyad-native-ready'},'https://wrong.invalid');
  response(p,{type:'dyad-native-ready'},signer,{});
  response(p,{type:'dyad-native-ready',channel:'wrong'});
  assert.equal(requests(p).length,0);response(p,{type:'dyad-native-ready'});
  return {p,api:await pending};
 }
 function finish(p,ok,value){
  const x=requests(p).at(-1);response(p,{type:'dyad-native-result',id:x.id,ok,value});return x;
 }
 let {p,api}=await connect();
 assert.equal(focusNativeConnection(),true);assert.equal(p.focused,1);assert.equal(requests(p).length,0);p.focused=0;
 const mutable={kind:'wallet-preparation',quote:{amount:'5'}};
 const calls=[api.getNetworkId(),api.getChangeAddress(),api.getUsedAddresses(),api.signTx('00',true,{intentEnvelope:mutable}),api.submitTx('01')];
 mutable.quote.amount='999';
 const all=Promise.all(calls);
 assert.deepEqual(requests(p).map(x=>x.method),['getNetworkId']);
 // Wrong source/origin/channel/ID does not resolve active or advance FIFO.
 const first=requests(p)[0];
 response(p,{type:'dyad-native-result',id:first.id,ok:true,value:999},'https://wrong.invalid');
 response(p,{type:'dyad-native-result',id:first.id,ok:true,value:999},signer,{});
 response(p,{type:'dyad-native-result',id:'wrong',ok:true,value:999});
 response(p,{type:'dyad-native-result',channel:'wrong',id:first.id,ok:true,value:999});
 assert.equal(requests(p).length,1);
 finish(p,true,0);assert.deepEqual(requests(p).map(x=>x.method),['getNetworkId','getChangeAddress']);
 response(p,{type:'dyad-native-result',id:first.id,ok:true,value:0});assert.equal(requests(p).length,2);
 finish(p,true,'address');finish(p,true,['address']);assert.equal(p.focused,1);
 assert.equal(requests(p).at(-1).args[2].quote.amount,'5');
 finish(p,true,'witness');finish(p,true,'txhash');
 assert.deepEqual(await all,[0,'address',['address'],'witness','txhash']);
 assert.deepEqual(requests(p).map(x=>x.method),['getNetworkId','getChangeAddress','getUsedAddresses','signTx','submitTx']);
 // Timeout fence: no queued request is dispatched after uncertain active.
 const fail=Promise.allSettled([api.submitTx('02'),api.signTx('03',true,{intentEnvelope:{kind:'test'}})]);
 const before=requests(p).length;advance(120000);
 assert((await fail).every(x=>x.status==='rejected'));assert(p.closed);assert.equal(requests(p).length,before);
 // New channel unaffected by stale popup results; cancellation drains all.
 const stale=p;({p,api}=await connect());
 const canceled=Promise.allSettled([api.getBalance(),api.getNetworkId(),api.submitTx('04')]);
 assert.equal(requests(p).length,1);clearNativeConnection();assert(p.closed);assert.equal(focusNativeConnection(),false);
 assert((await canceled).every(x=>x.status==='rejected'));assert.equal(requests(p).length,1);
 response(stale,{type:'dyad-native-result',id:requests(stale).at(-1).id,ok:true,value:'late'});
 ({p,api}=await connect());
 const deny=Promise.allSettled([api.signData('address','00'),api.submitTx('05')]);finish(p,false,null);
 assert((await deny).every(x=>x.status==='rejected'));assert(p.closed);assert.equal(requests(p).length,1);
 ({p,api}=await connect());
 const closed=Promise.allSettled([api.getNetworkId(),api.getBalance()]);p.closed=true;advance(1000);
 assert((await closed).every(x=>x.status==='rejected'));assert.equal(requests(p).length,1);
 ({p,api}=await connect());
 const over=Promise.allSettled(Array.from({length:33},()=>api.getNetworkId()));
 assert((await over).every(x=>x.status==='rejected'));assert(p.closed);assert.equal(requests(p).length,1);
 ({p,api}=await connect());
 const hidden=Promise.allSettled([api.getNetworkId(),api.getBalance()]);emit('pagehide',{});
 assert((await hidden).every(x=>x.status==='rejected'));assert(p.closed);assert.equal(requests(p).length,1);
 const abandoned=getNativeWalletProvider().enable(),old=popups.at(-1);
 const oldOutcome=Promise.allSettled([abandoned]);const replacement=getNativeWalletProvider().enable(),fresh=popups.at(-1);
 assert((await oldOutcome)[0].status==='rejected');assert(old.closed);assert(!fresh.closed);
 response(old,{type:'dyad-native-ready'});response(fresh,{type:'dyad-native-ready'});await replacement;assert(!fresh.closed);
 clearNativeConnection();
 const timed=Promise.allSettled([getNativeWalletProvider().enable()]);advance(180000);assert((await timed)[0].status==='rejected');assert(popups.at(-1).closed);
 assert.equal(timers.size,0);assert.equal([...listeners.values()].reduce((a,b)=>a+b.size,0),0);
 console.log('Native parent FIFO: exact request order, cloned intent, wrong source/origin/channel/ID ignored; timeout, close, cancel, denial, overflow, pagehide and stale reconnect fail closed, no next dispatch/retry PASS');
}finally{globalThis.window=real.window;globalThis.location=real.location;globalThis.setTimeout=real.setTimeout;globalThis.clearTimeout=real.clearTimeout;globalThis.setInterval=real.setInterval;globalThis.clearInterval=real.clearInterval;Date.now=real.now;}
