# Dyad Pay autopay on Cardano Preprod

The member signs once to deposit a limited number of installments into an
independent script output. The vault is controlled by the validator. Each
qualified keeper transaction pays one installment directly to the fixed
merchant address. The member can sign a unilateral refund of the unspent
installments and the fixed 5 tADA ledger reserve. The reserve appears separately
in the quote and is not a fee. The member pays the open and refund transaction
fees. The keeper pays the charge fee and supplies separate pure tADA collateral
when needed. A successful Plutus transaction does not spend collateral.

The cap is 1–6 installments. Each installment uses the listed Pay tier price
at enrollment. The unique minted state token binds the vault to one funding
input. The validator fixes the payer's refund address, merchant address,
shop, tier, installment amount, first due time, minimum interval, cap and
expiry. The next due timestamp is computed from the upper bound of the last
successful charge's validity interval. A late keeper can delay a payment until
the fixed charge cutoff. No new charge may settle after that cutoff. No refund
clawback is made from the merchant. Changing price or destination must start a
new authorization. An existing vault remains bound to the agreed terms until
it is cancelled, exhausted or reaches the charge cutoff.

Opening proves no payment and confers no membership. The first payment can
be submitted at the quoted first due time. A confirmed charge grants the
tracked paid period, even if the member subsequently cancels. After a cancel,
the unused amount is refundable at once; the last confirmed paid period remains
visible until its end. The final reserve is reclaimed with the same cancel
operation. A wallet or indexer error leaves status undetermined.

## Configuration

The branch does not deploy by itself. The routes default to disabled.
`DYAD_AUTOPAY_ENABLED=1` explicitly enables them in an already authorized
Evergreen environment. Existing origin and isolated directory-store requirements
still apply. Set `DYAD_AUTOPAY_TEST_PERIOD=1` **only in a Preview deployment**
to use the 5-minute validator. Leaving this variable unset selects 30 days.
Production with the test flag set cannot activate autopay. Both variants are
Cardano Preprod and use different policy IDs and script addresses. Return to
the matching Preview variant to test an existing 5-minute vault.

The store holds a bounded, private set of vault reservations keyed to an
opaque member identifier. The current release allows up to ten indexed vaults
per wallet and one unfinished authorization per shop. A subsequent enrollment
can replace that shop's prior reservation after any paid period has expired
and the old vault was confirmed closed, or after an unsuccessful opening's
chain validity window has elapsed. Where an existing vault has expired with
funds, cancel it to recover the remaining funds before enrolling again.

## API

Use the configured same-origin HTTPS deployment. All POST requests require
`Content-Type: application/json` and the same `Origin`. A CIP-30 snapshot is
`{networkId:0, changeAddress, utxos}` using lowercase base-address hex
and CBOR strings. Funders and keepers need at least two usable outputs with
the selected payment key, including a separate pure tADA collateral candidate
of at least 5 tADA. Only confirmed Preprod UTxOs are eligible.

| Method and path | Request | Response |
|---|---|---|
| GET `/api/v2/autopay/terms` | — | `scheme, periodMs, minCycles, maxCycles, reserveLovelace, scriptAddress, policy, testMode, confirmationBlocks` |
| POST `/api/v2/autopay/open-quote` | `{shop,tier,lovelace,cycles,wallet}` | Quote below, with `depositLovelace` |
| POST `/api/v2/autopay/charge-quote` | `{vaultId,wallet}` | Keeper quote for one due installment, using keeper funds for the fee and collateral |
| POST `/api/v2/autopay/cancel-quote` | `{vaultId,wallet}` | Original member's refund quote, with `refundLovelace` |
| POST `/api/v2/autopay/assemble` | `{ticket,witness}` | `{action,vaultId,txHash,signedCbor}` |
| POST `/api/v2/autopay/status` | `{vaultId}` | Public chain receipt for a known enrollment. Includes `state, eligible, paidUntil, confirmed, txHash, pendingTxHash`, and amounts and due dates when indexed. |
| POST `/api/v2/autopay/positions` | `{wallet,accessPass}` | `{positions}`, the session owner's enrollments and verified status, including shops no longer listed |

A quote also returns `action, vaultId, unsignedCbor, txHash, ticket, expiresAtSlot,
feeLovelace, collateralInputLovelace, periodMs, lovelace, cycles, firstDue,
expiresAt, reserveLovelace`. Monetary fields are decimal strings in lovelace.
Timestamps are Unix milliseconds unless marked as a slot. `vaultId` is a
64-character hex identifier. Sign the unsigned transaction with the proper
wallet and pass the CIP-30 witness set to assemble. Submit the resulting
`signedCbor` using the same wallet or the keeper's authorized Preprod
submitter. Recheck status before retrying a submission. Concurrent attempts
cannot both spend the same vault UTxO.

Receipt states include `awaiting-index`, `opening-expired`,
`pending-confirmation`, `funded`, `due`, `active`, `expired`, `completed`
and `cancelled`. For clarity, a paid period can still be valid when the vault
is completed or cancelled. A public vault receipt alone does not authenticate
the visitor. For member-specific UI, use the authenticated portfolio.
An upstream failure is HTTP 503. The web service does not sign, submit or schedule charges. The standalone
[staging keeper](pay-autopay-keeper.md) can build and submit due charges
with its own Preprod credentials while the member is offline. That runbook
also covers independent recovery from an exported receipt. After the charge
deadline a keeper cannot charge. No real keys are needed to run local tests.

## Pay portfolio login

Use the existing Evergreen `challenge` with `operation: "pay-portfolio"`
and the connected wallet's address. The wallet owner approves the CIP-8
message. `/api/v2/evergreen/prove` returns the same opaque `accessPass`
and `accessPassExpiresAt` fields. The pass expires **eight hours from issue**
and is bound to the exact origin and wallet address. It is independently
revocable, does not refresh, and should be held in app memory or same-tab
session storage. Avoid storing it in shared persistent browser storage.
Existing five-minute tokens without a session ID require one fresh login.
Use `POST /api/v2/evergreen/pay-portfolio-revoke {wallet,accessPass}` before
discarding a session on disconnect. Repeating the same revocation until expiry
is safe. A revoked, expired, wrong-origin or wrong-wallet pass cannot read
Pay data. This pass never authorizes a publish, payment or refund. Manual Pay
eligibility and its short access pass, and Partner API, retain their existing
semantics.

## Reproduce tests

Run `bash website/git-build.sh` to compile and split the Aiken blueprint, and
then `node --experimental-transform-types website/checks/autopay.mjs` and
`node website/checks/evergreen-pay.mjs`. Run `aiken check -m
'pay_autopay.{..}'` in `on-chain/` with Aiken 1.1.24. The test fixture
uses generated in-memory test keys, a simulated indexer and real offline
transaction building, local Plutus evaluation and witness assembly. Real
Preprod acceptance requires separate funded member and keeper wallets with
collateral, a published Pay tier, an explicitly enabled isolated deployment,
one confirmed deposit, a keeper debit, and a member refund. Record both wallet
fees separately, check no premature access and confirm expiry after refund.
