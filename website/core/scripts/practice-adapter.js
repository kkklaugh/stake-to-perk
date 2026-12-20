// Isolated from wallet extensions, RPC, live receipts and volume. Only language is shared.
const practiceData=new Map();
const practiceStore={
 getItem(k){return k==='dyad-language'?window.localStorage.getItem(k):practiceData.get(k)??null},
 setItem(k,v){if(k==='dyad-language')window.localStorage.setItem(k,v);else practiceData.set(k,String(v))},
 removeItem(k){practiceData.delete(k)}
};
const simCreator='00'+'11'.repeat(28)+'22'.repeat(28), simMember='00'+'33'.repeat(28)+'44'.repeat(28);
const simTx=new Map(),simPlans=new Map(),simDone=new Set();
const simDelay=n=>new Promise(resolve=>setTimeout(resolve,n));
const simId=()=>crypto.randomUUID().replaceAll('-','').repeat(2);
let simPrincipal='0',simSpend={creator:0,member:0};
const simWallets=()=>({
 practice:{name:view==='creator'?'Demo A':'Demo B',enable:async()=>{
  const address=view==='creator'?simCreator:simMember;
  return {getChangeAddress:async()=>address,getNetworkId:async()=>0,getUsedAddresses:async()=>[address],getUtxos:async()=>['00'],
   getBalance:async()=> '1b'+(1000000000000n-BigInt(simSpend[address===simCreator?"creator":"member"])).toString(16).padStart(16,'0'),
   signTx:async tx=>{if(!simTx.has(tx))throw Error();await simDelay(420);return 'a0'},
   submitTx:async tx=>{
    const p=simTx.get(tx);if(!p||p.address!==address)throw Error();
    p.done=true;simDone.add(p.action);simSpend[address===simCreator?"creator":"member"]+=170000;
    if(p.action==='join')simPrincipal=p.coin;
    if(p.action==='exit')simPrincipal='0';
    if(p.plan)simPlans.set(tx,p);
    return tx;
   }};
 }}
});
function mergeWitness(tx){return tx}
async function practiceRequest(path,options){
 const b=JSON.parse(options.body||'{}'),action=b.action;
 const ok=data=>Response.json({network:'preprod',...data});
 if(action==='position'&&path==='/api/wallet-beta/unsigned')return ok({policy:JSON.parse(options.headers['X-Dyad-Plan']).planPolicyId,occupied:simPrincipal!=='0'});
 if(path==='/api/creator-projects')return ok({items:[],more:false});
 if(path==='/api/wallet-beta/status'){
  const link=JSON.parse(options.headers['X-Dyad-Plan']||'null');
  return ok({canJoin:!!link,policy:link?.planPolicyId,minimumLovelace:link?.plan?.terms?.minimum,lastOpeningBlock:99999999,observedAtBlock:110});
 }
 if(path.startsWith('/api/demo-receipt/')){
  const txHash=path.split('/').pop().split('?')[0];
  return ok({txHash,status:simTx.get(txHash)?.done?'included':'pending',block:111});
 }
 if(path==='/api/demo-creator'&&action==='progress')return ok({registered:simDone.has('register'),delegated:simDone.has('delegate'),settingsConfirmed:simDone.has('settings')});
 if(path==='/api/demo-creator'&&action==='funding')return ok({funding:'ready'});
 if(path==='/api/demo-creator'&&action==='confirm'){
  const p=simPlans.get(b.plan.publicationTxHash);
  if(p)return ok({plan:p.plan,planPolicyId:p.policy,verification:{canJoin:true,publicationBlock:111}});
 }
 if(path==='/api/wallet-beta/assemble'&&simTx.has(b.ticket))return ok({txHash:b.ticket,signedCbor:b.ticket});
 if(['register','delegate','settings','publish','join','exit'].includes(action)){
  const txHash=simId(),policy=simId().slice(0,56);
  const plan=action==='publish'?{publicationTxHash:txHash,terms:{creator:simCreator.slice(2,58),stake:simCreator.slice(58),
    minimum:String(BigInt(b.minimum)*1000000n),firstHeight:110+Math.ceil((b.startAt-Date.now())/20000),periodBlocks:b.periodMinutes*3,periods:Number(b.periods)}}:undefined;
  simTx.set(txHash,{policy,plan,action,address:b.wallet.changeAddress,coin:b.lovelace});
  return ok({txHash,action,plan,settings:action==='settings'?{txHash}:undefined,principalLovelace:action==='exit'?simPrincipal:b.lovelace,unsignedCbor:txHash,expiresAtSlot:99999999,feeLovelace:'170000',ticket:txHash});
 }
 return Response.json({error:'Simulation only'},{status:400});
}
const practiceText={
 simHome:['Return home','返回首頁'],homeNow:['Return home','返回首頁'],returnSoon:['Thanks for trying Stake to Perk. No real funds moved.','感謝體驗 Stake to Perk。本次模擬未動用真實資金。'],
 badge:['Demo · No blockchain','模擬 · 不上鏈'],prepTitle:['Try both sides of a membership','免錢包體驗訂閱流程'],
 prepLead:['Practice the Preprod steps using simulated accounts and signatures.','沿用 Preprod 的操作步驟，使用模擬帳戶和模擬簽名。'],
 prepAccounts:['Two demo accounts','兩個示範帳戶'],prepRoles:['Create a plan with Demo A. Then connect Demo B to join.','先以 Demo A 建立方案，再連接 Demo B 訂閱。'],
 prepFunds:['No funds needed','無須準備測試幣'],prepAmount:['All balances, fees and receipts here are fictional.','這裡的餘額、手續費和回執都是模擬資料。'],
 prepConsent:['No wallet access or network transactions. Refreshing resets the demo.','不會讀取真錢包或送出交易。重新整理即重設體驗。'],
 agree:['Start demo','開始 Demo'],startHelp:['Demo A is ready. Connect to start.','已備妥 Demo A，按下連接即可開始。'],
 roleHelp:['You created the plan as Demo A. Connect Demo B to become the subscriber.','剛才你用 Demo A 建立了方案。現在請連接 Demo B，換成會員身分。'],
 directHelp:['Use Demo B to try joining this plan.','使用 Demo B 試著訂閱此方案。'],
 subscriber:['Connect Demo B','連接 Demo B'],connect:['Connect Demo A','連接 Demo A'],
 sign:['Simulate signature','模擬簽名'],waitingWallet:['Simulating signature','正在模擬簽名'],walletNext:['No real wallet is involved.','不會開啟真實錢包。'],
 waitingChain:['Simulating confirmation','正在模擬收錄'],loading:['Preparing demo…','正在準備模擬資料…'],
 noWallet:['Select the demo account.','請選擇示範帳戶。'],sendNext:['Simulated only','僅供示範'],waitingSend:['Simulating submission','模擬送出中'],
 projectNote:['Demo projects last until you refresh.','模擬項目僅保留到重新整理為止。'],projects:['Demo projects','示範項目'],
 successJoin:['Demo subscription complete','模擬訂閱成功'],successPlan:['Demo plan created','模擬方案已建立'],
 walletCoinLabel:['Simulated balance','模擬餘額'],balanceRefresh:['Refresh demo balance','更新模擬餘額'],
 planLive:['Your simulated plan is ready.','示範方案已準備好。'],retained:['In this example, you keep spending control.','在這個示範中，本金支配權仍屬於你。'],
 inviteTitle:['Demo invitation','模擬邀請'],inviteLead:['No wallet or real funds required.','無需錢包或真實資金。'],invitePrep:['Connect Demo B to join.','使用 Demo B 體驗加入方案。'],inviteAmount:['No real funds are used.','無須領取測試幣。'],memberPrep:['Demo B is ready','已備妥 Demo B']
};
const copy=(k,l)=>practiceText[k]?.[l==='zh'?1:0]??baseCopy(k,l).replaceAll('Preprod',l==='zh'?'模擬環境':'Demo');
