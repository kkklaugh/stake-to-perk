import assert from 'node:assert/strict';
import {nativePin,signerStageAllowed} from './pins.mjs';
import {evergreenAutopayScope} from '../../../core/scripts/autopay-scope.mjs';
import {nativeTermsStageAccess,nativeTermsStageOrigin,nativeTermsStageProject} from '../../../core/scripts/native-terms-scope.mjs';
const shared='ab'.repeat(32);
const signer={VERCEL_PROJECT_ID:nativePin.project,VERCEL_ENV:'production',DYAD_NATIVE_SIGNER_ORIGIN:nativePin.signer,DYAD_NATIVE_PARENT_ORIGIN:nativePin.parent,DYAD_NATIVE_ENABLED:'1',DYAD_NATIVE_DB_URL:'synthetic',DYAD_NATIVE_DB_CA:'synthetic',DYAD_NATIVE_GOOGLE_CLIENT_ID:'synthetic',DYAD_NATIVE_GOOGLE_CLIENT_SECRET:'synthetic',DYAD_NATIVE_TERMS_SHARED_SECRET:shared};
assert(signerStageAllowed(signer));
for(const invalid of [{VERCEL_ENV:'preview'},{VERCEL_PROJECT_ID:nativeTermsStageProject},{DYAD_NATIVE_ENABLED:'0'},{DYAD_NATIVE_DB_CA:''},{DYAD_NATIVE_PARENT_ORIGIN:'https://stake-to-perk-preprod.vercel.app'},{DYAD_NATIVE_SIGNER_ORIGIN:'https://dyadprotocol.com'},{DYAD_NATIVE_TERMS_SHARED_SECRET:'wrong'}])assert(!signerStageAllowed({...signer,...invalid}));
const env={VERCEL_PROJECT_ID:nativeTermsStageProject,VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging-pay-wallet-v3',DYAD_NATIVE_TERMS_ENABLED:'1',DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:nativeTermsStageOrigin,DYAD_NATIVE_TERMS_SHARED_SECRET:shared};
const args={env,origin:nativeTermsStageOrigin,walletConfig:{mode:'preview',uiEnabled:true},scope:{walletV3:{mode:'preview'}}};
const access=nativeTermsStageAccess(args);assert.equal(typeof access,'function');
const request=(path='/api/v2/evergreen/native-terms',token=shared,method='GET',origin=nativeTermsStageOrigin)=>new Request(origin+path,{method,headers:{'x-dyad-native-terms-token':token}});
assert(access(request(),nativeTermsStageOrigin));
for(const invalid of [request('/api/v2/evergreen'),request('/api/v2/evergreen/native-terms?x=1'),request(undefined,'00'.repeat(32)),request(undefined,shared,'POST'),request(undefined,shared,'GET','https://stake-to-perk-preprod.vercel.app')])assert(!access(invalid,nativeTermsStageOrigin));
for(const invalid of [{VERCEL_ENV:'production'},{VERCEL_PROJECT_ID:nativePin.project},{VERCEL_GIT_COMMIT_REF:'main'},{DYAD_NATIVE_TERMS_ENABLED:'0'},{DYAD_PAY_WALLET_V3_PREVIEW_ORIGIN:'https://stake-to-perk-preprod.vercel.app'},{DYAD_EVERGREEN_SECRET:shared},{DYAD_PAY_WALLET_V3_PREVIEW_KEEPER_TOKEN:shared}])assert.equal(nativeTermsStageAccess({...args,env:{...env,...invalid}}),undefined);
assert.equal(nativeTermsStageAccess({...args,scope:{walletV3:{mode:'public'}}}),undefined);
assert.equal(nativeTermsStageAccess({...args,walletConfig:{mode:'preview',uiEnabled:false}}),undefined);
assert.equal(nativeTermsStageAccess({...args,origin:'https://stake-to-perk-preprod.vercel.app'}),undefined);
assert.equal(nativeTermsStageAccess({...args,knownTokens:[shared]}),undefined);
console.log('Native acceptance scope exact signer project production(testnet) + parent exact preview project/branch/origin/token; public/wrong env/path/secret deny PASS');

const prep={...env,DYAD_AUTOPAY_CATALOG_NAMESPACE:'12'.repeat(16),DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'0',DYAD_AUTOPAY_ENROLLMENT:'0',DYAD_PAY_WALLET_V3_UI:'1',DYAD_PAY_WALLET_V3_WRITES:'1'};
assert.equal(evergreenAutopayScope(prep,nativeTermsStageOrigin).walletV3.walletPreparationEnabled,false);
const active={...prep,DYAD_NATIVE_WALLET_PREPARATION_ENABLED:'1'};
assert.equal(evergreenAutopayScope(active,nativeTermsStageOrigin).walletV3.walletPreparationEnabled,true);
for(const invalid of [{VERCEL_PROJECT_ID:'wrong-project'},{DYAD_PAY_WALLET_V3_WRITES:'0'},{DYAD_PAY_WALLET_V3_UI:'0'},{DYAD_NATIVE_WALLET_PREPARATION_ENABLED:'0'},{VERCEL_GIT_COMMIT_REF:'main'},{VERCEL_ENV:'production'}]){
 assert.notEqual(evergreenAutopayScope({...active,...invalid},nativeTermsStageOrigin).walletV3?.walletPreparationEnabled,true);
}
assert.notEqual(evergreenAutopayScope(active,'https://stake-to-perk-preprod.vercel.app').walletV3?.walletPreparationEnabled,true);
console.log('Independent one-output wallet preparation requires exact isolated project/branch/origin, stage UI/writes, explicit default-off flag; public/other project denied PASS');
