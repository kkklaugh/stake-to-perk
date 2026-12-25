import assert from 'node:assert/strict';
import {readFile,mkdir,access} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {POST as rootHandler} from '../../api/catalog-migrate-private.mjs';
import {POST as websiteHandler} from '../api/catalog-migrate-private.mjs';
const parse=async url=>JSON.parse(await readFile(new URL(url,import.meta.url),'utf8'));
const root=await parse('../../vercel.json'),website=await parse('../vercel.json');
const trigger={experimentalTriggers:[{type:'schedule/v1beta'}],maxDuration:120};
const schedule={'dyad-catalog-migrate-once':{schedule:'*/15 * * * *',function:'api/catalog-migrate-private'}};
for(const c of [root,website]){
 assert.deepEqual(c.functions['api/catalog-migrate-private.mjs'],trigger);
 assert.deepEqual(c.schedules,schedule);
 assert.deepEqual(c.routes[0],{src:'/api/catalog-migrate-private(?:/.*)?',status:404});
 assert.equal(c.git.deploymentEnabled['review/member-fee-freeze-esm-schedule-20261226'],false);
}
assert.equal(root.buildCommand,'bash website/git-build.sh');assert.equal(root.outputDirectory,'website/public');
assert.equal(rootHandler,websiteHandler);
for(const escaped of ['../../api/catalog-migrate-private.ts','../api/catalog-migrate-private.ts'])await assert.rejects(access(new URL(escaped,import.meta.url)));
assert.match(await readFile(new URL('../../api/catalog-migrate-private.mjs',import.meta.url),'utf8'),/^export \{POST\} from .*\.mjs/);
assert.match(await readFile(new URL('../../api/dyad.mjs',import.meta.url),'utf8'),/^export \{default\} from .*\.mjs/);
const fake=()=>new Request('https://stake-to-perk-preprod.vercel.app/api/catalog-migrate-private',{method:'POST',body:'{}'});
assert.equal((await rootHandler(fake())).status,400);
const require=createRequire(new URL('../google-src/package.json',import.meta.url));
const {build,version}=require('esbuild');assert.equal(version,'0.28.2');
const dir=new URL('../.work/',import.meta.url);await mkdir(dir,{recursive:true});
const out=new URL('root-private-migration-check.mjs',dir);
await build({entryPoints:[fileURLToPath(new URL('../../api/catalog-migrate-private.mjs',import.meta.url))],
 outfile:fileURLToPath(out),bundle:true,platform:'node',target:'node24',format:'esm',
 banner:{js:'import {createRequire as migrationBundleRequire} from "node:module";const require=migrationBundleRequire(import.meta.url);'},logLevel:'silent'});
const bundled=await import(out.href);
assert.equal(typeof bundled.POST,'function');assert.equal((await bundled.POST(fake())).status,400);
console.log('Effective root and nested private schedule configuration, shared handler import/bundle, and direct HTTP denial passed.');
