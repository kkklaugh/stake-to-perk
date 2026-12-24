# Dyad Partner Membership API v1 (Cardano Preprod)

This is the backend-to-backend interface for a creator, merchant or SPO to check
whether a signed-in user has a currently valid Dyad V2 membership. It does not
host partner content, accept funds, submit transactions, or expose wallet keys.
A partner must enforce access to protected pages and resources on its own server.

## 1. Provisioning (Dyad operator)

- Select the existing published V2 merchant ID from GET /api/v2/evergreen.
- For the SPO integration, agree the expected Cardano pool ID ("pool1...").
  This is the **pool ID**, not a stake credential. The merchant's registered
  stake credential must currently delegate to it. No stake private keys are needed.
- Generate a distinct cryptographically random 32-byte bearer key for each
  partner/environment. Keep plaintext in the partner backend's secret manager;
  store **only SHA-256 of the lowercase hex text** in Dyad's Vercel configuration.

```js
import { randomBytes, createHash } from 'node:crypto';
const apiKey = randomBytes(32).toString('hex');
const keyHash = createHash('sha256').update(apiKey, 'utf8').digest('hex');
// Save apiKey securely; configure only keyHash in Dyad. Do not commit either.
```

Set the Vercel **Production** variable DYAD_PARTNER_CONFIG to a JSON array:
```json
[
  {
    "id": "example-spo",
    "shop": "<32-character published V2 merchant id>",
    "keyHash": "<64-character lowercase SHA-256 digest>",
    "pool": "<confirmed pool1... ID>"
  }
]
```
The pool field is optional for ordinary non-SPO merchant integrations. For a
specific SPO, set it so changing delegation fails closed. The preview environment
uses DYAD_PARTNER_PREVIEW_CONFIG, an independently authorized evergreen secret
and isolated preview catalog. Never mix preview and production credentials.
Missing/empty/invalid configuration disables this new API, without disturbing V1/V2.
No key, credential, or real partner has been provisioned by this change.

## 2. Integration flow

Base URL (when deployed): `https://stake-to-perk-preprod.vercel.app/api/partner/v1`.
All three calls are POST, authenticated with `Authorization: Bearer <apiKey>`
and `Content-Type: application/json`. Call from a partner backend, not a browser;
the origin header is deliberately rejected. Do not send the API key or Dyad
session to browser JavaScript. No CORS is offered. The browser communicates
only with its own partner backend.

1. **Challenge:** Partner authenticates its own user and chooses a stable opaque
   subject (not an email address). Browser connects the Cardano Preprod payment
   wallet and passes its CIP-30 change address (hex base address; prefix 00).
   Backend calls POST /challenge with `{"subject":"member_123","address":"00..."}`.
   Return only challenge and message to the logged-in user. The wallet opens
   a message signature, not a transaction:
   `const signature = await walletApi.signData(address, message);`
2. **Verify:** Browser returns CIP-30/CIP-8 signature and opaque challenge to
   its own backend. Backend authenticates the same user and calls POST /verify
   with `{"subject":"member_123","challenge":"...","signature":{"key":"...","signature":"..."}}`.
   Dyad verifies the payment credential, domain/audience, subject, merchant,
   partner, network, expiration, and one-use nonce. The catalog CAS consumes
   the nonce atomically. This prevents replays even across concurrent functions.
   On successful identity verification, the backend receives a 15-minute
   `session` (server-side only), even if membership is pending or inactive.
3. **Check:** Backend calls POST /check with
   `{"subject":"member_123","session":"..."}` before granting protected access.
   There is no second wallet signature while the session remains valid.
   The check is a fresh on-chain lookup; an old transaction ID or balance alone
   cannot grant access. Each successful eligibility response has a 30-second
   maximum validity. A partner may cache it for less than that time, but should
   recheck on protected operations; never grant further access after validUntil.
   A session is not itself an entitlement. Require a fresh proof after expiry
   or wallet/account switch; logout deletes the partner backend's session.
   If a user has no active position, the partner can link to Dyad's current
   V2 marketplace for subscription, then recheck. The user must sign any join/exit
   transaction in their wallet; the API cannot do either on the user's behalf.

