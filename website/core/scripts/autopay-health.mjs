// Server-only read-only Upstash readiness adapter. The separately authorized
// worker is the only writer; app receives neither journal write nor AES key.
import {validKeeperHeartbeat} from './autopay-scope.mjs';

export function createAutopayHealth({url,readToken,namespace,journalNamespace,fetcher=fetch}={}){
  if(typeof url!=='string'||typeof readToken!=='string'||readToken.length<20||readToken.length>512||
    !/^[a-f0-9]{32}$/.test(namespace??'')||!/^[a-f0-9]{32}$/.test(journalNamespace??''))return null;
  let endpoint;
  try{
    endpoint=new URL(url);
    if(endpoint.protocol!=='https:'||!/^([a-z0-9-]+\.)+upstash\.io$/.test(endpoint.hostname)||
       endpoint.username||endpoint.password||endpoint.port||endpoint.pathname!=='/'||endpoint.search||endpoint.hash)return null;
  }catch{return null;}
  const key='dyad:keeper:public:member-fee-v1:health:v1';
  const journal='dyad-private-keeper/member-fee-v1/public/'+journalNamespace+'/journal-v1.json';
  async function command(parts){
    const res=await fetcher(endpoint.href,{method:'POST',redirect:'error',cache:'no-store',
      headers:{authorization:'Bearer '+readToken,'content-type':'application/json'},body:JSON.stringify(parts),
      signal:AbortSignal.timeout(6000)});
    if(!res.ok)throw Error('keeper-health-unavailable');
    const body=await res.json();
    if(!body||body.error||!Object.hasOwn(body,'result'))throw Error('keeper-health-unavailable');
    return body.result;
  }
  return {
    async read(){
      // Do not query the encrypted journal itself. Deleting it must fail closed.
      if(await command(['EXISTS',journal])!==1)return null;
      const raw=await command(['GET',key]);
      if(raw===null)return null;
      if(typeof raw!=='string'||raw.length>2048)throw Error('keeper-health-unavailable');
      const record=validKeeperHeartbeat(JSON.parse(raw));
      if(record.namespace!==namespace||record.journalNamespace!==journalNamespace)return null;
      return record;
    }
  };
}


// Optional least-privilege bridge: app sends a distinct capability only to the
// exact private worker endpoint. No Redis credential or worker journal access.
export const canonicalKeeperHealthEndpoint='https://dyad-pay-keeper-preprod.vercel.app/api/health';
export function createAutopayHealthBridge({endpoint,token,namespace,journalNamespace,fetcher=fetch}={}){
  if(endpoint!==canonicalKeeperHealthEndpoint||!/^[a-f0-9]{64}$/.test(token??'')||
     !/^[a-f0-9]{32}$/.test(namespace??'')||!/^[a-f0-9]{32}$/.test(journalNamespace??''))return null;
  return {
    async read(){
      const res=await fetcher(canonicalKeeperHealthEndpoint,{method:'GET',redirect:'error',cache:'no-store',
        headers:{'x-dyad-keeper-health-token':token,accept:'application/json'},
        signal:AbortSignal.timeout(6000)});
      if(!res.ok||res.redirected||!res.headers.get('content-type')?.includes('application/json'))throw Error('keeper-health-unavailable');
      const raw=await res.text();
      if(raw.length>4096)throw Error('keeper-health-unavailable');
      const payload=JSON.parse(raw);
      if(!payload||Object.keys(payload).length!==1||!Object.hasOwn(payload,'health'))throw Error('keeper-health-unavailable');
      if(payload.health===null)return null;
      const record=validKeeperHeartbeat(payload.health);
      if(record.namespace!==namespace||record.journalNamespace!==journalNamespace)return null;
      return record;
    }
  };
}
