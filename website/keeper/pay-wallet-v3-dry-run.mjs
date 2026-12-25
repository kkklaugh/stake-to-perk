// Read-only discovery CLI. No signer import, no journal write, no submit.
// Set dedicated scoped token via a protected process environment, never argv.
import {V3,configV3,createReadOnlyV3,stageRequest,validPage} from './pay-wallet-v3-keeper.mjs';
try{
 const config=configV3();
 if(config.armed||process.env.DYAD_V3_KEEPER_EXPLICIT_ISOLATED_TEST==='1')throw Error('v3-dry-run-only');
 const accessHeaders=process.env.DYAD_V3_KEEPER_PREVIEW_BYPASS?{'x-vercel-protection-bypass':process.env.DYAD_V3_KEEPER_PREVIEW_BYPASS}:{};
 const request=stageRequest({config,accessHeaders}),{chain}=createReadOnlyV3(),head=await chain.clock();
 let after=null,count=0,due=0;
 for(let i=0;i<16;i++){
  const page=validPage(await request('keeper-vaults',{after}),config,after);
  for(const row of page.wallets){
   const proof=await chain.observe(row.walletId,head),first=proof.entries[0],latest=proof.latest;
   if(!first?.confirmed||first.txHash!==row.openTxHash||!latest?.confirmed||latest.closed||!latest.utxo)continue;
   await chain.verifyUnspent(latest);count++;due+=latest.state.mandates.filter(m=>m.enabled&&head.now>=m.nextDue).length;
  }
  if(page.next===null){process.stdout.write(JSON.stringify({network:V3.network,scheme:V3.scheme,mode:'dry-run',confirmedWallets:count,chainDueCandidates:due,eligibleForCharge:false})+'\n');break;}
  if(i===15)throw Error('v3-directory-cap');after=page.next;
 }
}catch{process.stderr.write('v3-dry-run-unavailable\n');process.exitCode=1;}
