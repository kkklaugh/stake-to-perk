# Dyad native Google identity + user-owned Cardano wallet (isolated Preprod acceptance candidate)

Google is identity only. A native wallet is generated locally from 256 random
bits using pinned Cardano SDK CIP-1852/Icarus derivation (account 0, payment
0/0, stake 2/0); 24-word BIP39 recovery with no wallet root passphrase.
Returned user must restore the same Google-subject wallet, never a new one.
Google cannot reconstruct the key. Verify a recovery backup before funding;
a separate user-chosen strong passphrase encrypts any local backup (AES-GCM,
PBKDF2-HMAC-SHA256, 600k iterations, random salt/nonce, subject/address AAD).
Encrypted backup import/export and interoperable phrase recovery are user-owned.
No mnemonic/seed/passphrase/private key or signed witness is persisted server-side.
No third-party wallet provider participates in the native bundle. Existing
CIP30 and UTXOS legacy identities remain separate, without automatic migration.

## Boundaries and prerequisites
- This isolated acceptance candidate pins the verified test-only signer and fixed staging Preview. Source does not permit public/main activation. Both scopes remain closed at runtime unless their individual stage flags and exact configuration pass.
- Distinct signer project root **website/google-src**, exact isolated signer
  `https://dyad-native-wallet-preprod.vercel.app` (Vercel project
  `prj_hmy6aB9OSEPxGFx52cJes1zDKoQp`), exact parent staging origin
  `https://stake-to-perk-preprod-git-staging-pay-wallet-v3-uni-ser-vity.vercel.app`
  (project `prj_EYivUZaVUygMTVNrrihY5OFMLzhj`, Preview branch
  `staging-pay-wallet-v3` only).
  Independent signer uses Vercel production target **for Cardano Preprod only**.
  Separate CSP, no Google JS/UTXOS/analytics/dApp scripts in signer.
  Build step must include sibling website/core/scripts and extras sources; this
  is the isolated project, not a deployment of the main website.
- Google Cloud OAuth app **Web application**, consent testing exact test user(s),
  authorized redirect URI exact
  `https://dyad-native-wallet-preprod.vercel.app/api/native-wallet/oauth/callback`.
  No authorized JS origin needed for authorization-code flow. Client ID/secret
  are `DYAD_NATIVE_GOOGLE_CLIENT_ID` and `DYAD_NATIVE_GOOGLE_CLIENT_SECRET` in
  independent signer project's Production secret environment variables.
- Dedicated database project `bcfukecxfpnwqxndzrna`. Migration `schema.sql`
  only after independently reviewed rollback-only trial. Separate runtime role
  `dyad_native_login`, NOLOGIN until explicitly authorized, no admin/bypass RLS.
  Exact owner-confirmed pooler host `aws-2-us-east-1.pooler.supabase.com:6543` and official Supabase Root 2021 CA pin (DER SHA256 `807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa`). Anonymous TCP/TLS check could not resolve DNS in isolated cloud, so actual Vercel runtime TLS/role proof remains required. Configure `DYAD_NATIVE_DB_URL` and `DYAD_NATIVE_DB_CA` privately;
  parse URL and enforce exact role/project/host/port/database/CA; TLS verify-full.
- Vercel Trusted Sources signer production → parent staging preview only,
  explicit approval. Server short-lived official OIDC plus separate scoped
  application read token `DYAD_NATIVE_TERMS_SHARED_SECRET` in these two
  environments only, not keeper/catalog/transaction signing credentials.
  Target GET native-terms only (verified Pay and STP offers). STP does not add an ordinary public-directory payout address; the signer derives the credential from the exact transaction marker and confirms it against authenticated catalog terms. V3 Pay intentionally preserves its pre-existing per-offer public recipient field for the independent CIP30 browser guard; removing that field would change the existing V3/CIP30 protocol and must be a separately reviewed change. No deployment-protection bypass/removal.
