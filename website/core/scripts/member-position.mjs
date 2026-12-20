import {hybridAddress} from '../src/subscription.ts';
import {planPolicyId,plan} from './example.mjs';

export async function memberPosition(request) {
  const response = (body,status=200) => Response.json(body,{status,headers:{'cache-control':'no-store'}});
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin) {
    return response({},403);
  }
  try {
    const {wallet} = await request.json();
    const address = wallet?.changeAddress;
    const keyAddress = /^(?:[02]0[a-f0-9]{112}|60[a-f0-9]{56}|40(?:[a-f0-9]{2}){31,47})$/;
    if (wallet?.networkId !== 0 || typeof address !== 'string' || !keyAddress.test(address)) {
      return response({},400);
    }
    const observedAddress = hybridAddress(address.slice(2,58),plan.terms.stake);
    const upstream = await fetch('https://preprod.koios.rest/api/v1/address_utxos',{
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({_addresses:[observedAddress]}), signal:AbortSignal.timeout(8000)
    });
    if (!upstream.ok) throw Error('Preprod index unavailable');
    const rows = await upstream.json();
    if (!Array.isArray(rows)) throw Error('Invalid Preprod index response');
    return response({network:'preprod',policy:planPolicyId,occupied:rows.length>0});
  } catch {
    return response({},503);
  }
}
