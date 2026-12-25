# Staging keeper for Dyad Pay

The executable polls the private staging candidate directory, independently
reconstructs the vault history from Cardano Preprod and locally builds and
signs one eligible installment. The member can be offline. The signer, fee
wallet and journal live on the operator's Linux host. The Vercel route returns
a candidate ID, signed opening transaction hash and opening expiry slot.
It never accepts a transaction or private key. The existing member and
permissionless charge APIs are independent of this runner.

## Configure one isolated staging deployment

Use the same project and private store isolation as the existing Evergreen
staging Preview. The discovery route exists only when Vercel runs the
`staging` Git ref as `preview`, with a configured isolated Evergreen store
and both `DYAD_AUTOPAY_ENABLED=1` and `DYAD_AUTOPAY_TEST_PERIOD=1`. Use an
exact HTTPS origin in `DYAD_AUTOPAY_KEEPER_ORIGIN` for the staging Preview
alias. A failed ref, environment, origin, proof or store check prevents
discovery. It is never available on the canonical production alias.
The runtime uses the pinned 5-minute Plutus variant on **Cardano Preprod**.

Set a fresh 32-character lowercase hexadecimal
`DYAD_AUTOPAY_CATALOG_NAMESPACE` **scoped only to the staging Preview Git
branch**, and a fresh separate staging Preview signing secret before the
first autopay authorization. This changes that branch's private catalog
path; the existing public site and previous staging catalog remain
untouched. Older deployments use the old path and cannot write against
the new recurring-only catalog. Unconfigured or invalid namespace,
non-staging branch, and production autopay enablement fail closed. Keep
the namespace unchanged for the life of test vaults; do not disable the
autopay API simply to stop the keeper (stop the keeper independently).
The current deployment guard is deliberately limited to the 5-minute
Preprod test. The 30-day contract is tested offline, not enabled on the
public site or mainnet.


Set `DYAD_AUTOPAY_KEEPER_TOKEN` to a fresh 32-byte random value encoded as
lowercase hex, scoped to that Preview and separate from all application
signing keys. Give only that credential to the runner. Set Vercel Deployment
Protection to the already approved policy. For automated access to a
protected Preview, use the existing, authorized Vercel Trusted Sources setup
and a renewable short-lived OIDC token. The runner forwards a supplied
`VERCEL_OIDC_TOKEN` only to the exact staging origin. Refresh the token and
restart the process before it expires. Do not create a broadly scoped bypass
key, add a public exception or place credentials in URLs, repositories,
browser bundles, logs or the journal. The application credential can be
revoked by removing or rotating it in the staging deployment. The runner
checks this capability before every broadcast, including queued retries. An
already broadcast transaction can still settle before its validity expires.

The authenticated request is `POST /api/v2/autopay/keeper-vaults` with
`Origin` equal to the exact HTTPS origin, `x-dyad-keeper-token`, JSON
`{"after":null}` and a private execution environment. Follow the returned
`next` cursor until it is null. Only up to eight rows are returned per page.
The runner validates the script policy and actual ledger opening evidence
before preparing payment. No phone, browser session or member signing
credential is passed to the runner.

## Run on the operator's Linux host

Use Node 24 and the system's `flock` utility. Run `bash website/git-build.sh`
once from this checkout to generate the pinned blueprint and install locked
dependencies. Use an existing approved host or container, a private writable
local volume and a dedicated service account. Run a single instance per
signer and journal. A separate staging key controls only its test fee wallet.

Give the process these variables from its private service environment.

| Variable | Value |
|---|---|
| `DYAD_KEEPER_NETWORK` | `preprod` |
| `DYAD_KEEPER_STAGING_ORIGIN` | Exact enabled staging `.vercel.app` origin |
| `DYAD_AUTOPAY_KEEPER_TOKEN` | Staging discovery token |
| `DYAD_KEEPER_STATE_DIR` | Existing absolute directory outside the checkout, mode 0700 |
| `DYAD_KEEPER_KEY_FILE` | Absolute path to a dedicated Ed25519 PKCS#8 PEM outside the checkout, mode 0600 |
| `DYAD_KEEPER_SUBMIT` | Set to `1` only to explicitly authorize sending |
| `DYAD_KEEPER_UNTIL` | UTC timestamp for the authorized test window, up to 24 hours ahead |
| `VERCEL_OIDC_TOKEN` | Optional authorized short-lived Trusted Sources token for a protected Preview |

