import process from 'node:process';
import {Buffer} from 'node:buffer';
import {handleSchedule} from '@vercel/schedules';
import {getVercelOidcToken} from '@vercel/oidc';
import {workerConfig,durableTick} from '../durable.mjs';
import {redisJournal,keeperRedisConnection,verifyKeeperRedis} from '../redis.mjs';
import {privateJournal} from '../blob.mjs';
import {recoveryArchive,recoveryProbe} from '../recovery.mjs';
import {createPreprodKeeper,keeperKey} from '../generated/ledger.mjs';
export const POST=handleSchedule(async metadata=>{
 if(metadata.name!=='dyad-preprod-keeper')throw Error('keeper-schedule');
 try{
  const config=workerConfig();
  if(process.env.DYAD_KEEPER_RECOVERY_PROBE==='1'){
   const probe=recoveryProbe(process.env,{oidcToken:await getVercelOidcToken()});
   if(await probe.run()!==true)throw Error('keeper-recovery-probe');
   return 'recovery-probe-verified';
  }
  const raw=process.env.DYAD_KEEPER_PRIVATE_KEY_PEM;
  // Dry-run may use the separate test key to check funding but cannot submit.
  const key=raw?keeperKey(Buffer.from(raw.replaceAll('\\n','\n'))):null;
  if(config.submitEnabled&&!key)throw Error('keeper-key');
  if(key&&(!/^addr_test1[0-9a-z]+$/.test(process.env.DYAD_KEEPER_EXPECTED_FEE_ADDRESS??'')||key.address!==process.env.DYAD_KEEPER_EXPECTED_FEE_ADDRESS))throw Error('keeper-key-address');
  const oidcToken=await getVercelOidcToken();
  if(!oidcToken)throw Error('keeper-store');
  const store=config.adapter==='redis'?redisJournal({...keeperRedisConnection(),keyHex:process.env.DYAD_KEEPER_JOURNAL_AES_KEY,path:config.path}):privateJournal({...config,oidcToken});
  const recovery=config.submitEnabled?recoveryArchive({path:config.path,namespace:config.namespace,keyHex:process.env.DYAD_KEEPER_RECOVERY_AES_KEY,storeId:process.env.DYAD_KEEPER_RECOVERY_STORE_ID,oidcToken}):undefined;
  const keeper=createPreprodKeeper({key,period:config.period});

  const request=async(path,input)=>{
   if(path!=='/api/v2/autopay/keeper-vaults')throw Error('keeper-route');
   const headers={'content-type':'application/json',origin:config.origin,'x-dyad-keeper-token':config.token};
   // Staging-normal needs the dedicated worker project explicitly trusted by Preview.
   if(config.mode==='staging-normal')headers['x-vercel-trusted-oidc-idp-token']=oidcToken;
   const r=await fetch(config.origin+path,{method:'POST',headers,body:JSON.stringify(input),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000)});
   if(!r.ok||!r.headers.get('content-type')?.includes('application/json'))throw Error('keeper-directory');
   return await r.json();
  };
  const result=await durableTick({store,keeper,config,request,recovery,verifyStore:()=>verifyKeeperRedis({path:config.path})});
  if(result==='initialized')console.info(config.verifyStore?'keeper-bootstrap-initialized-and-store-verified':'keeper-bootstrap-initialized');
  return result;
 }catch{throw Error('keeper-scheduled-run-failed');}
});
