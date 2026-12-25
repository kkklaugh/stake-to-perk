import assert from 'node:assert/strict';
import {memberFeePreviewOrigin,evergreenAutopayScope as scope,canonicalPreprod,legacyCatalogPath,normalPeriodMs,testPeriodMs,requireMonthlyCatalog,canOpenWithHeartbeat,freezeReadOnlyRequest} from '../core/scripts/autopay-scope.mjs';
const ns='d'.repeat(32),old=legacyCatalogPath,stageOrigin='https://stage-fixture.vercel.app';
const preview={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'staging'};
const isolated={...preview,DYAD_AUTOPAY_CATALOG_NAMESPACE:ns};
const enabled={...isolated,DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'1'};
assert.equal(scope(preview,stageOrigin).path,old);
assert.equal(scope(isolated,stageOrigin).path,'dyad-evergreen-autopay-staging/'+ns+'/catalog-v1.json');
assert.equal(scope(enabled,stageOrigin).periodMs,testPeriodMs);
assert.equal(scope(enabled,canonicalPreprod).allowed,false);
for(const bad of [{...preview,DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_TEST_PERIOD:'1'},
 {...enabled,VERCEL_ENV:'production'}, {...enabled,VERCEL_GIT_COMMIT_REF:'other-preview'},
 {...enabled,DYAD_AUTOPAY_CATALOG_NAMESPACE:'../bad'}, {...enabled,DYAD_AUTOPAY_TEST_PERIOD:'0'}])assert.equal(scope(bad,stageOrigin).allowed,false);
const normalStage={...enabled,VERCEL_GIT_COMMIT_REF:'staging-normal',DYAD_AUTOPAY_TEST_PERIOD:'0',
 DYAD_AUTOPAY_NORMAL_PREVIEW_ORIGIN:'https://normal-fixture.vercel.app',DYAD_AUTOPAY_ENROLLMENT:'1'};
const normal=scope(normalStage,normalStage.DYAD_AUTOPAY_NORMAL_PREVIEW_ORIGIN);
assert.equal(normal.periodMs,normalPeriodMs);assert.equal(normal.enrollment,true);
assert.notEqual(normal.path,scope(enabled,stageOrigin).path);assert.notEqual(normal.path,old);
assert.equal(scope(normalStage,stageOrigin).allowed,false);
assert.equal(scope({...normalStage,DYAD_AUTOPAY_TEST_PERIOD:'1'},normalStage.DYAD_AUTOPAY_NORMAL_PREVIEW_ORIGIN).allowed,false);
const feeStage={...normalStage,VERCEL_GIT_COMMIT_REF:'staging-member-fee',DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_ORIGIN:memberFeePreviewOrigin};
const fee=scope(feeStage,memberFeePreviewOrigin);
assert.equal(fee.memberFee,true);assert.equal(fee.periodMs,normalPeriodMs);assert.equal(fee.enrollment,true);
assert.notEqual(fee.path,normal.path);assert.equal(scope(feeStage,normalStage.DYAD_AUTOPAY_NORMAL_PREVIEW_ORIGIN).allowed,false);
assert.equal(scope({...feeStage,DYAD_AUTOPAY_MEMBER_FEE_PREVIEW_ORIGIN:stageOrigin},stageOrigin).allowed,false);
assert.equal(scope({...feeStage,DYAD_AUTOPAY_TEST_PERIOD:'1'},memberFeePreviewOrigin).allowed,false);
const prod={VERCEL_ENV:'production',VERCEL_GIT_COMMIT_REF:'main'};
assert.equal(scope(prod,canonicalPreprod).allowed,false);
const freeze=scope({...prod,DYAD_AUTOPAY_RELEASE_MODE:'freeze'},canonicalPreprod);
assert.equal(freeze.path,old);assert.equal(freeze.readOnly,true);assert.equal(freeze.enabled,false);
assert.equal(freezeReadOnlyRequest(new Request(canonicalPreprod+'/api/v2/evergreen')),true);
assert.equal(freezeReadOnlyRequest(new Request(canonicalPreprod+'/api/v2/evergreen/positions',{method:'POST'})),true);
assert.equal(freezeReadOnlyRequest(new Request(canonicalPreprod+'/api/v2/evergreen/prove',{method:'POST'})),false);
assert.equal(freezeReadOnlyRequest(new Request(canonicalPreprod+'/api/v2/evergreen/assemble',{method:'POST'})),false);
assert.equal(freezeReadOnlyRequest(new Request(canonicalPreprod+'/api/v2/autopay/open-quote',{method:'POST'})),false);
const monthlyEnv={...prod,DYAD_AUTOPAY_RELEASE_MODE:'monthly',DYAD_AUTOPAY_ENABLED:'1',DYAD_AUTOPAY_CATALOG_NAMESPACE:ns};
const monthly=scope(monthlyEnv,canonicalPreprod);
assert.equal(monthly.enabled,true);assert.equal(monthly.periodMs,normalPeriodMs);assert.equal(monthly.enrollment,false);
assert.notEqual(monthly.path,old);assert.notEqual(monthly.path,normal.path);assert.notEqual(monthly.path,scope(enabled,stageOrigin).path);
for(const [bad,origin] of [[monthlyEnv,stageOrigin],[monthlyEnv,undefined],[{...monthlyEnv,VERCEL_GIT_COMMIT_REF:'staging'},canonicalPreprod],
 [{...monthlyEnv,DYAD_AUTOPAY_TEST_PERIOD:'1'},canonicalPreprod],[{...monthlyEnv,DYAD_AUTOPAY_CATALOG_NAMESPACE:undefined},canonicalPreprod],
 [{...monthlyEnv,DYAD_AUTOPAY_ENABLED:'0'},canonicalPreprod]])assert.equal(scope(bad,origin).allowed,false);
