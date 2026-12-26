# Dyad Google + Passkey (isolated Cardano Preprod candidate)

## Product behavior
Google OAuth still verifies the account identity. The preferred user pathway
is a locally generated standard Cardano CIP-1852/Icarus wallet protected by
an ordinary platform passkey (Face ID, fingerprint or the OS/provider PIN).
There is no Dyad password or required displayed recovery phrase in the new
normal flow. First enrollment explicitly creates a passkey, then verifies it
with an actual assertion and a local PRF result; this can require two OS
prompts. Returning users authenticate with the same registered credential.
Optional emergency recovery export is an explicit advanced step, after
fresh passkey verification. It never appears automatically or in server logs.

An existing v1 bound wallet may migrate only by explicitly unlocking its
original encrypted backup or providing its existing recovery words once.
The exact wallet address and old encrypted backup are preserved. Adding a
backup passkey requires another verified passkey or the original actual
wallet key; Google identity alone cannot enroll a replacement. A lost
passkey or failed decryption never generates a different wallet for an
already-bound identity, even if Google login succeeds.

## Cryptographic boundaries
- The browser's WebAuthn credential creation and assertion are verified by
  pinned SimpleWebAuthn server 14.2.1 at the exact Preprod signer RP ID and
  HTTPS origin, with user presence/verification, opaque Google subject,
  one-time expiring session-bound flow, canonical response shape, credential
  identity and counter validation. No raw client extension result is sent;
  only the explicit signed standard response fields leave the browser.
- The browser generates 256 random bits; Cardano keys derive from that exact
  entropy via the same pinned derivation as the existing v1 wallet. A PRF
  evaluates a fixed independent random salt for each credential, not the
  changing WebAuthn challenge. HKDF-SHA256 derives one AES-256-GCM key per
  credential/envelope with a separate random HKDF salt and immutable AAD
  (version, subject, complete address, credential ID, exact RP ID, salts,
  nonce). This directly wraps the 32-byte entropy, which avoids an extra DEK
  layer for the very small payload. Every additional credential independently
  encrypts the same original entropy, never a different wallet.
- The private database stores only credential public metadata, fixed PRF
  input salt, authenticated encrypted entropy and ephemeral one-use flow
  data. A signed block of Cardano wallet-owner proof pins the exact session,
  origin, credential, challenge, address and encrypted-envelope digest.
  First binding and credential insertion are atomic; existing addresses
  are immutable. The recovery ceremony requires verified assertion,
  successful local decrypt/derive of the exact bound address, and a fresh
  owner proof before use. There is no PRF output, wallet entropy, mnemonic,
  password or private key in the API body, session or database.
- The browser keeps only a temporary copy of PRF/entropy while encrypting or
  unlocking. Explicit lock, expiry, pagehide and account change invalidate
  signer generation and best-effort zeroize owned buffers. No plaintext
  wallet material goes to localStorage. Browser code/hosting/device integrity
  is still a trust boundary; compromised served JavaScript or malicious
  browser extensions can compromise a web wallet.
- The WebAuthn RP ID is pinned to this exact Preprod signer domain; a future
  Mainnet domain is a separate reviewed migration/re-enrollment decision, not
  an implicit transfer of existing passkeys.

## Feature gates and safe rollout
The new additive schema must be independently reviewed and verified with a
rollback-only managed database trial. No deployment or schema write is part of
this candidate. Signer feature flags:
- `DYAD_NATIVE_ENABLED` enables only the independent test signer runtime.
- `DYAD_NATIVE_PASSKEYS_ENABLED=1` enables passwordless enrollment/recovery
  only at the reviewed exact Preprod signer. It is default-off.
- `DYAD_NATIVE_SIGNING_ENABLED` remains absent/0 throughout identity and
  recovery testing. No storefront RPC, application message signing,
  transaction witness, reservation/attempt or merchant terms may be issued
  during this stage. User-owned first binding/recovery proof is allowed.
No test funds until actual independent device recovery is verified by the
owner and an additional reviewed transaction-stage decision has been made.
This no-fund acceptance candidate intentionally does not revoke/rotate existing
credentials; before funded beta, add separately reviewed owner-authorized
revocation with fresh UV + exact wallet proof, CAS, immutable audit and at
least one independently verified recovery route, plus active handle invalidation.
Parent staging terms/preparation/owner writes/charges remain off.

## Capability and recovery matrix
Browser support for WebAuthn/passkeys is not sufficient evidence for PRF.
The credential provider and OS must return an actual 32-byte PRF result on
assertion for the original registered credential. The same fixed PRF input
must produce the same decryption key after device/profile recovery.
`PublicKeyCredential.getClientCapabilities()` (if available) is only
preflight information; a reported extension cannot substitute for an actual
successful assertion. WebAuthn backup eligibility/state does not prove
specific independent-device synchronization.

Test after separate approval on actual owner devices (never disclose any
PRF output, recovery phrase, password, Google token or wallet private key):
1. Windows Chrome and Brave/Edge: select the credential provider explicitly
   (Google Password Manager vs device-bound Windows Hello), create passkey,
   verify PRF, lock/reopen, same address. Do not assume a device-only Windows
   credential will sync or that Brave/Edge offers the same provider as Chrome.
2. iPhone Safari 18+ iCloud Keychain/Passwords, and Chrome with the provider
   the owner actually chooses: actual PRF and fresh app session recovery.
3. Android Chrome, Google Password Manager or selected Credential Manager
   provider; check actual PRF result under that provider.
