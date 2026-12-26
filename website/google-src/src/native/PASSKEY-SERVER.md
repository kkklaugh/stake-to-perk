# Native Preprod passkey server (source-only candidate)

The isolated signer project remains scoped by its existing exact project,
HTTPS origin, stage flags and server-side OIDC session. Set
`DYAD_NATIVE_PASSKEYS_ENABLED=1` only after source review, additive
`passkey-schema.sql` transaction review, real PRF capability and same-wallet recovery
acceptance. This flag does not enable application signing. Preserve
`DYAD_NATIVE_SIGNING_ENABLED=0` until separately reviewed true independent-device
acceptance, and do not fund the test wallet in this phase. Native legacy
binding/backup routes remain unchanged for existing users.

## Cryptographic wire contract

Verified WebAuthn server uses pinned `@simplewebauthn/server@14.2.1` (Node 22+,
signer Node 24), exact RP ID `dyad-native-wallet-preprod.vercel.app`, origin
`https://dyad-native-wallet-preprod.vercel.app`, no cross-origin iframe
ceremonies, UP and UV required, ES256 or RS256 only, attestation `none`, one
random challenge and flow per stage consumed with live Google session/subject,
origin and expiry. User IDs are the existing 32-byte hashed Google subject.
The create/activate phases use distinct flow IDs. Assertions require the exact
credential and verify signed counter and immutable backup eligibility
(backup state is only informational, not independent-device proof).

The signer sends only normalized WebAuthn credential JSON:
- create: `id,rawId,type,response:{clientDataJSON,attestationObject},clientExtensionResults:{}`
- get: same outer keys; response `clientDataJSON,authenticatorData,signature`,
  optional `userHandle` exactly the subject (or null).

No PRF output is allowed in request JSON; reject any other extension result
or unrecognized field. Signed authenticator data can contain opaque
authenticator extension ciphertext, necessary for signature verification;
neither raw assertion nor attestation is persisted or logged. The WebAuthn
server has no plaintext PRF output, entropy or user wallet key. Server stores
only public key, credential ID, counter, salt, immutable owner/address and
validated authenticated encrypted v2 envelope.

1. GET `/api/native-wallet/passkeys`: `{enabled,credentials:[{id,prfSalt,address}]}`;
   disabled returns false, empty list. Existing `/session` returns `passkeysEnabled`.
2. POST `passkeys/register/start {}` -> `{flowId,options,prfSalt}`.
   Create passkey on device. Client requests PRF; server returns fixed random
   32-byte hex PRF input salt. Reject unsupported credential/provider locally.
3. POST `passkeys/register/credential {flowId,credential}` -> new
   `{flowId,options,prfSalt,credentialId,challenge}`. The registration is
   ephemeral; server verifies attestation, consumes initial flow, generates
   fresh get challenge for same credential. User verifies again, PRF used
   only locally to encrypt the 32-byte wallet entropy with AES-GCM.
4. POST `passkeys/register/finish {flowId,credential,address,envelope,proof}`.
   Client derives/decrypts exact address and signs `passkeyEnrollmentMessage`
   from shared protocol. Server separately verifies WebAuthn assertion and CIP8
   proof bound to session, address, credential, flow, challenge and ciphertext
   digest. Atomic DB transaction inserts same/new binding with encrypted
   credential; existing different address or duplicate/conflicting credential
   rolls back all. Maximum five credentials, no silent replacement. Multiple
   credentials encrypt same seed independently; an existing wallet owner must
   prove same address before adding a new credential.
5. POST `passkeys/unlock/start {id}` -> `{flowId,options,credentialId,prfSalt,challenge}`.
   POST `passkeys/unlock/finish {flowId,credential}` -> encrypted
   `{address,envelope,flowId,challenge,envelopeDigest}` only after verified get
   and counter CAS. New recovery proof challenge confirms decryption:
   POST `passkeys/unlock/prove {flowId,proof}` using shared
   `passkeyRecoveryMessage` -> `{address,verified:true}`.
   This verifies control of the exact wallet after retrieving a ciphertext, not
   a claim of different hardware or synchronization. Actual fresh device test
   still required. Backend cannot decide if user backed up or retained PRF.

The migration grants only scoped runtime select/insert and monotonic counter
updates, no credential delete, no change to existing binding or journal ACL,
RLS forced; no anon/authenticated/service_role table/schema access. Loss of all
PRF credentials still requires independently saved recovery or is unrecoverable,
even with valid Google identity. No server/provider key recovery mechanism.

## Local tests

`node src/native/passkey-server-test.mjs` exercises real synthetic ES256
WebAuthn registration/assertion signatures with actual CIP8 proof, new and
legacy enrollment, same-address addition, wrong session/subject/origin/UV/
credential/ciphertext, replay, counter conflict, and Google-only takeover
denied. `node src/native/check.mjs` includes this fixture.

`node src/native/passkey-sql-test.mjs <absolute local PGlite ESM entry>`
uses fresh in-memory PostgreSQL only: apply original native schema and additive
migration, inspect ACL/RLS, atomic rollback and owner/credential uniqueness,
one-use flow and counter CAS, revoked sessions and immutable ciphertext. No
online DB, no actual wallet data/funding or browser sync is asserted. Use only
fresh isolated Preprod test users for real iOS/Android/Windows provider
capability matrix; Chrome/Brave/Edge and WebKit PRF availability depends on
authenticator/provider/version. Actual same 32-byte output unlock on
distinct intended device is the release gate, not browser feature flags.

Primary implementation references: W3C WebAuthn Level 3
https://www.w3.org/TR/webauthn-3/ , upstream server
https://simplewebauthn.dev/docs/packages/server/ , release track
https://github.com/MasterKale/SimpleWebAuthn/releases .
