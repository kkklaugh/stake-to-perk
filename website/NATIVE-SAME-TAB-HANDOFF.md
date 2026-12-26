# Native same-tab read-only identity acceptance (source only)

This is a **no-money** Preview candidate. It does not activate or deploy
anything. Both reviewed role-specific issuer public-key pins are public-only;
no real keys, Google/Passkey credentials, staging data, or chain funds are used.
The independently reviewed signer companion owns first-party Google, Passkey
verification and durable one-use code issuance. Legacy UTXOS and CIP30 choices
remain available. Native transactions, merchant message signatures, and funding
are not part of this handoff; a separate funded review is required.

## Exact protocol

- Fixed parent `https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app`, signer `https://dyad-native-wallet-preprod.vercel.app`, Preprod. Parent same-origin POST `/api/v2/evergreen/native-handoff-start` exact `{challenge,expectedOwner,mode}`. `challenge` SHA256 UTF-8 lowercase random32-byte verifier hex text. `expectedOwner` exact prior full base address or null; `mode=connect|switch`, explicit switch expectedOwner null. Parent random state and nonce, exact 10-minute HMAC ticket with request binding; issuer Ed25519 `startAuth` over canonical UTF-8 JSON `['dyad-native-read-handoff-start-v1',parent,signer,state,challenge,expiresAt,mode]`. Parent stores verifier/ticket/state in tab-local sessionStorage, never in URL. The signer URL fragment contains only non-bearer state, challenge, expiry, public issuer signature `auth`, and mode. Fixed path `/wallet`, no open redirect. Signer verifies the authenticated start before Google/Passkey work; switch requires intentional Google account selection.
- Current signer verified subject/credential/session/version form separate nonsecret digest bindings. The actual local CIP8 wallet proof signs canonical `['dyad-native-read-handoff-v1',parent,signer,state,challenge,address,expiresAt,sessionBinding,credentialBinding]`. Signer durable CAS binds exact live first-party session and code hash; return fixed `/v2#dyad-native-return=<random one-use code>` only. Code alone cannot be redeemed; PKCE verifier remains same-origin tab-local. Parent first head script has exact CSP hash, strips fragment before resource tags and module work, never adds code to a query or referrer. A different tab without parent state/verifier cannot resume. Browser aborts or loses response -> no automatic retry or fallback signer request.
- Parent POST direct browser CORS to exact signer `/api/native-wallet/handoff/redeem`, exact `{state,verifier,code}`, credentials omit, no cookies/referrer, redirect error, timeout/bounded response. Signer exact Origin and proof freshness, atomic one-use redemption. Response exact `{state,challenge,address,expiresAt,sessionBinding,credentialBinding,proof:{signature,key},issuerSignature,attestedAt}`. Signer Ed25519 attestation over `['dyad-native-read-handoff-issued-v1',parent,signer,state,challenge,address,expiresAt,sessionBinding,credentialBinding,SHA256(code hex text),SHA256(JSON.stringify([proof.signature,proof.key])),attestedAt]`. No raw Google/session/credential data or signer bearer. Parent verifies exact signer attestation (≤30s, original expiry), separately exact CIP8, HMAC start ticket, state/PKCE/code/owner/expiry/session and credential digests. Parent shared catalog CAS consumes start nonce and creates a distinct 30-minute `native-read-portfolio` HMAC purpose and separate `nativeReadSessions` record (never ordinary `pay-portfolio` domain/row); one winner, lost response never retries. Signature cannot be repurposed for another operation. Parent direct snapshot route independently checks authenticated read pass before/after actual Preprod genesis/tip/address and verified UTxOs, no submit/never arbitrary provider URL. Read-only UI provider rejects all signTx/signData/submit methods and transaction/merchant action entrypoints; a normal portfolio pass is not minted.
- Browser local clock offset is advisory derived from signed exact fixed server expiry, bounded ±5 minutes. The authoritative parent/signer server checks remain exact; stale provider/session/proof or uncertain CAS fails closed. Explicit disconnect revokes the read pass, resets local connection and leaves last verified expected owner for safe reconnect. Explicit Google switch button requests signed switch mode; default reconnect cannot silently install another owner. Existing session pass remains memory-only; refresh requires explicit reconnect, not silent signing. No hidden popup from normal enabled same-tab flow.

## Activation gates

The static reviewed public-only pair is pinned; activation still requires the exact stage scope and both corresponding private issuer secrets. `DYAD_NATIVE_READ_HANDOFF_PARENT_SEED`
(raw32-byte private seed) and `DYAD_NATIVE_READ_HANDOFF_SIGNER_PUBLIC_KEY` (raw32-byte
public key) parent-only; signer complementary role. Distinct Ed25519 keypairs,
no reuse of probe/HMAC/OAuth/portfolio secret. Parent runtime additional exact
Preview scope, `DYAD_NATIVE_SAME_TAB_ENABLED=1`, V3 UI true, ordinary writes and
charges false, valid existing isolated catalog OIDC/store and distinct keys.
Server public key pins and actual protected issuer configuration need separate
review/provision; environment alone cannot activate. Exact stage-host `/v2`
CSP permits only exact signer origin in `connect-src`, generic public route
unchanged except exact inert script hash. No public deployment; no S2S dependency
for this no-money UX.

Tests: real synthetic Ed25519 issuer/CIP8 parent and catalog CAS proof; actual
local Chromium two-origin fixtures use synthetic Google/Passkey/signer/portfolio
server responses and real parent DOM/module. They are not real Google, Apple
Safari or chain acceptance. Independent signer source SQL fixture and combined
real browser route tests still necessary before protected Preview deployment.
