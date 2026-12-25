# V2 evergreen memberships on Cardano Preprod

The amounts below are the original defaults. For merchant-configured Stake
thresholds and direct payments, see [V2 Pay and Stake tiers](pay-stake-tiers-v2.md).
The V2 marketplace uses three fixed test thresholds. The Mainnet amounts are
product specifications and have no transaction route in this implementation.

| Tier | Preprod | Mainnet specification |
| --- | ---: | ---: |
| sPlus | 10 tADA | 1,000 ADA |
| sPro | 50 tADA | 5,000 ADA |
| sUltra | 200 tADA | 20,000 ADA |

A merchant signs an origin-bound, one-use CIP-30 message selecting tiers and
public descriptions. The service checks registration and pool delegation on
Preprod. It also checks a confirmed native pool delegation certificate for the
merchant stake key in a transaction spending the merchant payment key. The
same stake key cannot back multiple merchants. The merchant can delist without
deleting the record or blocking member exits. Legacy catalog records, V1
validator hashes, V1 subscriptions and V1 withdrawal routes are retained.

## Deposit, qualification and exit

Members fund a key/key base address formed from their payment credential and
the merchant stake credential. A versioned CIP-20 transaction message records
the merchant pair and tier. No script spends the deposit. The browser asks the
member to sign the exact key-only preview. The server verifies the required
witnesses before the member wallet submits on Preprod. An exit can spend a
specific V2 outpoint independently of the catalog and returns the amount less
fees to the member's ordinary change address. The member payment key can also
spend it using Cardano tooling that can select a UTxO at a derived base address.
Store the join hash and output index for recovery. If V1 and V2 share the same
base address, an older V1 exit that sweeps that address can also spend V2
outputs. Any such spend revokes the corresponding V2 qualification.

Eligibility uses exact live outpoints and a confirmed, current active ledger
stake distribution for the merchant credential. An outpoint must appear in
the valid canonical transaction before the verified snapshot boundary and
still be unspent. For a fixed, unspent outpoint, its canonical creation and
continued existence prove it existed at the intervening boundary. This
does not use a current wallet balance as historical evidence. The proof
also checks the account's active stake and exact epoch, conservatively after
the applicable distribution becomes active. A join in N can first qualify
from the N+1 boundary when that distribution becomes active in N+2.
An index outage or missing distribution leaves access pending. A spent or
insufficient output does not qualify, and each new outpoint must pass its
own snapshot check. The resolver returns the single highest available tier.
It does not add unrelated outputs together or award overlapping tiers. If an
upgrade is a second position, both outputs remain visible and independently
withdrawable. Koios `/account_history` must return exactly one current-epoch row inside the
matching stake address’s `history` list. Historical rows cannot grant access.
The V2 access check verifies payment-key ownership and current
qualification with a one-time challenge. V1 content and entitlement redemption
remain on their existing routes.

There is no platform withdrawal, no scheduled trade and no guaranteed
reward or payout. Cardano rewards can arrive epochs after a stake snapshot.

## Isolated evaluation

The review branch suppresses Vercel auto-deployment. Production at the
canonical Preprod origin reuses the existing OIDC-only
`DYAD_CATALOG_STORE_ID`, with a separate `DYAD_EVERGREEN_SECRET`
(32-byte hex, distinct from the legacy HMAC key). V2 uses only
`dyad-evergreen-preprod/catalog-v1.json`. An absent path reads as empty.
The first successful signed write uses `allowOverwrite:false`; later writes
use `ifMatch` with the observed ETag. The V1 catalog remains in its own path.

For an approved, isolated Git Preview, configure its own OIDC-only Blob store,
`DYAD_EVERGREEN_PREVIEW_STORE_ID` and `DYAD_EVERGREEN_PREVIEW_SECRET`.
Provide the nonsecret canonical `DYAD_CATALOG_STORE_ID` in Preview solely as
an exclusion check. Missing or overlapping store IDs disable V2 catalog
operations. Preview cannot write through the canonical origin. The design
has no Mainnet transaction configuration.

The browser starts at `/v2` and `/v2/merchant`. Test with two independent
Preprod accounts. Keep the member position through its first verified
distribution, then exit from the member account and recheck. Run
`node website/checks/evergreen.mjs` for API fixtures. After the pinned site
build, bundle the ledger fixture entry and run it from the repository root:

```sh
NODE_PATH="$PWD/off-chain/node_modules" website/google-src/node_modules/.bin/esbuild \
  website/.work/off-chain/scripts/evergreen-chain.mjs --bundle --platform=node --format=esm \
  --banner:js='import{createRequire}from "node:module";const require=createRequire(import.meta.url)' \
  --outfile=website/.work/evergreen-chain.mjs
node website/checks/evergreen-chain.mjs
```

See the [Cardano staking lifecycle](https://developers.cardano.org/docs/developers/curriculum/staking-governance/staking/),
[CIP-19](https://cips.cardano.org/cip/CIP-19), and the
[Koios API](https://koios.rest/api.html).
