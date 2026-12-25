import {canonicalPreprod} from './autopay-scope.mjs';
import {temporaryEvergreenScope} from './migration-freeze-scope.mjs';

// Temporary freeze-build only. The deployment ID is not a credential.
// Only the controlled deliberately invalid challenge can attest canonical freeze.
export async function migrationFreezeResponse(req,env=process.env){
 const headers={'cache-control':'no-store'};
 const url=new URL(req.url),deployment=env.VERCEL_DEPLOYMENT_ID;
 const scope=temporaryEvergreenScope(env,url.origin);
 if(scope.allowed&&scope.readOnly&&env.VERCEL_ENV==='production'&&env.DYAD_AUTOPAY_RELEASE_MODE==='freeze'&&
   /^dpl_[A-Za-z0-9]+$/.test(deployment??'')&&url.origin===canonicalPreprod&&
   url.pathname==='/api/v2/evergreen/challenge'&&!url.search&&req.method==='POST'&&
   req.headers.get('origin')===canonicalPreprod&&req.headers.get('x-dyad-freeze-probe')==='1'&&
   req.headers.get('content-type')==='application/json'&&req.headers.get('content-length')==='2'){
   try{if(await req.text()==='{}')headers['x-dyad-freeze-deployment']=deployment;}catch{}
 }
 return Response.json({code:'maintenance'},{status:503,headers});
}
