import {readFileSync,writeFileSync} from 'node:fs';
import {updateHomeAssets} from './home-assets.mjs';

const file='dist/index.js';
const bundle=readFileSync(file,'utf8');
const marker=/^var ASSETS = (.*);$/m;
const layer=marker.exec(bundle);
if(!layer)throw Error('Missing deployed Dyad assets');
const assets=JSON.parse(layer[1]);
updateHomeAssets(assets);
writeFileSync(file,bundle.replace(marker,()=> 'var ASSETS = '+JSON.stringify(assets)+';'));
