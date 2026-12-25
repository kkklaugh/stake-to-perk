#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
test -f ../off-chain/package-lock.json && test -f ../on-chain/aiken.lock || { echo 'Sibling source directories unavailable'; exit 1; }
mkdir -p .work/tools
archive=aiken-x86_64-unknown-linux-musl.tar.gz
curl -fLsS --retry 2 --max-time 90 "https://github.com/aiken-lang/aiken/releases/download/v1.1.24/$archive" -o ".work/tools/$archive"
echo "c378acccdaf9533f3375ea623c948d3dcb21f7e8c5ecbb741162c53653470b13  .work/tools/$archive" | sha256sum -c -
tar -xzf ".work/tools/$archive" -C .work/tools aiken-x86_64-unknown-linux-musl/aiken
export AIKEN="$PWD/.work/tools/aiken-x86_64-unknown-linux-musl/aiken"
bash bootstrap.sh
node checks/archive.mjs

node checks/hosted-sign-data.mjs
node checks/google-wallet-scope.mjs

node checks/partner-api.mjs
node checks/evergreen-pay.mjs

node checks/autopay-scope.mjs
node checks/autopay-keeper.mjs
node checks/autopay-health.mjs

node --experimental-transform-types checks/autopay-member-fee.mjs

node checks/v2-member-fee.mjs
node checks/v3-pay-wallet-ui.mjs
node checks/v3-pay-wallet-actions.mjs
node checks/v3-pay-wallet-ledger.mjs

node --experimental-transform-types checks/pay-wallet-v3.mjs
node --experimental-transform-types checks/pay-wallet-v3-adversarial.mjs
node --experimental-transform-types checks/pay-wallet-v3-recovery.mjs
