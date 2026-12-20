#!/usr/bin/env bash
set -euo pipefail
[[ "${VERCEL_ENV:-}" == preview && "${VERCEL_GIT_COMMIT_REF:-}" == 'preview/stp-git-8fce272-4d91' ]] || exit 1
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
