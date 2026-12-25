import {constants} from 'node:fs';
import {open,realpath,rename,stat} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {dirname,isAbsolute,join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as wait} from 'node:timers/promises';
import {createPreprodKeeper,keeperKey} from './preprod.mjs';
import {checkPage,initialJournal,runCycle,validateJournal} from './runner.mjs';

const root=await realpath(fileURLToPath(new URL('../../',import.meta.url)));
const settings=process.env;
const mode=process.argv[2]??'--once';
const internal=process.argv[3]==='--under-lock';
const epoch=Date.now();
const stopping=new AbortController();
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>stopping.abort());
const emit=(event,fields={})=>console.log(JSON.stringify({event,...fields,at:new Date().toISOString()}));

async function outsideRepo(path) {
  if (typeof path!=='string' || !isAbsolute(path)) throw Error('keeper-path');
  const canonical=await realpath(path);
  const fromRepo=relative(root,canonical);
  if (fromRepo!== '..' && !fromRepo.startsWith('../')) throw Error('keeper-path');
  return canonical;
}

async function readPrivate(path,limit) {
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW);
  try {
    const info=await file.stat();
    if (!info.isFile() || info.uid!==process.getuid() || info.mode&0o077 || info.size>limit) throw Error('keeper-file-permissions');
    return await file.readFile();
  } finally {await file.close();}
}

async function configure() {
  if (settings.DYAD_KEEPER_NETWORK!=='preprod' || settings.VERCEL_ENV==='production') throw Error('keeper-network');
  if (mode==='--address') {
    const key=keeperKey(await readPrivate(await outsideRepo(settings.DYAD_KEEPER_KEY_FILE),4096));
    console.log(key.address);
    return null;
  }
  if (!['--once','--watch'].includes(mode)) throw Error('keeper-mode');
  const path=await outsideRepo(settings.DYAD_KEEPER_STATE_DIR);
  const info=await stat(path);
  if (!info.isDirectory() || info.uid!==process.getuid() || info.mode&0o077) throw Error('keeper-file-permissions');
  // Old staging remains short-period. The separate normal Preview requires
  // an explicit 30-day policy selection and exact operator-configured origin.
  const normal=settings.DYAD_KEEPER_PERIOD_MODE==='monthly';
  const origin=normal?settings.DYAD_KEEPER_NORMAL_PREVIEW_ORIGIN:settings.DYAD_KEEPER_STAGING_ORIGIN;
  const url=new URL(origin);
  if (url.origin!==origin || url.protocol!=='https:' || !url.hostname.endsWith('.vercel.app') ||
      url.hostname==='stake-to-perk-preprod.vercel.app' || url.port) throw Error('keeper-origin');
  const token=settings.DYAD_AUTOPAY_KEEPER_TOKEN;
  if (!/^[0-9a-f]{64}$/.test(token??'')) throw Error('keeper-credential');
  const enabled=settings.DYAD_KEEPER_SUBMIT==='1';
  const until=enabled?Date.parse(settings.DYAD_KEEPER_UNTIL??''):Infinity;
  if (enabled && (!Number.isFinite(until)||until<=epoch||until-epoch>86_400_000)) throw Error('keeper-permission-window');
  return {path,origin,token,enabled,until,period:normal?2_592_000_000:300_000};
}

