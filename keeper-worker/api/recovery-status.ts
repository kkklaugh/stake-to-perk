import {getVercelOidcToken} from '@vercel/oidc';
import {keeperRecoveryStatus} from '../health.mjs';
import {recoveryProbe} from '../recovery.mjs';
export const GET=(request:Request)=>keeperRecoveryStatus(request,{readProbe:async()=>recoveryProbe(process.env,{oidcToken:await getVercelOidcToken()}).read()});