- Required env exact signer and parent origins (`DYAD_NATIVE_SIGNER_ORIGIN`,
  `DYAD_NATIVE_PARENT_ORIGIN`), `DYAD_NATIVE_ENABLED=1` only after approved signer deployment. Parent requires separate `DYAD_NATIVE_TERMS_ENABLED=1` only on the exact branch-scoped Preview. Both flags default off in actual configuration until independent deployment review. Standalone Google identity/backup/recovery acceptance keeps `DYAD_NATIVE_SIGNING_ENABLED` unset/0. No storefront RPC bridge is issued while paused. All application signTx/signData/submit and server journal reserve/attempt/terms are paused, while actual user-signed initial wallet binding and pending-journal read/reconciliation remain allowed. Only a later separately reviewed acceptance deployment may set `DYAD_NATIVE_SIGNING_ENABLED=1`; never fund before that explicit approval. The reviewed collateral preparation requires an additional opt-in `DYAD_NATIVE_WALLET_PREPARATION_ENABLED=1`, fixed parent Preview project/branch/alias and existing V3 UI plus owner writes. This is not an auto-send, and no public/main activation is possible. Never set any of these stage flags on public main.

## Signing
- Parent sends typed operation envelope over exact source+origin popup RPC;
  signer independently validates live Preprod genesis/network, confirmed source
  UTxOs, quoted terms, supported operation, policy, own outputs and fees;
  shows exact action/amount/recipient/fee, explicit confirm required. App
  keeps all existing independent transaction and receipt guards.
- Separate owner Pay V3 script balance remains noncustodial, limited merchant
  mandate, no unlimited Google/keeper signature. Collateral preparation uses
  pinned same-owner transfer policy. Native STP join/exit/creator policy
  reuses independent public chain reads and exact typed terms.
- Only actual approved owner witnesses and a separate session-bound CIP-8
  reservation proof can reserve the journal. Fresh independently verified intent
  is rechecked after user review and again immediately before submit. Signed
  witness is validated in the authenticated request, discarded server-side;
  DB retains only public unsigned body, hash and attempt/terminal status.
  Browser public status exposes no CBOR. Exact assembly/body/scripts/validity,
  auxiliary bytes and key witnesses verified before single submission.
  Unknown outcomes remain fenced across lock/reload/account switch. After durable attempt, a generation check and AbortSignal guard immediately before HTTP POST block locally cancelled submissions; a POST already transmitted cannot be recalled. The CIP30-compatible assembly path returns the exact approved witness to the requesting parent after durable reservation. That parent can independently transmit the exact already-authorized body, even after the wallet is locked; locking never revokes an issued signature. A potentially broadcast transaction remains fenced by the durable journal until independent terminal proof.
  Retirement only on independent exact confirmed tx/invalid-chain proof or
  TTL+120 exact absence with known unspent input(s) or positively confirmed
  conflicting spender and fresh second query. If proof unavailable/overflow,
  callback uncertain or provider unavailable, remain pending; never auto-retry.
- Native wallet API handles stale generation and account/session change; idle
  reads don't extend unlock. An actual two-minute timer closes/zeroizes unlocked key
  material and clears sensitive form fields. Pagehide locks; hiding during setup
  clears recovery/passphrase forms; a deliberate switch between parent and signer
  keeps an already unlocked signer only for its short timer and cancels any open
  review. Browser suspension may defer timers, so all operations also check elapsed
  time and session before performing key actions. Google sign-in is standalone
  (noopener) and never navigates the RPC signer popup through Google; return to the
  popup after sign-in or reconnect from the storefront. Signer explicitly uses COOP
  unsafe-none for the cross-origin opener relationship; origin/source/channel/schema
  checks and frame-ancestors none remain enforced. Never imply that Google sign-in
  alone unlocks the wallet.
- Browser code/hosting/device integrity is part of the trust boundary:
  nonextractable crypto or client encryption cannot defend compromised served
  code, malicious extensions, or stolen unlock credentials. No Mainnet.

## Local validation
Run `node src/native/check.mjs && node src/native/build.mjs` within google-src
using locked dependencies. Also run full website/git-build.sh. The synthetic
browser fixtures (including browser-bridge-fixture.mjs) serve loopback only and must never be deployed, does not
contact Google or transmit funds. The two-origin test uses actual COOP/CSP headers, exact bridge modules with fixture-only local origin pins, and simulated OAuth redirection through a separate strict-COOP origin. To reproduce, run browser-bridge-fixture.mjs in google-src and copy browser-bridge-test.mjs to an isolated test directory with @sparticuz/chromium and puppeteer-core installed. Actual real OAuth, fixed-origin bridge,
Google/Preprod end-to-end first debit, cancel/withdraw/refund, STP join/exit,
cross-device and durable restore remain launch gates. Do not claim activation
from fixture success.