async function writeJournal(path,value) {
  const temporary=join(dirname(path),'journal-'+process.pid+'.tmp');
  const file=await open(temporary,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
  try {
    await file.writeFile(JSON.stringify(value)+'\n');
    await file.sync();
  } finally {await file.close();}
  await rename(temporary,path);
  const directory=await open(dirname(path),constants.O_RDONLY|constants.O_DIRECTORY);
  try {await directory.sync();} finally {await directory.close();}
}

async function serve(config) {
  const {path,origin,token,enabled,until,period}=config;
  const key=enabled?keeperKey(await readPrivate(await outsideRepo(settings.DYAD_KEEPER_KEY_FILE),4096)):null;
  const {chain,prepare,submit}=createPreprodKeeper({key,period});
  const pathToJournal=join(path,'journal.json');
  const allowSubmit=()=>enabled && !stopping.signal.aborted && Date.now()<until;
  const readDirectory=async(after)=>{
    const headers={'content-type':'application/json',origin,'x-dyad-keeper-token':token};
    if (settings.VERCEL_OIDC_TOKEN) headers['x-vercel-trusted-oidc-idp-token']=settings.VERCEL_OIDC_TOKEN;
    const res=await fetch(origin+'/api/v2/autopay/keeper-vaults',{method:'POST',headers,redirect:'error',
      cache:'no-store',signal:AbortSignal.timeout(8000),body:JSON.stringify({after})});
    if (!res.ok || !res.headers.get('content-type')?.includes('application/json')) throw Error('keeper-directory');
    return res.json();
  };
  const authorizedSubmit=async(cbor,txHash)=>{
    if (!allowSubmit()) throw Error('keeper-permission-window');
    // Revalidate the revocable staging capability even for a queued retry.
    checkPage(await readDirectory(null),chain.terms.policy,null,chain.terms.periodMs);
    if (!allowSubmit()) throw Error('keeper-permission-window');
    return submit(cbor,txHash);
  };
  let journal;
  try {journal=validateJournal(JSON.parse(await readPrivate(pathToJournal,65536)));}
  catch(error) {if(error.code!=='ENOENT') throw Error('keeper-journal');journal=initialJournal();}
  emit('started',{mode,submitting:enabled});
  let backoff=30_000;
  do {
    let failed=false;
    try {
      const result=await runCycle({chain,readDirectory,journal,prepare,submit:authorizedSubmit,emit,allowSubmit,
        save:async next=>{
          try {await writeJournal(pathToJournal,next);}
          catch {throw Error('keeper-journal');}
          journal=next;
        }});
      if (mode==='--once') emit('cycle',{result});
      backoff=30_000;
    } catch (error) {
      const codes=['keeper-directory','keeper-index','keeper-fee-budget','keeper-journal','keeper-clock','keeper-quote',
        'autopay-collateral','no-funds','unverified-wallet'];
      emit('cycle-paused',{reason:codes.includes(error.code)?error.code:codes.includes(error.message)?error.message:'unavailable'});
      failed=true;
      if (mode==='--once'||error.message==='keeper-journal') process.exitCode=1;
      if (error.message==='keeper-journal') break;
    }
    if (mode==='--once'||stopping.signal.aborted||Date.now()>=until) break;
    await wait(backoff,undefined,{signal:stopping.signal}).catch(()=>{});
    if (failed) backoff=Math.min(backoff*2,240_000);
  } while (!stopping.signal.aborted&&Date.now()<until);
  emit('stopped');
}

async function main() {
  const config=await configure();
  if (!config) return;
  if (internal) return serve(config);
  // flock releases automatically when the child exits. Keep state and lock
  // together on a local filesystem, owned by a dedicated service account.
  const child=spawn('flock',['--no-fork','--nonblock','--conflict-exit-code','73',join(config.path,'keeper.lock'),
    process.execPath,'--experimental-transform-types',fileURLToPath(import.meta.url),mode,'--under-lock'],
    {stdio:'inherit'});
  stopping.signal.addEventListener('abort',()=>child.kill('SIGTERM'),{once:true});
  const exit=await new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',resolve);
  });
  if (exit===73) emit('already-running');
  process.exitCode=exit??1;
}

try {await main();}
catch(error) {
  const codes=['keeper-key-format','keeper-key-required','keeper-path','keeper-file-permissions','keeper-journal',
    'keeper-network','keeper-mode','keeper-origin','keeper-credential','keeper-permission-window'];
  emit('startup-paused',{reason:codes.includes(error.message)?error.message:'unavailable'});
  process.exitCode=1;
}