Provision a disposable Ed25519 key in the secret store of the runner host.
For a private file on a test host, `umask 077` followed by
`openssl genpkey -algorithm ED25519 -out "$DYAD_KEEPER_KEY_FILE"` creates a
new disposable key. Derive only the public funding address with
`node --experimental-transform-types website/keeper/run.mjs --address`.
Fund that address on **Preprod** using an approved faucet and at least two
pure tADA outputs. The dedicated collateral output must have at least
5 tADA, with a separate output for fees. Use a new funding key/address after
retirement. An existing on-chain key cannot be revoked. Stop the process and
rotate its discovery credential, then empty any remaining test funds from
the retired account through a separately authorized operation.

Run a one-cycle scan first with submission disabled:

```sh
node --experimental-transform-types website/keeper/run.mjs --once
```

After the test enrollment is confirmed, enable submission for a short
authorized window. `--once` attempts at most one new charge. `--watch`
polls every 30 seconds and progressively backs off during failures.
Use a service manager on the already approved host to keep it running for
the test window. This is independent of Vercel Cron. Staging stays small
enough to revisit due vaults during the short test period. A missed interval,
outage, underfunded fee reserve or terminal vault does not trigger a makeup
payment. The immutable charge deadline still controls.

## Failure and audit behavior

A local exclusive lock prevents concurrent processes on the same state
volume. An atomic journal records the exact signed CBOR, previous vault
transaction and hash before sending. A timeout is ambiguous. The runner
retries only identical signed bytes with spacing, up to three sends. It
defers replacement until it has either confirmed a different spend or the
original validity window and index margin have elapsed. The eUTxO vault
thread enforces single settlement even if another keeper is also active.
The runner pauses on mismatched funding evidence or index errors.

The keeper caps each transaction fee at 1 tADA and eligible collateral loss
at 2 tADA. The actual collateral input is separate. A collateral-return
output sends its balance to the keeper. The runner allows at most eight new
signed debits per rolling 24 hours on this journal. Its logs contain receipt
hashes, submission attempts, fees for confirmed charges and error categories.
Only verified depth from the existing autopay index counts as confirmed.
The journal is private because fully signed CBOR can be submitted before its
deadline.

Verify the recipient, installment amount and continuing vault output against
the recorded Preprod transaction. Before the first confirmed debit, show
the vault as funded and access as pending. Opening is
`cycles × lovelace + 5_000_000` lovelace, plus the separate network fee.
`firstDue` is the earliest time a keeper may charge. It is not activation.
`/api/v2/autopay/positions` returns the original `vaultId`, installment
`lovelace`, `remainingLovelace` excluding reserve, `reserveLovelace`,
`refundableLovelace` including reserve while open, `remainingCycles`,
`nextDue`, `paidUntil`, `eligible`, and known confirmation data.
Timed values are milliseconds. Cancel returns any unspent amount and the
reserve on chain, with a separate member-paid network fee. A cancelled,
confirmed vault has zero refundable balance and no next charge. A previously
confirmed paid period stays eligible only until `paidUntil`.

## Reproduce without funds

```sh
node --experimental-transform-types website/checks/autopay.mjs
node website/checks/autopay-keeper.mjs
```

