import assert from 'node:assert/strict';
import production from '../runtime/production.mjs';
import {migrationStatusPath} from './catalog-migration-status.mjs';
import {canonicalPreprod} from '../core/scripts/autopay-scope.mjs';

// These deliberately invalid requests cannot access OIDC or Blob. Check the
// actual production request rewrite/early capability route after app build.
const realFetch=globalThis.fetch;
globalThis.fetch=async()=>{throw Error('unexpected external call');};
try{
 for(const [url,method] of [
  [canonicalPreprod+migrationStatusPath,'GET'],
  [canonicalPreprod+'/api/dyad?__dyad_path='+encodeURIComponent(migrationStatusPath),'GET'],
  [canonicalPreprod+migrationStatusPath+'?ns=arbitrary','GET'],
  [canonicalPreprod+migrationStatusPath,'POST'],
  ['https://wrong.example'+migrationStatusPath,'GET'],
 ]){
  const r=await production.fetch(new Request(url,{method}));
  assert.equal(r.status,404);assert.equal(await r.text(),'');assert.match(r.headers.get('cache-control'),/no-store/);
 }
}finally{globalThis.fetch=realFetch;}
console.log('Actual production runtime migration-status routing and unauthorized generic 404 passed without provider access.');
