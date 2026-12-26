#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
root="$PWD"
if [[ "${1:-}" != --assemble ]]; then
 aiken="$(command -v "${AIKEN:-aiken}")"
 "$aiken" --version | grep -F 'v1.1.24'
 mkdir -p .work/off-chain/{scripts,src} .work/blueprint
 cp -R ../on-chain .work/
 for d in ../off-chain google-src gate; do
  npm ci --prefix "$d" --ignore-scripts --no-audit --no-fund --prefer-offline
 done
 (cd .work/on-chain && "$aiken" build && cp plutus.json ../blueprint/)
fi
cp ../off-chain/package*.json .work/off-chain/
ln -sfn "$root/../off-chain/node_modules" .work/off-chain/node_modules
cp ../off-chain/scripts/bundle-blueprint.mjs .work/off-chain/scripts/
cp ../off-chain/src/{subscription,contract,settings}.ts .work/off-chain/src/
cp -R recovery/{creator-https,src,worker-beta} .work/off-chain/
es="$root/google-src/node_modules/.bin/esbuild"
mkdir -p public/google server dist .work/off-chain/dist/client
cp media/operation.mp4 media/preview.jpg public/
cp -R client/. .work/off-chain/dist/client/
cp core/scripts/* .work/off-chain/scripts/
cp checks/wallet-preparation.mjs .work/off-chain/wallet-preparation.mjs
node --input-type=commonjs -e 'const {plan,planPolicyId}=require("../deployments/preprod-subscription.json"); console.log("export const plan="+JSON.stringify(plan)+",planPolicyId="+JSON.stringify(planPolicyId)+";")' > .work/off-chain/scripts/example.mjs
(
 cd .work/off-chain
 node scripts/split-autopay-blueprint.mjs
 node scripts/bundle-blueprint.mjs ../blueprint/legacy.json
 [[ "$("$es" --version)" == 0.28.2 ]]
 "$es" creator-https/handler.ts --bundle --platform=node --target=es2022 --format=esm --minify --banner:js='import{createRequire}from"node:module";const require=createRequire(import.meta.url);' --outfile=scripts/creator-runtime.mjs
 "$es" worker-beta/handler.ts --bundle --platform=node --target=es2022 --format=esm --minify --banner:js='import{createRequire as dyadWalletRequire}from"node:module";const require=dyadWalletRequire(import.meta.url);' --outfile=scripts/wallet-beta-runtime.mjs
 sed -i 's/\["registered","deregistered"\].includes(h\[0\]?.status)/["registered","deregistered","not registered"].includes(h[0]?.status)/' scripts/creator-runtime.mjs
 python3 "$root/recovery/transforms.py"
 cat "$root/recovery/bridge.txt" >> scripts/creator-runtime.mjs
 NODE_PATH="$root/google-src/node_modules" "$es" scripts/merge-witness.mjs --bundle --platform=browser --target=es2022 --format=esm --inject:./scripts/browser-globals.mjs --minify --outfile=dist/client/parity/merge-witness.mjs
 sha256sum -c "$root/recovery/modules.sha256"
 NODE_PATH="$root/google-src/node_modules" "$es" scripts/autopay-assemble-guard.mjs --bundle --platform=browser --target=es2022 --format=esm --inject:./scripts/browser-globals.mjs --minify --outfile="$root/public/autopay-assemble-guard.mjs"
 NODE_PATH="$root/google-src/node_modules" "$es" scripts/pay-wallet-v3-guard.mjs --bundle --platform=browser --target=es2022 --format=esm --inject:./scripts/browser-globals.mjs --minify --outfile="$root/public/pay-wallet-v3-guard.mjs"
 NODE_PATH="$root/google-src/node_modules" "$es" scripts/wallet-preparation-browser.mjs --bundle --platform=browser --target=es2022 --format=esm --inject:./scripts/browser-globals.mjs --minify --outfile="$root/public/wallet-preparation-browser.mjs"
 node scripts/build.mjs
 NODE_PATH="$root/gate/node_modules:$root/google-src/node_modules:$root/../off-chain/node_modules" "$es" scripts/live-entry.mjs --bundle --platform=node --format=esm --target=es2022 --banner:js='import {createRequire as dyadBootstrapRequire} from "node:module";const require=dyadBootstrapRequire(import.meta.url);' --outfile="$root/dist/index.js"
)
cp google-src/src/native/pins.mjs public/native-wallet-pins.mjs
cp core/scripts/evergreen-policy.mjs extras/surface.css extras/native-wallet-bridge.mjs extras/native-wallet-handoff.mjs extras/wallet-controls.mjs extras/v2.* extras/slide-sign.mjs extras/v2-merchant.html extras/merchant.* extras/access-demo.* member-gate-package/member-gate.* public/
# Bundle the shared static V3 pin manifest into the frontend ledger verifier.
"$es" extras/v2.pay-wallet-ledger.mjs --bundle --platform=browser --target=es2022 --format=esm --external:/pay-wallet-v3-guard.mjs --outfile=public/v2.pay-wallet-ledger.mjs
node google-src/src/build.mjs .
node wallet-merge.mjs .
NODE_PATH="$root/gate/node_modules:$root/../off-chain/node_modules:$root/google-src/node_modules" "$es" gate/dyad-gate-release/runtime/handler.mjs --bundle --platform=node --format=esm --target=node24 --banner:js='import {createRequire} from "node:module";const require=createRequire(import.meta.url);' --outfile=server/member-gate.mjs
