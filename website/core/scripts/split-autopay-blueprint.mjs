import {readFileSync,writeFileSync} from 'node:fs';

const file = name => new URL('../../blueprint/'+name,import.meta.url);
const blueprint = JSON.parse(readFileSync(file('plutus.json'),'utf8'));
const isAutopay = v => v.title.startsWith('pay_autopay.');
const autopay = blueprint.validators.filter(isAutopay);
const mint = autopay.find(v=>v.title==='pay_autopay.pay_autopay.mint');
const spend = autopay.find(v=>v.title==='pay_autopay.pay_autopay.spend');
if (!mint || !spend || mint.compiledCode!==spend.compiledCode) throw Error('Invalid Pay autopay blueprint');
const validators=blueprint.validators.filter(v=>!isAutopay(v));
const needed=new Set();
function visit(value) {
  if (!value || typeof value!=='object') return;
  const prefix='#/definitions/';
  if (typeof value.$ref==='string' && value.$ref.startsWith(prefix)) {
    const key=decodeURIComponent(value.$ref.slice(prefix.length)).replaceAll('~1','/').replaceAll('~0','~');
    if (!Object.hasOwn(blueprint.definitions,key)) throw Error('Missing blueprint definition');
    if (!needed.has(key)) {
      needed.add(key);
      visit(blueprint.definitions[key]);
    }
  }
  for (const part of Object.values(value)) visit(part);
}
visit(validators);
const definitions=Object.fromEntries(Object.entries(blueprint.definitions).filter(([key])=>needed.has(key)));
writeFileSync(file('legacy.json'),JSON.stringify({...blueprint,validators,definitions}));
writeFileSync(new URL('./autopay-blueprint.mjs',import.meta.url),
  'export const autopayCode='+JSON.stringify(mint.compiledCode)+';\n');