const marker={version:1,network:'preprod',namespace:ns,periodMs:normalPeriodMs,sourcePath:old,sourceSha256:'a'.repeat(64),sourceETag:'"fixture-original-strong-etag"'};
const migrated={releaseMigration:marker,shops:[],consumed:[],joins:[]};
assert.equal(requireMonthlyCatalog(migrated,monthly),migrated);
assert.equal(requireMonthlyCatalog({...migrated,releaseMigration:{...marker,sourceETag:'bare-storage-tag'}},monthly).releaseMigration.sourceETag,'bare-storage-tag');
for(const sourceETag of [undefined,null,'','W/"weak"','"bad\"tag"','"multi","list"','with space','line\nfeed','a'.repeat(257)]) {
 assert.throws(()=>requireMonthlyCatalog({...migrated,releaseMigration:{...marker,sourceETag}},monthly),/monthly-catalog-marker/);
}
const oldMarker={...marker};delete oldMarker.sourceETag;
assert.equal(requireMonthlyCatalog({...migrated,releaseMigration:oldMarker},{...monthly,memberFee:false}).releaseMigration,oldMarker);
assert.equal(requireMonthlyCatalog({},fee).releaseMigration,undefined);
assert.equal(requireMonthlyCatalog({},freeze).releaseMigration,undefined);
assert.throws(()=>requireMonthlyCatalog({},monthly),/monthly-catalog-marker/);
assert.throws(()=>requireMonthlyCatalog({...migrated,autopayVaults:[{periodMs:testPeriodMs}]},monthly),/monthly-catalog-marker/);
assert.throws(()=>requireMonthlyCatalog({...migrated,releaseMigration:{...marker,namespace:'e'.repeat(32)}},monthly),/monthly-catalog-marker/);
const keeperPayment='c'.repeat(56);
const now=Date.now(),terms={policy:'a'.repeat(56),periodMs:normalPeriodMs};
const heartbeat={version:1,network:'preprod',periodMs:normalPeriodMs,policy:terms.policy,observedAt:now-10_000,submitUntil:now+86_400_000,funded:true,healthy:true,submitEnabled:true,feeBudgetReady:true,keeperPayment,namespace:ns,journalNamespace:'d'.repeat(32),fence:1};
const open=scope({...monthlyEnv,DYAD_AUTOPAY_ENROLLMENT:'1'},canonicalPreprod);
assert.equal(canOpenWithHeartbeat(heartbeat,monthly,terms,now,keeperPayment),false);
assert.equal(canOpenWithHeartbeat(heartbeat,open,terms,now,keeperPayment),true);
for(const bad of [null,{...heartbeat,observedAt:now+1},{...heartbeat,observedAt:now-46*60_000},
 {...heartbeat,submitUntil:now+60_000},{...heartbeat,funded:false},{...heartbeat,healthy:false},{...heartbeat,submitEnabled:false},
 {...heartbeat,namespace:'f'.repeat(32)},{...heartbeat,fence:0},{...heartbeat,feeBudgetReady:false},{...heartbeat,keeperPayment:'d'.repeat(56)},{...heartbeat,policy:'b'.repeat(56)},{...heartbeat,periodMs:testPeriodMs}])assert.equal(canOpenWithHeartbeat(bad,open,terms,now,keeperPayment),false);
assert.equal(canOpenWithHeartbeat(heartbeat,open,terms,now),false);
const maintenance=scope({...monthlyEnv,DYAD_AUTOPAY_RELEASE_MODE:'maintenance',DYAD_AUTOPAY_ENROLLMENT:'1'},canonicalPreprod);
assert.equal(maintenance.path,monthly.path);assert.equal(maintenance.enabled,true);assert.equal(maintenance.enrollment,false);
console.log('Public scope: separate staging/normal/monthly, canonical-only, freeze, fail-closed migration marker, health gated enrollment passed');
