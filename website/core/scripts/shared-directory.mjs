import * as sdk from '@vercel/blob';
import {getVercelOidcToken} from '@vercel/oidc';
import {verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';
import {inspectPlan} from './merchant-setup.mjs';
import {checkDirectoryState,createDirectory} from './directory-core.mjs';

function privateStore(storeId,oidcToken) {
  const path = 'dyad-directory-preview/catalog-v1.json';
  const connection = {access:'private',storeId,oidcToken};
  return {
    async read() {
      const current = await sdk.get(path,{...connection,useCache:false,abortSignal:AbortSignal.timeout(4000)});
      if (current===null) return {state:{version:1,entries:[],consumed:[]},version:null};
      if (current?.statusCode !== 200 || !current.stream || !current.blob?.etag) throw Error('directory-state-unavailable');
      const reader=current.stream.getReader();
      const chunks=[];
      let size=0;
      try {
        for (;;) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 32768) throw Error('directory-state-too-large');
          chunks.push(value);
        }
        return {state:checkDirectoryState(JSON.parse(Buffer.concat(chunks).toString())),version:current.blob.etag};
      } finally {
        await reader.cancel().catch(()=>{});
        reader.releaseLock();
      }
    },
    async write(version,state) {
      const conditional = version===null ? {allowOverwrite:false} : {allowOverwrite:true,ifMatch:version};
      try {
        await sdk.put(path,JSON.stringify(state),{...connection,...conditional,addRandomSuffix:false,
          contentType:'application/json',abortSignal:AbortSignal.timeout(4000)});
        return true;
      } catch (error) {
        if (error instanceof sdk.BlobPreconditionFailedError) return false;
        if (version===null) {
          const latest = await sdk.get(path,{...connection,useCache:false,abortSignal:AbortSignal.timeout(4000)});
          if (latest?.statusCode===200 && latest.stream && latest.blob?.etag) {
            await latest.stream.cancel().catch(()=>{});
            return false;
          }
        }
        throw error;
      }
    }
  };
}

export async function sharedDirectory(req) {
  const {VERCEL_ENV,VERCEL_GIT_COMMIT_REF,DYAD_DIRECTORY_PREVIEW_BRANCH,
    DYAD_DIRECTORY_PREVIEW_STORE_ID:storeId,DYAD_DIRECTORY_PREVIEW_SECRET:secret} = process.env;
  const unavailable = () => Response.json({code:'directory-unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
  if (VERCEL_ENV!=='preview' || !DYAD_DIRECTORY_PREVIEW_BRANCH || VERCEL_GIT_COMMIT_REF!==DYAD_DIRECTORY_PREVIEW_BRANCH ||
      !/^store_[A-Za-z0-9_-]{8,80}$/.test(storeId??'') || !/^[a-f0-9]{64}$/.test(secret??'') ||
      process.env.BLOB_READ_WRITE_TOKEN ||
      [process.env.BLOB_STORE_ID,process.env.DYAD_GATE_PUBLIC_STORE_ID,process.env.DYAD_GATE_PREVIEW_STORE_ID].includes(storeId)) {
    return unavailable();
  }
  try {
    const oidcToken = await getVercelOidcToken();
    if (!oidcToken) return unavailable();
    const directory = createDirectory({store:privateStore(storeId,oidcToken),secret:Buffer.from(secret,'hex'),
      verifyProof:verifyWalletProof,inspectPlan});
    return await directory(req);
  } catch { return unavailable(); }
}
