import {getVercelOidcToken} from '@vercel/oidc';
import * as sdk from '@vercel/blob';
import {blobNonceStore} from './nonce-store.mjs';
import {createAccess} from '../../dyad-preprod-gate/api/access.mjs';
import * as chain from '../../dyad-preprod-gate/chain/ledger.ts';
const unavailable=()=>Response.json({code:'unavailable'},{status:503,headers:{'Cache-Control':'no-store'}});
export async function realGate(req) {
    const env=process.env, url=new URL(req.url);
    const production=env.VERCEL_ENV==="production";
    if(!production && env.VERCEL_ENV!=="preview")return unavailable();
    if(production ? ![env.VERCEL_URL,"stake-to-perk-preprod.vercel.app"].includes(url.host) : url.host!==env.VERCEL_URL)
      return unavailable();
    const secret=production?env.DYAD_GATE_PUBLIC_SECRET:env.DYAD_GATE_SECRET;
    const statePath=production?env.DYAD_GATE_PUBLIC_STATE_PATH:env.DYAD_GATE_BLOB_STATE_PATH;
    const storeId=env.BLOB_STORE_ID;
    const expectedStore=production?env.DYAD_GATE_PUBLIC_STORE_ID:env.DYAD_GATE_PREVIEW_STORE_ID;
    const expectedPrefix=production?"dyad-gate-public/":"dyad-gate-preview/";
    if(!expectedStore || storeId!==expectedStore || !statePath?.startsWith(expectedPrefix) || !/^[a-f0-9]{64}$/.test(secret??""))return unavailable();
    const plan=production?env.DYAD_GATE_PUBLIC_INVITE:env.DYAD_GATE_PREVIEW_INVITE;
    if(!plan || plan.length>3800)return unavailable();
    const expectedInvite="https://stake-to-perk-preprod.vercel.app/demo#plan="+Buffer.from(plan).toString("base64url");
    try {
      const oidcToken=await getVercelOidcToken();
      if(!oidcToken)return unavailable();
      const store=blobNonceStore(sdk,{statePath,storeId,oidcToken});
      if(url.pathname==="/api/member-gate/inspect"){
        const opts={access:"private",storeId,oidcToken,abortSignal:AbortSignal.timeout(5000)};
        let found=await sdk.get(statePath,{...opts,useCache:false});
        if(!found && production) {
          try {
            await sdk.put(statePath,JSON.stringify({version:1,month:0,monthUses:0,minute:0,minuteUses:0,consumed:[]}),
              {...opts,abortSignal:AbortSignal.timeout(5000),allowOverwrite:false,addRandomSuffix:false,contentType:"application/json"});
          } catch (error) {
            if(!(error instanceof sdk.BlobPreconditionFailedError) &&
              !/already exists/i.test(error?.message??""))throw error;
          }
          found=await sdk.get(statePath,{...opts,abortSignal:AbortSignal.timeout(5000),useCache:false});
        }
        if(!found || found.statusCode!==200 || !found.blob?.etag || !found.stream)return unavailable();
        await found.stream.cancel();
      }
      const ledger={...chain,parseInvite(raw){
        if(raw!==expectedInvite)throw Error("Unknown sample plan");
        return chain.parseInvite(raw);
      }};
      return createAccess({ledger,store,secret:Buffer.from(secret,"hex")})(req);
    }catch{return unavailable();}
  }