## 3. Successful check example

```json
{
  "network": "preprod",
  "apiVersion": "1",
  "partnerId": "example-spo",
  "merchantId": "<merchant id>",
  "subject": "member_123",
  "status": "active",
  "eligible": true,
  "tier": "sPro",
  "eligibleLovelace": "50000000",
  "observedAt": "<UTC ISO timestamp>",
  "currentEpoch": 123,
  "poolId": "<observed pool ID>",
  "validUntil": "<UTC ISO expiration>",
  "evidence": {
    "txHash": "<actual join transaction id>",
    "outputIndex": 0,
    "confirmedBlock": 123456,
    "snapshotEpoch": 123,
    "activationPaid": null
  },
  "reason": null
}
```
Values are illustrative, not actual chain facts. Lovelace is a decimal string
(1 ADA = 1,000,000 lovelace). Snapshot epoch is null for access that does not
yet have verified active-distribution evidence. Instant access and earned
rewards are separate. For an eligible position, inspect snapshotEpoch and
activationPaid rather than assuming the reward has already arrived. The
API supplies a single highest-qualified verified position, not a combined
or duplicated balance.

| result | backend action |
|---|---|
| active + eligible=true + unexpired validUntil | grant configured perk |
| pending | show confirmation/snapshot pending; do not grant |
| inactive | return subscription/renewal offer; do not grant |
| wrong_pool | suspend; show delegation mismatch |
| 401/403/404/409/429/503 or network failure | no new grant; retry or obtain a new challenge as appropriate |

Never unlock on a network error, absent receipt or non-200 response. A pending
membership is not a failed payment; don't encourage a duplicate subscription.
For content that is already publicly accessible, a frontend gate alone cannot
make it private. This API does not define or host which benefits are protected.

## 4. Minimal backend code (Node 20+)

```js
const base = process.env.DYAD_PARTNER_BASE; // e.g. the Preprod base above
async function dyad(action, body) {
  const r = await fetch(base + '/' + action, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + process.env.DYAD_PARTNER_API_KEY,
      'content-type': 'application/json'
    },
    body: JSON.stringify(body),
    cache: 'no-store',
    signal: AbortSignal.timeout(25000)
  });
  if (!r.ok) throw new Error('Dyad verification unavailable: ' + r.status);
  return r.json();
}
// These calls belong behind the partner's existing authenticated backend.
// subject and storedDyadSession must come from the local logged-in account,
// not an arbitrary browser-provided subject or session.
const result = await dyad('check', {
  subject: authenticatedUser.opaqueId,
  session: authenticatedUser.storedDyadSession
});
const canUnlock = result.eligible === true &&
  result.status === 'active' &&
  result.subject === authenticatedUser.opaqueId &&
  Date.parse(result.validUntil) > Date.now();
if (!canUnlock) {
  // Deny protected content. Offer an appropriate next step.
}
```

## 5. Scope and verification

V1 is intentionally restricted to the current real V2 membership rules and
published merchant offers (sPlus/sPro/sUltra), including existing activation and
snapshot policies. A configurable/custom ADA amount, standalone SPO onboarding
session, webhook, SDK installation, automatic revenue payout and mainnet
operation are **not** introduced here. An SPO may use its own Basic verification
and add this API's Premium result in its own permission model. The existing
activation/legacy policies determine when the member is eligible; they do not
guarantee actual rewards. A custom-amount position validator and migration need
separate end-to-end testnet acceptance before the API treats them as eligible.

Tests: `node website/checks/partner-api.mjs` uses real Ed25519/COSE message
signatures and a deterministic catalog/ledger fixture for replay, cross-partner,
cross-subject, cross-origin, snapshot, pool mismatch, exit, outage and expiry.
For an initial small pilot, verification consumes a nonce in the existing V2
catalog compare-and-swap state (bounded to 80 live nonces). Before scaling, use
a dedicated per-partner nonce/rate-limit store; do not increase shared catalog
traffic without load testing. A live authorized wallet proof and partner-specific configured deployment must
be tested before claiming real partner end-to-end acceptance. No production
merchant data or balance has been modified.
