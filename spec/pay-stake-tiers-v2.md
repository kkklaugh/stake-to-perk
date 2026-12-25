# V2 Preprod Pay subscriptions and configurable Stake tiers

The products use the existing V2 merchant registration, verified wallet pair
and private catalog. Cardano Preprod is the only transaction network. V1
membership, the existing Partner API contract and Yield to Perk are unchanged.

## Catalog and merchant publishing

GET `/api/v2/evergreen` includes `listings[].offers` and
`listings[].payOffers`. A tier uses `{id,perks,lovelace,enabled}`, where
`id` is `sPlus`, `sPro` or `sUltra`. Amounts are canonical unsigned
decimal strings in lovelace, from 2 to 1,000,000 tADA. The existing
Stake `mainnetAda` response is a historical default reference and is not an
editable or chargeable amount. Pay offers also report `paymentDays:30`.
The public catalog hides disabled offers. A wallet-signed merchant profile
includes them.

POST `/challenge` with `{operation:"publish",address,name,offers?,payOffers?,
activationFee?}`. Then use CIP-30 signData and POST `/prove` with
`{challenge,signature}`. Omission preserves the product's previous offers.
An empty array clears a product's offers. `enabled:false` disables a tier
while keeping the merchant draft, and at least one enabled offer is needed to
appear in the directory. Enabled Stake thresholds must rise in tier order.
For an enabled Pay tier, set `lovelace` explicitly. An older Stake
listing without a price keeps the previous 10/50/200 tADA defaults. Existing
shop names, proofs, unlisting, and registration continue to use the same API.

## Stake

Use existing `/quote`, `/assemble`, `/position` and `/positions` routes.
For join, send the displayed `lovelace` with `{action:"join",shop,tier,wallet}`.
The service rejects a stale price or inactive tier at quote and assembly.
The versioned CIP-20 marker pins the new exact stake amount to the native
dual-credential output. An existing legacy position remains withdrawable
using its original reference. No Aiken validator or UTxO datum is required
for the V2 native payment-key output. The current merchant thresholds determine
which tier a retained position qualifies for, so a price increase can change
its eligibility. The existing activation fee and snapshot rules still apply.
Stopping a tier never blocks members from selecting their UTxO to exit.
A merchant that ever offered Stake remains discoverable in `/positions`
after clearing all tiers. Existing catalog rows without that marker are
checked conservatively.

## Pay members

All paths below are POST, same-origin, under `/api/v2/evergreen`. Wallet
identity is the same CIP-30 snapshot accepted by the existing Stake routes.

| Action | Input | Result (in addition to network/version) |
| --- | --- | --- |
| `/pay-quote` | `{shop,tier,lovelace,wallet}` | `{action:"pay",ticket,unsignedCbor,txHash,lovelace,feeLovelace,recipientAddress,expiresAtSlot,tier,paymentDays}` |
| `/pay-assemble` | `{ticket,witness}` | `{signedCbor,txHash}`, ready for the member wallet to submit |
| `/pay-confirm` | `{shop,txHash,wallet}` | `{status,txHash,state,tier,expiresAt,pendingTxHash,confirmedAt?,paymentExpiresAt?}` |
| `/pay-status` | `{shop,wallet}` | `{state,tier,expiresAt,pendingTxHash}`, a read-only status |
| `/challenge`, then `/prove` | `{operation:"pay-portfolio",address}`, then proof | `{accessPass,accessPassExpiresAt}`, a reusable same-origin read pass valid for five minutes |
| `/pay-positions` | `{wallet,accessPass}` | `{memberships:[{shop,merchantName,state,tier,lovelace,expiresAt,lastExpiredAt,pendingTxHash,pendingTier,pendingLovelace,public}]}` |
| `/merchant-revenue` | `{wallet,accessPass?}` | Existing Stake revenue fields. A matching portfolio pass additionally returns `revenue.{payConfirmedTotal,payConfirmedCount,payActiveMembers,payRevenueCoverage}`. |
| `/challenge`, then `/prove` | `{operation:"pay-access",address,shop}`, then proof | `{state,tier,expiresAt,accessPass,accessPassExpiresAt}` |
| `/pay-access-check` | `{accessPass}` | `{state,tier,expiresAt}`; validates a short-lived Pay proof separately from Stake |

A payment is a transfer of exactly the quoted tADA to the registered
merchant address, plus a network fee paid by the member. The wallet signs each
transaction individually. Pay has no custody, automatic debit, stake
position, or protocol withdrawal of a paid fee. Store the quoted hash before
submission so a retry can check the same transaction. Use
`pendingTxHash` from `/pay-status` when returning on another device. The
service uses conditional catalog updates to reserve one pending payment per
member/merchant; signing or broadcasting does not grant access. Only a
matching indexed ledger transaction with six blocks of depth can be credited.
Setup/price changes can reject a stale signed preview before assembly.
Confirmation status is `awaiting-index`, `confirmed`, or `expired`. An
indexer or storage outage returns 503. Check the same hash again until it is
confirmed or conclusively expired before starting a new payment.

Each confirmed payment grants 30 days from its ledger block timestamp.
Renewing an active tier adds 30 days to that tier's prior end date. Different
tiers retain separate expiry dates, and the highest active tier is reported.
Amounts, membership expiry and access-token expiry have separate fields.
Time values use milliseconds since the UNIX epoch, or null. Changes to the
listing leave confirmed paid periods valid. The confirmation path is idempotent
and accepts only a server-reserved hash with the expected payer, amount and
destination. The authenticated Pay access pass lasts up to one minute.
The portfolio read shows eligible, pending and retained expired payments in
one request, including delisted merchants. If an eligible tier has a pending
renewal, `tier`, `lovelace` and `expiresAt` describe its current paid
membership while the `pending*` fields describe the outstanding receipt.
Portfolio verification matches the complete connected wallet address.
It requires a message signature and never submits a transaction.

The catalog is bounded to 240 retained payment receipts. Expired receipts
remain visible for up to 30 additional days, subject to available capacity.
At capacity the oldest expired receipt is evicted first. Active and
pending receipts are preserved. Pending receipts are reconciled through
`/pay-confirm`; an outage never causes one to be dropped or credited.

Merchant Pay revenue is counted once on verified confirmation and survives
receipt eviction. The total is a gross lovelace string and the active-member
count deduplicates payment credentials across tiers. Pending payments,
network fees, Stake activation fees and Stake principal are excluded.
`payRevenueCoverage` is `all-recorded` for a new catalog or
`retained-plus-new` when a legacy catalog can backfill only its retained
confirmed receipts.

## Verification

Run the staging archive, Google wallet proof, and Partner checks. For the
feature, run `node website/checks/evergreen-pay.mjs` and the ledger fixture
command in [Evergreen v2](evergreen-v2.md). Use two separate funded Preprod
test accounts for real merchant publish, Pay, receipt, renewal, and custom
Stake exit testing.
