# Stake to Perk

A Cardano DevX hackathon prototype: **one eligible member, one creator perk.**
A creator attests a demo membership, issues a unique on-chain ticket, and the
bound member claims it exactly once. The receipt can unlock an off-chain
studio-access benefit. There is no promise of rewards, yield or auto-renewal.

**Testnet only.** Eligibility is explicitly creator-attested test data, not
a proof of actual delegation, staking rewards, or personal stake. The issuer
escrows 5 test ADA for the ticket and receives it back on claim; the member's
staked principal is never transferred. Members pay testnet transaction fees.

Team/repository owner: [kkklaugh](https://github.com/kkklaugh) (GitHub handle).

## Quick start

Requirements: Aiken **1.1.24**, Node.js **22+** with npm, and `just`. Linux/WSL
is recommended for Yaci (the native CLI does not support Windows). Install
Yaci DevKit **0.12** for the real local integration test:
`npm install -g @bloxbean/yaci-devkit@0.12`.

From the project root:

```sh
just build
just test
# Require a real devnet; a missing CLI or blueprint is a failure:
CARDANO_INIT_REQUIRE_DEVNET=1 just test
```

The test target builds the blueprint, checks the project's own Aiken tests and
MeshJS/browser unit tests, and starts, exercises and stops an ephemeral Yaci
devnet. If Yaci is not installed, the scaffold's devnet path prints a skip
unless the require flag is set. A skip is **not** an E2E pass. Run with free
ports 8080 and 10000 and a disposable/local devnet environment. First-run downloads can take several minutes. If the checkout path has spaces, Yaci uses a disposable space-free temp folder; set `STAKE_TO_PERK_YACI_HOME` to a dedicated space-free absolute path to reuse cached binaries.

### Frontend: Preprod, one command

Optionally copy `.env.example` to the ignored `.env.local` at the root
and set **BLOCKFROST_PROJECT_ID** (a Preprod project ID) **or KOIOS_TOKEN**
(a free Koios token). Without a key the server attempts anonymous Preprod
Koios (which is subject to rate limits). The key stays in the local Node
process, not browser assets. No recovery phrase is requested or stored.

```sh
just frontend
```

Open [http://127.0.0.1:4173](http://127.0.0.1:4173). Use an independent
funded Preprod CIP-30 test wallet (e.g. Typhon). A script transaction needs
separate test-ADA UTxOs for fees/collateral; do not select a mainnet wallet.
Connect reads public data only. Preview creates an unsigned transaction;
submission requires a second click and wallet approval. You can stop at
the preview. A wallet's Preview/Preprod distinction is verified by actual
Preprod UTxOs before building.

1. If no published Settings deployment is loaded, preview and initialize one
   with a test wallet, sign, and refresh until confirmed.
2. Confirm the sample eligibility and issue a ticket to a test member address
   (or leave blank to use the connected test wallet for a self-demo).
3. Connect the designated member account, refresh chain status, preview and
   claim. The one-time ticket is consumed and the creator escrow returned.
   The interface only reports confirmed after the provider observes the claim
   and the original ticket is no longer unspent.

For a phone layout preview on a trusted local network, the optional
`FRONTEND_HOST=0.0.0.0` binds the server beyond localhost. WSL networking,
Windows firewall and wallet injection depend on the host and phone browser;
do not expose this unauthenticated single-session demo to the internet.

## Cardano DevX integration

- Root commit
  [`8c1547f57a85057f1c3903f658098bdb5903722e`](https://github.com/kkklaugh/stake-to-perk/commit/8c1547f57a85057f1c3903f658098bdb5903722e)
  is the official generated scaffold, using the SHA-256-verified Windows
  [cardano-init v0.6.1](https://github.com/input-output-hk/cardano-init/releases/tag/v0.6.1):

  ```sh
  cardano-init --name stake-to-perk --on-chain aiken --off-chain meshjs --devnet yaci --contracts-library
  ```

- **Real ContractsLibrary reuse:** pinned
  `input-output-hk/contracts-library-aiken v0.1.0` and
  `@contracts-library/meshjs 0.2.0`. The on-chain claim calls the library's
  `get_settings_datum` against the authentic, parameterised Settings NFT;
  the SDK deploys/updates it using the official Settings parts. The current
  pause flag can stop claims. Both the contract library and this MVP are
  unaudited and experimental.
- **Own logic:** Plutus V3 member/issuer credential checks, exact pass burn,
  one-shot mint from issuer seed, and tagged refund of the creator deposit.
  See [the specification](spec/giftcard.md).

## Preprod deployment

**Confirmed on Cardano Preprod on 2026-12-10 (Taiwan time).** The launch,
issuance and claim transactions below were submitted and observed by the
Preprod provider. The example ticket is consumed; the Settings NFT remains
live and is loaded by the frontend. New test tickets can be issued in a
new local frontend session.

| Script | Address | Policy ID |
|---|---|---|
| ContractsLibrary Settings | `addr_test1wzegtt6g6jvdflmkkr8pjz22w0uvlmjadvzqz2llw5schgq5dphum` | `b285af48d498d4ff76b0ce19094a73f8cfee5d6b04012bff75218ba0` |
| Member-bound redeem | `addr_test1wzk45zrcd87qcn00vf6q8dn34quy723s6vefrzmz8ztr8hgzgwu8f` | `0c91ac46254b796c196ecc6da90e3d491656327544efe4ac3ea2cd59` (one-shot pass mint policy) |

- Settings launch: [`889b9337ddc2810891fa3e9fb4093f73e2cb6bbc39511fedc2b307a2c68a6e53`](https://preprod.cardanoscan.io/transaction/889b9337ddc2810891fa3e9fb4093f73e2cb6bbc39511fedc2b307a2c68a6e53)
- Ticket issuance: [`b9b336276fc5d712bfd05c1474e32601e2cc0e99b84758ef4e1a00098ff87337`](https://preprod.cardanoscan.io/transaction/b9b336276fc5d712bfd05c1474e32601e2cc0e99b84758ef4e1a00098ff87337)
- Confirmed claim / burn: [`eb520bf7be8664f60c5c03aad498afabffa4ef1215a9abeafe7e229cac3d7d6a`](https://preprod.cardanoscan.io/transaction/eb520bf7be8664f60c5c03aad498afabffa4ef1215a9abeafe7e229cac3d7d6a)
- Public parameters and transaction IDs: [deployments/preprod.json](deployments/preprod.json).

The policies and redeem address are parameterised; new tickets have new
policy IDs and validator addresses. The test-only Settings admin key and the
example wallets are not retained. This is not a production deployment.

To make a new test-only deployment from this project:

```sh
just deploy-preprod
```

This generates two throwaway wallets in memory and prints a **public** creator
testnet address to fund with the [official faucet](https://docs.cardano.org/cardano-testnet/tools/faucet/).
The command waits for confirmed test ADA and submits Settings, issue and claim
transactions. It writes only public script identifiers/transaction IDs to
`deployments/preprod.json`, never secrets; no real ADA. It refuses to
overwrite an existing deployment record. A retained public Settings instance
can support subsequent test tickets; the in-memory deployment admin key is
discarded after the demonstration.

## Verified locally (Windows + WSL)

- `just build`: compiled Aiken and MeshJS/TypeScript successfully.
- `CARDANO_INIT_REQUIRE_DEVNET=1 just test`: full aggregate suite passed on 2026-12-11 (Taiwan time), including an actual Yaci devnet run; no skip.
- Aiken: 11/11 validator checks passed.
- MeshJS and CIP-30: 15/15 unit checks passed (including all six wallet session tests).
- `CARDANO_INIT_REQUIRE_DEVNET=1 just test-integration`: actual Yaci devnet passed, not skipped. Two independent disposable wallets exercised a real Settings launch, issue, pause/unpause, successful claim with exact creator refund, and rejection of a second claim.
- `just frontend`: served the actual UI; the HTTP smoke confirmed the live Preprod Settings, page/assets, mainnet and empty-wallet rejection. Real browser-wallet approval/signing and phone hardware were not tested.
- Preprod: the three launch/issue/claim transactions were independently confirmed at block heights 5513177, 5513178 and 5513179.

## Repository layout

- `on-chain/`: Aiken validators and their unit tests; `blueprint/plutus.json`
  is generated by build.
- `off-chain/`: MeshJS 2 builder, ContractsLibrary Settings integration,
  tests, Preprod-only frontend server and static responsive UI.
- `devnet/`: generated Yaci lifecycle, smoke test and transaction E2E.
- `spec/`: protocol requirements and security boundaries.

## Known limitations

One campaign manifest holds a single ticket; this is not a global
anti-duplicate registry across different campaigns or a durable server
session. A creator can issue a new, distinct campaign, but a published pass
cannot be claimed twice. There is no expiry or creator reclaim for an abandoned
pass, no actual reward distribution or real-world perk delivery. No personal
wallets or mainnet assets should be used.
