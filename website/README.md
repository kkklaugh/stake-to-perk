# Stake to Perk public site source · December 17, 2026

Source reconstruction for the manual deployment `dpl_j5yqvaV1Uo7N29JihCu5qHLZc26H`
at stake-to-perk-preprod.vercel.app. The deployment has no verified Git SHA.
This archive sits on top of main a20d0a31e9d42e7cb5277619d342c3ca20868e03.
The competition submission and the separate read-only review site are outside
this website snapshot. Git deployments are disabled for this archive branch.

## Build and verify locally

Use a disposable Linux checkout, Bash, Node 24, npm 11, Python 3, GNU tools
and Aiken v1.1.24 on PATH (or AIKEN set to an absolute executable path).
Keep the sibling contract, deployment and off-chain source directories.
Run without any credentials.

```sh
cd website
bash bootstrap.sh
node checks/archive.mjs
```

The build uses the three npm locks, Aiken lock and esbuild 0.28.2. The
creator and wallet handlers come from the first-party creator flow and
Typhon revisions. The recovery scripts replay historical source edits on
the version-pinned compiler output. The public example registry bridge
uses the verifier from that exact build. Changes to the compiler or contracts
can invalidate those edits. Check all three SHA-256 pins in recovery/modules.sha256
before updating dependencies. No generated contract or wallet bundle is tracked.

All 98 historical deployment input file hashes were checked against the Vercel
listing during recovery. Packed assets were unpacked to source or rebuilt.
The gate overlay was translated to source, including optional Typhon key ID
handling, the pinned invite and the private nonce store. Production store IDs
are now configuration. Outside production the statistics reader returns 503.
The offline check compares nine response bodies against the recorded public
hashes and checks unavailable configuration. It does not test live provider
login, ledger state, signing, storage, payments or hosted routing.

## Private configuration and excluded files

No environment files, credentials, wallet material, private invites, store IDs,
test records, installed packages, deployment archives or generated services
are included here. The landing markup preserves references to operation.mp4
and preview.jpg. Redistribution rights were not established. An authorized
operator can supply both separately in website/public after the build.
The original poster was a 960-pixel wide frame at four seconds.

Configuration names only, for an authorized operator in a separate environment:

- VERCEL_ENV and the Vercel host names select the allowed origin.
- DYAD_GOOGLE_PROJECT_ID selects the UTXOS project. The provider must allow the origin.
- DYAD_BETA_PREVIEW_SECRET protects Preprod member transaction previews.
- DYAD_GATE_PUBLIC_INVITE, DYAD_GATE_PUBLIC_SECRET, DYAD_GATE_PUBLIC_STATE_PATH
  and DYAD_GATE_PUBLIC_STORE_ID configure the production gate. The expected
  store must match BLOB_STORE_ID. Access requires private Blob and Vercel OIDC.
  Use a dedicated store, a 32-byte hex secret and a verified invite JSON.
- Preview uses DYAD_GATE_PREVIEW_INVITE, DYAD_GATE_SECRET,
  DYAD_GATE_BLOB_STATE_PATH and DYAD_GATE_PREVIEW_STORE_ID with separate
  nonce state. Never reuse production data in a test.
- DYAD_STATS_SIGNING_KEY belongs only to the authorized production statistics
  writer. This repository does not contain the external statistics database.

Do not use real funds. The site targets Cardano Preprod.

## Shared Git build

The repository root and website root both run git-build.sh with the sibling
directories available. The script verifies the Linux x86-64 Aiken 1.1.24
release checksum before extraction. The archive checks run offline. The
ignored build command skips the specific no-release sync subject and fails
closed when Git metadata is unavailable. Other commit subjects can deploy.

The production handler is preserved in runtime/production.mjs. The Git Preview
entry requires DYAD_GOOGLE_PREVIEW_PROJECT_ID and DYAD_ISOLATED_BETA_SECRET
instead of production credentials. Use only an isolated preview gate with
the separate invite, secret, private OIDC store and preview nonce path above.
Keep production variables scoped to Production. The statistics adapter is
disabled outside Production. No credential values are part of this build.

## V2 shared directory

An isolated private Blob store for this Preview branch is required. Link it
for Preview OIDC access only, separate from the public and preview gate stores.
Initialize its `dyad-directory-preview/catalog-v1.json` object with
`{"version":1,"entries":[],"consumed":[]}`. Configure Preview variables for the
V2 branch only: `DYAD_DIRECTORY_PREVIEW_BRANCH` (the Git branch),
`DYAD_DIRECTORY_PREVIEW_STORE_ID` (the dedicated store), and
`DYAD_DIRECTORY_PREVIEW_SECRET` (32 random bytes, hex encoded). Do not set a
general-purpose Blob read-write token. Existing gate variables are separate.

A wallet signs a short-lived challenge for the chosen policy, origin, network
and action. The publication verifier checks the chain and the publishing
payment credential. The directory commits the challenge consumption and update
in a single conditional write against the ETag. An unlisting uses the owner
from the previously verified entry, so it can still proceed during a chain
read outage. The catalog retains only the verified summary and its owner key.
The anonymous response omits the owner, invitation, and any private plans.
The preview returns unavailable when its isolated store is unconfigured.

Run `node website/checks/directory.mjs` for the isolated disk-backed test.
