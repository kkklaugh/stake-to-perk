#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test -f ../off-chain/package-lock.json
test -f ../on-chain/aiken.lock
# Framework Other expects a static output directory; expose only this harmless file.
test -f public/robots.txt
test "$(find public -mindepth 1 -maxdepth 1 -print)" = public/robots.txt
test ! -L public/robots.txt
mkdir -p generated ../website/.work/tools ../website/.work/off-chain/scripts ../website/.work/off-chain/worker-beta ../website/.work/blueprint
archive=aiken-x86_64-unknown-linux-musl.tar.gz
curl -fLsS --retry 2 --max-time 90 "https://github.com/aiken-lang/aiken/releases/download/v1.1.24/$archive" -o "../website/.work/tools/$archive"
echo "c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13  ../website/.work/tools/$archive" | sha256sum -c -
tar -xzf "../website/.work/tools/$archive" -C ../website/.work/tools aiken-x86_64-unknown-linux-musl/aiken
aiken="$(realpath ../website/.work/tools/aiken-x86_64-unknown-linux-musl/aiken)"
"$aiken" --version | grep -F v1.1.24
cp -R ../on-chain ../website/.work/
(cd ../website/.work/on-chain && "$aiken" build && cp plutus.json ../blueprint/)
cp ../website/core/scripts/{autopay-chain,evergreen-policy,split-autopay-blueprint}.mjs ../website/.work/off-chain/scripts/
cp ../website/recovery/worker-beta/unsigned-preprod.ts ../website/.work/off-chain/worker-beta/
node ../website/.work/off-chain/scripts/split-autopay-blueprint.mjs
npm ci --prefix ../off-chain --ignore-scripts --no-audit --no-fund --prefer-offline
ln -sfn "$(realpath ../off-chain/node_modules)" ../website/.work/off-chain/node_modules
# Keep CLI source unchanged: the separate deploy uses static imports for self-contained function tracing.
sed -e '/^import {createRequire}/d' -e '/^const require=createRequire/d' -e "s/^const {cst,TxBuilder}=require('@meshsdk\/core');/import {cst,TxBuilder} from '@meshsdk\/core';/" -e "s/^const {blake2b}=require('@noble\/hashes\/blake2b');/import {blake2b} from '@noble\/hashes\/blake2b';/" ../website/keeper/preprod.mjs > ../website/keeper/.worker-build.mjs
trap 'rm -f ../website/keeper/.worker-build.mjs' EXIT
NODE_PATH="$(realpath ../off-chain/node_modules)" ./node_modules/.bin/esbuild ../website/keeper/.worker-build.mjs --bundle --platform=node --target=node24 --format=esm --banner:js='import {createRequire} from "node:module";const require=createRequire(import.meta.url);' --outfile=generated/ledger.mjs

# Fail the build on function TypeScript errors before Vercel packages it.
./node_modules/.bin/tsc --noEmit --pretty false
