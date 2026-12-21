import * as sdk from '@vercel/blob';
import {getVercelOidcToken} from '@vercel/oidc';
import {verifyWalletProof} from '../../../gate/dyad-preprod-gate/api/wallet-proof.mjs';
import {inspectPlan,recoverListedPlan} from './merchant-setup.mjs';
import {checkDirectoryState,createDirectory} from './directory-core.mjs';
import {canonicalWriteETag} from './blob-cas.mjs';

export function privateStore(storeId,oidcToken,{path='dyad-preprod-catalog/catalog-v1.json',
  initial=()=>({version:1,entries:[],consumed:[]}),validate=checkDirectoryState}={}) {
  const connection = {access:'private',storeId,oidcToken};
  return {
    async read({forWrite=false}={}) {
      const current = await sdk.get(path,{...connection,useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:AbortSignal.timeout(6000)});
      if (current===null) return {state:initial(),version:null};
      if (current?.statusCode !== 200 || !current.stream || !current.blob?.etag) throw Error('directory-state-unavailable');
      const reader=current.stream.getReader();
      const chunks=[];
      let size=0;
      try {
        for (;;) {
          const {done,value} = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 196608) throw Error('directory-state-too-large');
          chunks.push(value);
        }
        const state=validate(JSON.parse(Buffer.concat(chunks).toString()));
        let version=current.blob.etag;
        if(forWrite){
          const metadata=await sdk.head(current.blob.url,{...connection,abortSignal:AbortSignal.timeout(6000)});
          // The metadata API may provide a strong ETag while the delivery URL is weak;
          // require the same exact opaque version before using it for If-Match.
          version=canonicalWriteETag(version,metadata.etag);
          if(!version){
            console.warn('[catalog] content and metadata versions differ; refreshing');
            throw Object.assign(Error('catalog version changed'),{code:'catalog-conflict'});
          }
        }
        return {state,version};
      } finally {
        await reader.cancel().catch(()=>{});
        reader.releaseLock();
      }
    },
    async write(version,state) {
      const conditional = version===null ? {allowOverwrite:false} : {allowOverwrite:true,ifMatch:version};
      try {
        await sdk.put(path,JSON.stringify(state),{...connection,...conditional,addRandomSuffix:false,
          contentType:'application/json',abortSignal:AbortSignal.timeout(6000)});
        return true;
      } catch (error) {
        if(error instanceof sdk.BlobPreconditionFailedError){console.warn('[catalog] conditional write conflict');return false;}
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

const publicOrigin = 'https://stake-to-perk-preprod.vercel.app';
const directoryPath = '/api/v2/directory';
const offerPath=directoryPath+'/offer';
const readPath=path=>path===directoryPath||path===offerPath;
const headers = {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
const unavailable = () => Response.json({code:'directory-unavailable'},{status:503,headers});
const readOnly = () => Response.json({code:'directory-read-only'},{status:405,headers:{...headers,Allow:'GET'}});

export async function sharedDirectory(req) {
  const url = new URL(req.url);
  const {VERCEL_ENV,DYAD_CATALOG_STORE_ID:storeId,DYAD_CATALOG_SIGNING_SECRET:secret} = process.env;
  if (VERCEL_ENV==='preview') {
    if (req.method!=='GET' || !readPath(url.pathname)) return readOnly();
    try {
      if(url.pathname===offerPath){
        const policy=url.searchParams.get('policy')??'';
        if(!/^[a-f0-9]{56}$/.test(policy)) return Response.json({code:'bad-request'},{status:400,headers});
        const upstream=await fetch(publicOrigin+offerPath+'?policy='+policy,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(25000)});
        const data=await upstream.json();
        return Response.json(data,{status:upstream.status,headers});
      }
      const upstream = await fetch(publicOrigin+directoryPath,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
      if (!upstream.ok) return unavailable();
      const {network,listings} = await upstream.json();
      if (network!=='preprod' || !Array.isArray(listings) || listings.length>48) return unavailable();
      return Response.json({network,writable:false,listings:listings.map(({
        policy,publicationTxHash,publicationBlock,minimum,merchantId,merchantName,planName
      })=>({policy,publicationTxHash,publicationBlock,minimum,merchantId,merchantName,planName}))},{headers});
    } catch { return unavailable(); }
  }
  if (VERCEL_ENV!=='production' ||
      !/^(?:store_)?[A-Za-z0-9_-]{8,80}$/.test(storeId??'') || !/^[a-f0-9]{64}$/.test(secret??'') ||
      [process.env.BLOB_STORE_ID,process.env.DYAD_GATE_PUBLIC_STORE_ID,process.env.DYAD_GATE_PREVIEW_STORE_ID]
       .some(id=>id && id.replace(/^store_/,'')===storeId.replace(/^store_/,''))) return unavailable();
  if ((req.method!=='GET' || !readPath(url.pathname)) && url.origin!==publicOrigin) return readOnly();
  try {
    const oidcToken = await getVercelOidcToken();
    if (!oidcToken) return unavailable();
    const directory = createDirectory({store:privateStore(storeId,oidcToken),secret:Buffer.from(secret,'hex'),
      verifyProof:verifyWalletProof,inspectPlan,recoverListedPlan});
    const response=await directory(req);
    if (req.method!=='GET' || url.pathname!==directoryPath || !response.ok) return response;
    return Response.json({...await response.json(),writable:url.origin===publicOrigin},{headers});
  } catch { return unavailable(); }
}
