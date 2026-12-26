# Narrow no-money OIDC bootstrap on exact 58ba nofund source

Default OFF. Only two new proof-only routes: signer `/api/probe/run` and
parent `/api/v2/evergreen/native-transport-probe`. Existing signer wallet
HTML/CSS/JS, Google/OIDC/Passkey/recovery APIs and UI, all existing parent
route handlers and behavior, contract/keeper code, and dependency lockfiles
are unchanged. No funded receipt/manifest/DB code is mixed into this branch.
The probe result's `transactionsEnabled:false` describes the new probe and
native monetary acceptance gates only; it is **not** a claim all old V2
legacy routes are disabled. Existing native read-only message signing and
stage UI/terms may be enabled, and are not money movement.

Both source pins null, exact project/ref/origin and dedicated flag required.
Signer first reviewed pin sets source version
`dyad-native-proof-bootstrap-integrated-v1`, exact fixed approved parent
origin, not its own deployment ID. Parent later reviewed pin binds exact
actual signer immutable deployment ID + Vercel team ID/slug and signer
project slug; actual parent runtime deployment ID/commit/ref/origin/flags
are HMAC-authenticated and compared out-of-band with Vercel metadata. No
circular self-ID pin or monetary release authorization.

Use the existing signer Production project to satisfy the approved
Production-to-Preview Trusted Sources scope. Vercel officially documents
`vercel --prod --skip-domain` for staged Production (https://vercel.com/docs/deployments/promoting-a-deployment#staging-and-promoting-a-production-deployment);
the generated production alias can nevertheless move to the latest staged
deployment. Therefore proof source retains exact existing wallet UI/native
API; verify current aliases and use actual immutable deployment URL for
the probe, never promote a proof-only standalone package or change domain
routing. Existing protected parent Preview stage branch also keeps all old
routes unchanged. No public Dyad main project deployment.

Dedicated scope only: `DYAD_NATIVE_BOOTSTRAP_PROBE_ENABLED=1` and independent
32-byte hex `DYAD_NATIVE_BOOTSTRAP_PROBE_SECRET` (same key peers), distinct
signer-only `DYAD_NATIVE_BOOTSTRAP_TRIGGER_SECRET`. Never reuse any other
configured key, include secrets in source/log or return them to the browser.
Monetary/execute/enrollment/charge flags must be absent/0; any new money
flag set rejects probe. Existing UI/terms and read-only message signing
are untouched. Signer caller only accepts a server POST to its own exact
immutable `VERCEL_URL/api/probe/run`, with `{challenge,issuedAt}` and
`x-dyad-bootstrap-trigger-mac` HMAC from makeBootstrapTrigger. No browser
cookie/origin, arbitrary URL, auth user/DB/wallet data, signature or tx.

Signer obtains raw Trusted Sources token (default OIDC) and distinct custom
audience token only for exact parent probe path. Parent independently verifies
Vercel RSA/JWKS claims, exact signer deployment/project/team/env/audience,
nonce and HMAC. Read-only result includes actual parent deployment/commit/ref
and both actual monetary flag sets (all 0), plus signer read-only message
signing as separate boolean. Root verifies out-of-band metadata. A local
bounded nonce set prevents same-instance duplicate probe, 15s request window;
cross-instance replay has zero persistent or monetary side effect. No call
unless explicit approved isolated test. No release/source pin, keys or env
changes have been made by this commit.
