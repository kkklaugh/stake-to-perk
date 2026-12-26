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
node checks/native-handoff-parent.mjs

node checks/autopay-scope.mjs
node checks/pay-wallet-v3-public-scope.mjs
node checks/autopay-keeper.mjs
node checks/autopay-health.mjs

node --experimental-transform-types checks/autopay-member-fee.mjs

node checks/v2-member-fee.mjs
node checks/autopay-funding.mjs
node checks/wallet-preparation-api.mjs
node checks/wallet-preparation-ledger.mjs
node checks/wallet-preparation-ui.mjs
node --experimental-transform-types .work/off-chain/wallet-preparation.mjs
node checks/v3-pay-wallet-ui.mjs
node checks/v3-pay-wallet-actions.mjs
node checks/v3-pay-wallet-ledger.mjs
node checks/parent-chain-read.mjs
node checks/native-bootstrap-probe.mjs
node checks/native-bootstrap-preview-wrapper.mjs

node --experimental-transform-types checks/pay-wallet-v3.mjs
node --experimental-transform-types checks/pay-wallet-v3-adversarial.mjs
node checks/native-manual-owner-transport.mjs
node --experimental-transform-types checks/pay-wallet-v3-recovery.mjs

node --experimental-transform-types checks/pay-wallet-v3-acceptance.mjs
node --experimental-transform-types checks/pay-wallet-v3-journal.mjs
node checks/pay-wallet-v3-library-archive.mjs
node checks/pay-wallet-v3-public-archive.mjs
node checks/pay-wallet-v3-public-postgres.mjs
node --experimental-transform-types checks/pay-wallet-v3-public-recurring.mjs

# Native Google wallet is isolated Preprod acceptance only; keep its independent signer fixtures
# and browser artifact compiling with every reviewed unified build.
(cd google-src && node src/native/check.mjs && node src/native/build.mjs)
