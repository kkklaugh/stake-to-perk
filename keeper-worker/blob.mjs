import * as sdk from '@vercel/blob';
import {journalPathPattern} from './policy-scope.mjs';
import {canonicalWriteETag} from '../website/core/scripts/blob-cas.mjs';
export function privateJournal({storeId,path,oidcToken}){
 if(!journalPathPattern.test(path))throw Error('keeper-journal-scope');
 const connection={access:'private',storeId,oidcToken};
 const timeout=()=>AbortSignal.timeout(6000);
 return {
  async read(){
   const current=await sdk.get(path,{...connection,useCache:false,headers:{'Accept-Encoding':'identity'},abortSignal:timeout()});
   if(current===null)return {state:null,version:null};
   if(current.statusCode!==200||!current.stream||!current.blob?.etag)throw Error('keeper-journal-read');
   const reader=current.stream.getReader(),chunks=[];let size=0;
   try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>65536)throw Error('keeper-journal-size');chunks.push(value);}}
   finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
   const state=JSON.parse(Buffer.concat(chunks).toString());
   const metadata=await sdk.head(current.blob.url,{...connection,abortSignal:timeout()});
   const version=canonicalWriteETag(current.blob.etag,metadata.etag);
   if(!version)throw Error('keeper-journal-conflict');
   return {state,version};
  },
  async write(version,state){
   try{
     await sdk.put(path,JSON.stringify(state),{...connection,...(version===null?{allowOverwrite:false}:{allowOverwrite:true,ifMatch:version}),addRandomSuffix:false,contentType:'application/json',abortSignal:timeout()});
     return true;
   }catch(error){if(error instanceof sdk.BlobPreconditionFailedError)return false;
     // Unknown outcome is fail-closed. Never retry a signed CBOR outside journal recovery.
     throw error;
   }
  }
 };
}
