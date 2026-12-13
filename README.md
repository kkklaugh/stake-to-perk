# Stake to Perk · Dyad stake subscription

A **finite creator subscription built on separate Cardano payment and stake
credentials**. Members support creator delegation/rewards while retaining
their own ability to spend their principal. This project implements the Dyad
concept anew, not a renamed copy of an older repository. Earlier gift-card
scaffold and validated example remain in Git history and as legacy tests;
the core feature here is a normal CIP-19 dual-credential address, not a
gift-card contract.

## Team

**uniSerVity** (solo) · [Business pitch (PDF)](docs/pitch.pdf)

- [kkklaugh](https://github.com/kkklaugh) — participant and repository owner (public GitHub handle).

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

The frontend opens in **Membership**: connect, choose a stake amount,
check your membership and redeem an issued perk, or withdraw your stake.
**Creator tools** contains plan setup, perk grants, rewards and advanced
status controls; **How it works** explains the separate rights and links to
the actual public Preprod evidence. Technical details expand on demand.
The loaded two-period demonstration plan is now completed: preview-only
mode can demonstrate joining, but no new perk will be earned in that plan.
#### Quick review (no wallet or test funds required)

```sh
git clone https://github.com/kkklaugh/stake-to-perk.git
cd stake-to-perk
git switch --detach SUBMITTED_COMMIT_SHA  # replace with the full SHA from the final submission
PREVIEW_ONLY=1 just frontend
```

If you are not reviewing a pinned submission, you can omit the checkout step
to inspect the default branch.

On Windows run the commands under Linux/WSL using the required tool versions.
Open the local URL above, select **How it works** and follow the actual
Preprod transaction links and the 8 tADA / 0 tADA opening proof. **Membership**
shows the completed public plan. Connect only an independent Preprod account
if you want to check your own address or build an unsigned preview; a funded
account is needed to preview a join. Preview mode blocks submission on the
server. No hosted frontend, account sign-in, or private key is required to
inspect the completed demonstration.

#### Creator website integration (read-only)

Use the [creator API and example](docs/creator-api.md) to display the verified
public Preprod plan from another page without connecting a wallet. This slice
does not authenticate members or unlock content.

#### Run your own fresh plan (two funded Preprod test accounts)

The public plan has ended and its disposable signing keys were destroyed.
Do not try to sign as that creator. Instead, stop the preview server, run
`just frontend` with `PREVIEW_ONLY=0`, and open the same local URL. Use two
separate disposable Preprod wallet accounts, funded from the free testnet
faucet; allow funds for creator deposits, both accounts' transaction fees,
and the member stake. Do not use a personal or mainnet wallet.

1. **Creator tools**: connect your creator account and select **Use my own
   test plan**. This selects a new local session, not a chain deletion.
2. Preview and explicitly approve registration/delegation (or change
   delegation if already registered). Wait for the transaction to be
   indexed, then select **Refresh chain status**. Confirm it reports a
   registered and delegated stake account.
3. Preview/approve **setup** to launch ContractsLibrary Settings. Wait for
   its confirmation and refresh. Choose the minimum, period length, number
   of periods, and a first opening sufficiently far in the future (30 or
   more blocks is a practical manual-test starting point, not a time
   guarantee). Preview/approve publication, then refresh until the registry
   is confirmed.
4. Disconnect the creator; connect your separate member account in
   **Membership**. Preview and, if you want to exercise real Preprod
   signing, approve a stake at or above the plan minimum. Inspect the
   confirmed balance and both rights under **What happens to my ADA?**.
5. At the first opening plus the confirmation buffer, select **Refresh**.
   Eligibility must show the actual opening balance; `pending` is expected
   until the block/history is confirmed. Copy the member's testnet change
   address from **Wallet details**. Reconnect the creator, select the same
   period and paste that address in **Grant a member perk**. Approve the
   grant and wait for confirmation.
6. Reconnect the member, refresh, and redeem the issued perk once. Preview
   withdrawal and explicitly approve it before the next period opens if
   checking non-renewal. Refresh after the next opening to see the new
   opening balance below minimum. The old period remains recorded.

Wait for chain confirmation between dependent actions. If a wallet extension
cannot sign the hybrid-address withdrawal, the actual programmatic MeshWallet
path is verified by the strict Yaci integration test and the recorded Preprod
round; do not claim unsupported browser signing worked. The local server
holds the selected plan in memory. Keep it running and return test principal
before resetting the session or restarting; restarting reloads the public
completed demonstration. On-chain payment rights are independent of this
server. It is not an internet-facing or multi-user service.

The creator may inspect confirmed rewards, but withdrawal is only possible
when the provider reports actual available rewards; none are fabricated.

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
  for submission. A post-deployment preview-only smoke also loaded the live
  Preprod plan, Settings, stake account and redeemed registry, with opening
  balances of 8 tADA and 0 tADA for periods 0 and 1 respectively. No signature
  or transaction submission took place during this frontend check. Real
  extension signing/phone acceptance is still separate.
- Member-first UI browser smoke: default member view, creator and proof tabs,
  real deployment links, 390px responsive layout without horizontal overflow,
  and a synthetic read-only CIP-30 fixture using the public demo address.
  It displayed the actual redeemed period 0 and below-minimum period 1,
  then cleared wallet state on disconnect. No signature or submission.

## Preprod evidence — actual complete subscription round

A [second independent Preprod replay](docs/preprod-replay.md) confirms the
full cycle with new test wallets, including 8 → 0 tADA opening balances.
The default demo below remains the plan preloaded in the frontend.

**Confirmed on 2026-12-11 (Taiwan time)** using two independent, disposable
local test wallets. The earlier main commit's [legacy gift-card deployment](deployments/preprod.json)
is retained as prior evidence only; the following is the new subscription.
[Public deployment record](deployments/preprod-subscription.json) includes
actual plan terms, IDs, block points, and transaction hashes; no secrets.
The previous faucet wait expired without funds; an explicitly authorized
independent test wallet subsequently funded this fresh demonstration.

### Published scripts and credentials

| Role | Confirmed address / credential | Policy ID |
|---|---|---|
| ContractsLibrary Settings | `addr_test1wz5msa3wtkwr78sfn07r7zyyv8j79uhw7q7tts4adlqxswq9m46g9` | `a9b8762e5d9c3f1e099bfc3f088461e5e2f2eef03cb5c2bd6fc06838` |
| Subscription registry | `addr_test1wzjg4jy3qkgdytgqmcnh3n8w30lf2gqa2drvs8yvpvunchgrzulz3` | `e7f38453b4b8282a9a2799b59ac240f4896e58e3b2c0ce20793e881b` |
| Member hybrid base address | `addr_test1qpfej5yahx4rzsmfdvd6xvt4m3rlfqhj5dlsved2kkfsw6tp3cff6va0qmp5nh3pay3w99qahwhse000paafae4yaxps97uz6l` | Normal key/key CIP-19 address (not a script) |
| Member payment key hash | `5399509db9aa3143696b1ba33175dc47f482f2a37f0665aab5930769` | Independently authorizes principal spending |
| Creator plan stake key hash | `618e129d33af06c349de21e922e2941dbbaf0cbdef0f7a9ee6a4e983` | Rewards, pool and voting delegation |
| Creator reward address | `stake_test1upscuy5axwhsds6fmcs7jghzjswmhtcvhhhs7757u6jwnqcl98gk7` | Registered and delegated |

Selected pool: `pool1945cfqzmy2qe2z59mfdwm7jwqtucncfee5xkd8f4wu97zr8xuys`. The real registration transaction includes stake
registration (2 tADA deposit), pool delegation and `drep_always_abstain`
vote delegation, independently confirmed from the certificate list.

### Confirmed Preprod transactions

| Action | Block | Transaction |
|---|---:|---|
| Independent test wallet funding (100 tADA) | 5513975 | [Funding transfer](https://preprod.cardanoscan.io/transaction/eed63ad58843c1122f41bea7556c4d0c3f1a33ec6bc8fc97aa9fb639657e7c7b) |
| Prepare two independent test accounts | 5513976 | [Funding split](https://preprod.cardanoscan.io/transaction/4ea44e800c69888caf32b8f6196a98f0258ee13f8ac2c2c879eac8a1a3111e00) |
| Stake registration, pool and vote delegation | 5513977 | [Certificates](https://preprod.cardanoscan.io/transaction/a81896589f634bc6978db0a4b0b0f9d41846c0c4c4c0bc467a3f1e47c320bcda) |
| ContractsLibrary Settings | 5513978 | [Settings launch](https://preprod.cardanoscan.io/transaction/c77232a24e975f46affd0dfd3162c0e27a16b152f22d856fc462bb6e0f8b2e3f) |
| Immutable plan registry | 5513979 | [Plan publication](https://preprod.cardanoscan.io/transaction/2ae5db5beef572c20ac30477779698980923a8d9339adc40fa1e1bdf0fe2c591) |
| Member joins hybrid address (8 tADA) | 5513980 | [Join](https://preprod.cardanoscan.io/transaction/8fdea10fb7792bf0c29cbf51064291ace5efe780cab38111be09c516b09653aa) |
| Historical snapshot entitlement grant | 5513989 | [Grant](https://preprod.cardanoscan.io/transaction/7b928c662e73413d067e24401668342ed68e308ec9bb2e6952ed4e01157e01be) |
| Member consumes single-period entitlement | 5513991 | [Redeem](https://preprod.cardanoscan.io/transaction/8ed98b0b4cf7174110998cd13e34b6d1d373ee61bdbda3d7fc45ed4afaaff265) |
| Member-only principal withdrawal | 5513992 | [Exit](https://preprod.cardanoscan.io/transaction/bd456cbf570133af4ded0062575d50b8d794bd84722c1c234cce8fad9e88168d) |

The member's 8 tADA normal key/key output was the only consumed input in
exit. The returned output was **7.834719 tADA**, i.e. all principal less
**0.165281 tADA** actual network fee, with the member payment credential and
no creator recipient. The hybrid UTxO set was independently checked empty.
Grant and redeem Plutus validity were checked; the live registry contains
exactly one redeemed entry for period 0. The older strict Yaci E2E additionally
proved exit works while Settings is paused and repeat redemption is rejected.

### Historical eligibility: actual, not fixture

Plan minimum 5 tADA; first opening block 5513986; two periods of 12 blocks.
Both real opening points were checked after the two-block buffer. Historical
replay of the same member address proved:

| Period | Confirmed opening height | Opening balance | Status |
|---|---:|---:|---|
| 0 | 5513986 | 8 tADA | Eligible, granted and redeemed once |
| 1 | 5513998 | 0 tADA | Below minimum; does not renew |

Period 0 block hash: `4bf918ed4fb8739d9a1205148a35626db23525f08bb3047708b0cc9d8516982f`.
Period 1 block hash: `512370736b05212caf0108fed0707a1a59ba25fcb2a4f762dc33202f95b101e1`.
After exit, an independent re-query still gives the historical period 0
balance of 8 tADA **despite current balance zero**. These are real planned
block-height snapshots from Preprod Koios, in epoch 330, not staking reward
epoch snapshots. The deterministic epoch reward timing fixture remains separate.
Actual stake account is registered and delegated; available rewards observed
were 0. No real reward withdrawal is claimed or awaited.

The remaining **84.242492 tADA** was returned to the authorized source test
wallet ([return 1](https://preprod.cardanoscan.io/transaction/591cd201d2294434b6217fe689eab7227c282873b05e4978114a5cfdc6720169),
[return 2](https://preprod.cardanoscan.io/transaction/95f416f39247618b5838b39b5ab036093d78105ff137af3bf7b494a99768047a)). Creator-paid
registry, Settings and stake-registration deposits plus testnet fees account
for the deployed chain state. All demonstration keys were discarded and no
personal wallet, real ADA or mainnet was used. The public plan is a completed
finite example, not a reusable signing wallet; choose a new dedicated test
plan in the frontend for additional transactions.

### Reproduce a test deployment

```sh
just deploy-preprod
```

This generates two disposable independent test wallets in memory. Only the
printed public creator address may be funded while the process is active,
using the [official free Preprod faucet](https://docs.cardano.org/cardano-testnet/tools/faucet/)
or an explicitly authorized independent Preprod test wallet. Optional
`PREPROD_RETURN_ADDRESS` specifies the testnet origin for unused tADA (default:
official Preprod faucet); `PREPROD_FUNDING_WAIT_MINUTES` controls a bounded
1–30 minute wait. The command records public confirmations progressively,
never persists keys or overwrites an existing deployment record. It does not
wait for actual reward epochs. The tracked public demonstration record must
be preserved; use a separate test checkout without that record for a new
one-time deployment.

## DevX and original work

Root commit [8c1547f](https://github.com/kkklaugh/stake-to-perk/commit/8c1547f57a85057f1c3903f658098bdb5903722e)
was generated using SHA-256 verified cardano-init 0.6.1:
`cardano-init --name stake-to-perk --on-chain aiken --off-chain meshjs --devnet yaci --contracts-library`.
The verified legacy main is `0a69720269d7650f94dbc60f12c69dabf65efc70`.
The subscription development history is retained on `feat/dyad-stake-subscription`.
This revision includes the membership frontend and the read-only creator API.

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