4. Cross-device: sign into the same Google account, use the same synchronized
   passkey provider/account or an explicitly added independent backup passkey,
   fetch ciphertext, restore the exact Cardano address. Verify fresh browser
   profile/incognito with no Dyad local storage. Cross-device QR/hybrid
   authentication must also actually yield PRF; do not infer this from
   WebAuthn login success.
5. Wrong Google subject, unrelated passkey, missing PRF, device change without
   synchronized credential, corrupted ciphertext, session switch/replay,
   deleted credential: fail closed; never issue an alternate wallet.
6. Test restoring the existing v1 test account to its original address using
   original backup once, then repeat cross-device test after migration.
7. Add a second tested independent recovery passkey or optionally export
   an offline emergency recovery phrase. Distinct credential IDs alone are
   not proof of independent backups. Losing all usable passkeys and recovery
   material cannot be fixed by Google OAuth alone.

Platform passkeys can sync using Google Password Manager or iCloud Keychain,
but provider/account recovery is separate from Google federated login and
can require the platform's own PIN. Literal Google-only access from any new
device without user-controlled recovery secret or passkey is incompatible
with a strictly user-controlled recovery model.

Primary documentation:
- W3C WebAuthn Level 3 PRF and credential backup: https://www.w3.org/TR/webauthn-3/
- Google Password Manager sync/recovery: https://developer.chrome.com/blog/passkeys-gpm-desktop
- Cross-platform GPM passkeys (including iOS): https://developer.chrome.com/blog/io25-web-identity
- Conditional create requires saved password; federation alone not eligible:
  https://developer.chrome.com/docs/identity/webauthn-conditional-create
- Safari 18 PRF: https://webkit.org/blog/15865/webkit-features-in-safari-18-0/
- Firefox 139 PRF desktop: https://developer.mozilla.org/en-US/docs/Mozilla/Firefox/Releases/139

## Test-only artifacts
`passkey-probe-client.mjs` / `passkey-probe-fixture.mjs` /
`passkey-probe-test.mjs` are local synthetic virtual-authenticator capability
tests. They are not imported by the production signer build, not public
routes, and never contain real identity, funds or keys. Output only
boolean results. `passkey-browser-fixture.mjs` / `passkey-browser-test.mjs`
exercise actual browser+server passkey flow using a local TLS fixture and
synthetic identity; the fixture-only RP/origin are not production config.
These prove cryptographic/browser mechanics, not real account/provider sync.

## Separate recovery-management candidate (not activated)

A managed passkey wallet needs two distinct, active credentials that each have
completed a fresh verified WebAuthn assertion, successful local decryption and
exact same-address wallet-owner proof. Merely registering a second passkey,
reading its metadata, or repeating the original credential is not sufficient.
Two credential IDs still cannot prove independent provider backups; actual
device/provider recovery remains a separate acceptance requirement. Optional
offline recovery export is available but never counts as a second verified
credential automatically. The no-fund V2 passkey candidate does not change.

Recovery management stays default-off under a separate signer flag; no new
parent or public flags. When eventually tested, the wallet continuously checks
the live server-side verification for this exact credential and proof version,
expires the proof after 120 seconds and invalidates the handle on revocation,
account switch or verification change. The server gates reservation/attempt
and merchant terms using the same fresh recovery checks and an atomic
subject-level authorization lock. Pending journal records are never removed
by credential management.

Rotate by adding a new credential, actually recovering the wallet with it,
and explicitly revoking the obsolete credential using a different,
independently recovered surviving credential. Revocation uses a fresh UV
assertion, locally decrypts the surviving credential envelope and signs a
separate target + catalog-version-bound wallet proof. The server ensures
the catalog version has not changed, never allows last verified recovery
route removal, records an immutable revocation tombstone/audit, never rewrites
encrypted wallet entropy, and invalidates every outstanding Google wallet
session. Previous browser handles lock and require renewed Google login and
passkey verification. If only one recovered credential remains, signing
is blocked until a second credential completes recovery. The operation cannot
erase a private key previously exported or obtained by a compromised device,
or unpublish/revoke an authorized witness already returned to the dApp. If
wallet entropy/private key is suspected stolen, moving funds to a separate
secure wallet is a distinct user-approved action, not passkey rotation.

No test funds or chain transactions are authorized by the managed identity
candidate. A later exact stage decision and actual independent-device
acceptance are still required, even if the programmatic gates pass.

### Different providers and explicit prompts

An iCloud Keychain passkey does not automatically become a Windows Hello or
Google Password Manager credential. A cross-device authentication prompt can
fail if the originating browser/provider combination cannot access the exact
credential's PRF secret. Do not repeat failed provider prompts indefinitely.
Use the same provider and a supported direct browser, or explicitly add a
separate credential using the original independently held offline wallet
recovery backup in Advanced recovery. This is an emergency/alternate-provider
enrollment only: newly verified UV + actual assertion PRF + original wallet
proof, no replacement address, no automatic revocation of old credentials.
A passphrase alone is not enough to restore an encrypted wallet on another
device; the user must have the original encrypted backup file or recovery
phrase. Neither Dyad nor support should request those secrets.

Backup enrollment using an already available passkey has three explicit
device actions: create the new credential, verify the new credential's PRF,
then verify the original credential to rewrap exactly the same entropy.
Only the provisional **new** credential assertion/PRF is retained for a
maximum 90 seconds across the last two button clicks; no existing wallet
entropy or key is held between those clicks. Lock/pagehide/cancel/expiry
dispose of the provisional data; the final server flow remains one-use.
