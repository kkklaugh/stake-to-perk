// Exact existing stage deployment-wide fence for future manually reviewed
// owner test. No new namespace/resource; default static pin null.
import {nativeManualParent,nativeManualPath,nativeManualOwnerPin} from './native-manual-owner-wire.mjs';
export const nativeManualDeploymentScope=(env,pin=nativeManualOwnerPin)=>!!pin&&env.VERCEL_PROJECT_ID==='prj_EYivUZaVUygMTVNrrihY5OFMLzhj'&&env.VERCEL_ENV==='preview'&&env.VERCEL_GIT_COMMIT_REF==='staging-pay-wallet-v3';
export function nativeManualOrdinaryBlocked(url,method,active){
 if(!active||!url.pathname.startsWith('/api/'))return false;
 if(url.origin!==nativeManualParent)return true;
 if(method==='GET'||method==='HEAD')return !(/^\/api\/v2\/evergreen(?:\/directory|\/native-handoff-terms)?$/.test(url.pathname)||/^\/api\/v3\/pay-wallet\/terms$/.test(url.pathname)||/^\/api\/demo-receipt\/[a-f0-9]{64}$/.test(url.pathname));
 if(method!=='POST')return true;
 // No legacy quote/assemble, registration, keeper, preparation, demo or
 // alternate wallet routes. Native read-only identity remains available.
 return !(url.pathname===nativeManualPath||/^\/api\/v2\/evergreen\/(?:native-handoff-start|native-handoff-redeem|native-handoff-snapshot|positions|position|pay-positions|pay-status|pay-portfolio-revoke|public-profile|merchant-revenue|access-check|pay-access-check)$/.test(url.pathname)||/^\/api\/v3\/pay-wallet\/(?:status|positions)$/.test(url.pathname)||url.pathname==='/api/v2/autopay/positions'||url.pathname==='/api/v2/chain-read');
}
