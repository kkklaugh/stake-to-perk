# Stake to Perk · Dyad stake subscription

A **finite creator subscription built on separate Cardano payment and stake
credentials**. Members support creator delegation/rewards while retaining
their own ability to spend their principal. This branch implements the Dyad
concept anew, not a renamed copy of an older repository. Earlier gift-card
scaffold and validated example remain in Git history and as legacy tests;
the core feature here is a normal CIP-19 dual-credential address, not a
gift-card contract.

Team/repository owner: [kkklaugh](https://github.com/kkklaugh) (GitHub handle).

**PREPROD/DEVNET ONLY.** No real ADA, custody, promised yield or transfer of
private keys. The creator's separate stake credential directs delegation,
applicable vote delegation and any actual rewards; the member's own payment
key authorizes UTxO spending. Exit returns all hybrid value minus chain fee,
with no creator, Settings or qualification approval.

## Run

Requirements: Aiken 1.1.24, Node.js 22+ with npm, just; on Linux/WSL install
Yaci DevKit 0.12 (`npm install -g @bloxbean/yaci-devkit@0.12`).

```sh
just build
CARDANO_INIT_REQUIRE_DEVNET=1 just test
```

The strict flag prevents a skipped devnet from passing. The complete suite
checks the project's Aiken validators, deterministic history/epoch fixtures,
MeshJS/CIP-30 tests and real local Yaci transactions. First-run Yaci downloads
are large; use a disposable space-free `STAKE_TO_PERK_YACI_HOME` if the path
contains spaces. Ports 8080/10000 must be free.

### One-command Preprod frontend

Copy `.env.example` to ignored `.env.local` if supplying a
**BLOCKFROST_PROJECT_ID** (Preprod) or **KOIOS_TOKEN**. Koios public history
is used for opening-point proof; if inaccessible, qualification is pending.
No key is placed in browser assets. Anonymous Preprod Koios is rate-limited.

```sh
just frontend
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173) in a CIP-30-capable
browser; choose independent Preprod test accounts. The server is loopback
only, not an internet service. Set `PREVIEW_ONLY=1` to block submission
server-side and hide signing, or `FRONTEND_PORT` for another local port.
Provider/chain and wallet UTxOs are checked before preview. Preview and explicit
test-wallet signature/submission are separate actions.

1. Creator: register/delegate a dedicated stake credential, launch actual
   Settings, then publish a finite plan (minimum, first opening block,
   periods and blocks per period). Refresh to confirm the registry.
2. Member: connect a different test wallet, preview/send a normal test output
   to the derived hybrid address. The two credentials and rules are shown
   before signing.
3. Select the period index. Current balance is shown separately from the
   scheduled opening's historical eligibility. Unknown opening/history is
   pending. The creator may preview a grant **only** after verified
   historical minimum; no checkbox is a staking proof.
4. Member redeems the issued entitlement once (off-chain studio access).
5. Withdraw all principal from that exact hybrid address at any time. After
   exit, a later opening below minimum cannot renew. A past entitlement is
   not erased by exit.
6. Creator can inspect actual stake account data and preview reward withdrawal
   only when the provider reports actual available rewards. No reward is
   fabricated for a zero or unavailable balance.

The built-in browser wallet API may not discover a custom hybrid address.
The exit builder uses confirmed provider UTxOs and the member payment key,
not CIP-30's displayed balance; it can build with no ordinary wallet UTxOs.
Whether a particular extension signs such an unusual input is a separate
compatibility question. The programmatic MeshWallet signing path is exercised
in the devnet/deployment test; do not import any recovery phrase into the app.

## Core protocol

[CIP-19](https://cips.cardano.org/cip/CIP-0019) key/key base addresses are
derived from the member's public payment hash + the creator's plan-specific
public stake hash. No script locks principal. The creator uses their own stake
account for registration, delegation, and applicable governance delegation
(the demo selects Always Abstain). Rewards can be delayed by ledger snapshots;
the app does not estimate yield.

The creator publishes an immutable one-shot plan registry NFT. Aiken's
`plan_anchor` and `membership` keep a single finite registry with one entry
per member and period; the creator attests opening history, and only the
member's payment signature marks that entitlement redeemed. Grants and
redemption read the official ContractsLibrary Settings NFT and reject pause.
Principal exit intentionally does not read that NFT or the plan registry.

Qualification uses scheduled **block height openings**, not the staking
reward epoch itself. Koios's historical address transactions are replayed
through an exact verified block (two-block testnet confirmation buffer).
Current UTxOs cross-check completeness, but cannot replace the historical
opening balance. Any missing or unreliable data must be pending. The creator
is a trusted historical attestor; Plutus cannot independently retrieve old
indexer history. [Specification](spec/subscription.md).

Deterministic epoch fixtures demonstrate no automatic renewal after withdrawal
and the possibility that an already-counted old stake snapshot still produces
later rewards. This is simulation, not evidence of paid Preprod rewards.

## Verified Windows / local WSL, 2026-12-11

- `just build` passed (Aiken and MeshJS). `CARDANO_INIT_REQUIRE_DEVNET=1 just test`
  passed, **22/22 Aiken**, **22/22 off-chain** checks and 1 actual Yaci E2E (no skip).
- The E2E used two distinct disposable wallets and a real node: stake+vote
  certificate, Settings, plan registry, 8 tADA join, grant/redeem once, pause
  Settings and member-only exit. Principal output equalled 8 tADA minus the
  actual fee, with no live hybrid UTxOs remaining. The creator could not spend
  the member's hybrid UTxOs; the member could not withdraw creator rewards.
- Within the strict E2E, opening snapshots/epoch transitions are documented
  **fixtures** (not actual historical Yaci or Preprod snapshots). Below-minimum,
  missing history, no later renewal, and retained prior snapshot eligibility
  were checked. The join/exit and ledger transactions themselves were real.
  Local-only join `d7846d8358b52f3819db4d81843b6df32af75ed18988c6a986a54ec1f07bd324`,
  exit `ea45d91918f5f813d940f973d1a06e0c5027784fbb4fc9a3d70a5ec2c63540a0`.
- `just frontend` passed an HTTP smoke in Preview-only mode, confirmed actual
  Preprod chain tip, assets, wrong-network/empty-wallet guard and HTTP 403
  for submission. Real extension signing/phone acceptance is still separate.

## Preprod evidence

The earlier main commit's [legacy gift-card deployment](deployments/preprod.json)
is retained as prior evidence only, **not** proof of this subscription branch.
Confirmed subscription deployment identifiers and join/exit transactions will
be recorded separately as `deployments/preprod-subscription.json`.
No unconfirmed future reward or opening snapshot is reported as real.

**2026-12-11 Preprod attempt:** the disposable creator wallet did not receive
confirmed faucet tADA during the bounded 15-minute wait; its in-memory keys
were discarded. No subscription Preprod transaction was submitted. A new
funded disposable test wallet is required for the public-chain demonstration.
The local Yaci join/exit and subscription round above are actual verified
devnet transactions, not Preprod deployment evidence.

```sh
just deploy-preprod
```

This test-only command generates two disposable independent wallets in memory.
Use just the printed public creator address with the official free
[Preprod faucet](https://docs.cardano.org/cardano-testnet/tools/faucet/).
It waits for confirmed test ADA, then attempts registration/delegation,
Settings, publication, real join and historical entitlement if opening
history is available, one-time redemption and unconditional principal exit.
It records public evidence progressively, never saves keys, and does not wait
for an actual reward epoch. A pending next opening or absent rewards is
explicitly labelled. It never overwrites an existing deployment record.

## DevX and original work

Root commit [8c1547f](https://github.com/kkklaugh/stake-to-perk/commit/8c1547f57a85057f1c3903f658098bdb5903722e)
was generated using SHA-256 verified cardano-init 0.6.1:
`cardano-init --name stake-to-perk --on-chain aiken --off-chain meshjs --devnet yaci --contracts-library`.
The verified legacy main is `0a69720269d7650f94dbc60f12c69dabf65efc70`.
This work is isolated on `feat/dyad-stake-subscription`.

Dependencies: Aiken stdlib v4.0.0, `contracts-library-aiken v0.1.0` and
`@contracts-library/meshjs 0.2.0` (beta, unaudited). The actual Settings
NFT is launched and updated by the official SDK, and read by the Aiken
membership validator. MeshJS 2.0.1 builds Cardano transactions. See
[Koios API](https://koios.rest/api.html) for historical sources.

## Limitations

Single registry with limited intended membership/term size; trusted issuer
and provider, not a historical trustless oracle. No prod deployment or actual
perk delivery server. The stake account must be registered/delegated; effective
reward accrual is subject to protocol epoch rules. Actual reward withdrawal
cannot be claimed until testnet rewards exist. User-facing wallet extension
signature compatibility and phone test are separate from programmatic on-chain
proof. No real or personal wallets.