The first check uses actual local Cardano transaction construction, local
Plutus execution, separate generated keeper credentials and synthetic Koios
transport. The second tests restart and uncertain-submission behavior.
True staging acceptance requires a protected Preview with isolated data,
the dedicated Preprod fee inputs and an authorized run window. For security
configuration, see [Vercel Trusted Sources](https://vercel.com/docs/deployment-protection/methods-to-bypass-deployment-protection/trusted-sources)
and [Cardano's Koios provider guide](https://developers.cardano.org/docs/get-started/koios/).

## Independent member refund

The UI can download or copy `recoveryReceipt` from the opening assemble
response or from `/api/v2/autopay/positions` after submitting. The JSON
contains only `version`, `scheme`, `network`, `periodMs`, `policy`,
`scriptAddress`, `vaultId`, and `openTxHash`. It never needs a session pass,
the original browser, the keeper or the directory. If no copy is available,
the opening transaction's mint event identifies the 32-byte vault asset
name and the known SDK blueprint derives the matching script and policy
for its period. Verify the opening on Cardano Preprod. Never substitute a
different transaction hash or a Cardano Preview/Mainnet deployment.
The open transaction must reach the normal confirmation depth.

An independent CLI can prepare and assemble the refund using only public
Preprod ledger reads. Use a clean session of the original payment wallet
through a trusted CIP-30 adapter. The adapter provides the public
`wallet = {networkId:0, changeAddress, utxos}` snapshot. No secret leaves the
wallet. A second pure tADA input at the refunding account is required for
collateral, separate from its fee input. The fee is excluded from the
ledger refund amount. Use the same pinned sources and generated blueprint
to reproduce the CLI after the original Preview becomes unavailable.

1. Supply `{receipt,wallet}` on stdin to
   `node --experimental-transform-types website/keeper/recovery.mjs quote`.
   Preserve the resulting packet in the member's current trusted session.
2. Verify `summary.refundLovelace`, `summary.feeLovelace` and `summary.txHash`.
   Use the original payment wallet to sign `summary.unsignedCbor`. This step
   requires an approved CIP-30 wallet bridge. An ordinary browser cannot
   run this Node CLI directly.
3. Supply `{receipt,packet,witness}` on stdin to
   `node --experimental-transform-types website/keeper/recovery.mjs assemble`.
   The CLI checks the current output, original opening and script version
   again, and verifies that the witnessed body spends the expected vault,
   burns its token and pays the exact refund address and amount.
4. Submit the returned `signedCbor` through the member wallet's Cardano
   Preprod submitter and verify chain confirmation. The CLI does not
   broadcast by itself. Another keeper transaction or an expired quote
   requires a fresh quote. The already confirmed paid period is independent
   of the refund and ends at its own `paidUntil`.

The integrated offline fixture stops the keeper after one confirmed payment,
restores a saved receipt in a separate recovery instance, verifies that a
different signer cannot withdraw, and balances the exact remaining amount
plus the 5 tADA reserve against the cancellation output. The fixture
also verifies the paid period remains valid until its own deadline.

### Member-side network fee and collateral safety

Opening and cancellation quotes are rejected unless the actual serialized
transaction fee is at most 1 tADA, the phase-2 collateral loss is at most
2 tADA, exactly one separate verified pure-tADA collateral input is used,
and all unused collateral is returned to the payer. The fee and collateral
return values are checked against the serialized body, not estimates.
`collateralInputLovelace` is the total selected UTxO value;
`collateralAtRiskLovelace` is the maximum forfeiture if phase-2 validation
fails, and `collateralReturnLovelace` is the return amount in that case.
These are distinct from the 5 tADA refundable vault reserve. Normal success
still spends the network fee but does not consume the collateral input.

Recovery requires the **original payment key** and two distinct confirmed
pure-tADA wallet inputs. A wallet that rotates its displayed receive/change
payment key must use its original funded account/key when recovering; a
different payment credential is deliberately rejected even if the stake
credential matches. Preserve the original wallet access and the public
recovery receipt. No private key or seed should be passed to Dyad's CLI.

### Charge validity under provider latency

Charges independently require the last confirmed vault out-ref to be explicitly unspent via Koios `utxo_info` (`is_spent === false`), in parallel with wallet/protocol reads. A fresh verified Preprod tip then anchors construction; a changed epoch or regressing tip fails closed. The charge validity interval is at most 120 slots (120 seconds, unchanged validator), cut off by the authorized expiry and not before the due time. At least 50 slots of local wall-clock validity must remain before signing/persisting a new charge; the runner and submitter recheck 15 and 10 slots respectively before attempting to send. An already persisted signed transaction is never regenerated on an uncertain result; expiry plus 120-slot margin requires independently absent transaction and explicitly unspent original confirmed vault before releasing pending state. Member open/cancel retain the existing 90-slot interval. Provider outage/ambiguous response never proves absence.
