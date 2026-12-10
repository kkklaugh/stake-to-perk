# Finite dual-credential stake subscription

## Mechanism

This branch is a new implementation of the Dyad concept (separate payment and
stake authority). It does not import code or private data from an older Dyad
repository. A [CIP-19](https://cips.cardano.org/cip/CIP-0019) key/key base
address combines the member's payment verification-key hash and a creator
plan's independent stake verification-key hash.

- **Member payment key:** can spend all UTxOs at the hybrid address. A join
  is an ordinary output, not a contract lock. Exit selects the exact live
  hybrid UTxOs and returns their full value less network fee to the member's
  own change address. It needs no creator signature, Settings reference,
  historical eligibility or permission. No key is transferred.
- **Creator stake credential:** the creator registers it, delegates to a
  pool and (in this demo) delegates voting to Always Abstain. It controls
  stake delegation, applicable governance delegation and actual protocol
  rewards attributed to the stake account. It does not spend member
  principal. Rewards and governance remain subject to Cardano rules;
  there is no promised return. Creator uses a separate test account per plan.
- **Creator/admin payment key:** funds its own Settings NFT and a singleton
  plan ledger. This key attests exact historical eligibility; it never
  authorizes the member's principal withdrawal.

## Plan and term

The creator publishes immutable minimum lovelace, first opening block height,
blocks per period, and 1–12 periods in the registry datum. The stake credential
and creator credential are immutable. Period numbers are zero-indexed.
Membership periods use scheduled Cardano **block heights**, not staking
reward epochs. For period p, the opening point is the end of block
firstHeight + p × periodBlocks. A finite plan has no automatic rollover
beyond its published term. An earned entitlement can be redeemed once later;
exiting does not erase a previously counted opening balance.

The Preprod source looks up the exact opening block hash/epoch/slot after a
two-block confirmation buffer (testnet policy, not consensus finality),
paginates complete address transaction history through a known tip, and
replays UTxO creation and consumption ordered by block/transaction index.
The current UTxO set is used **only as a completeness cross-check**. It is
never a substitute for opening history. If block/transactions/ordering are
missing, script/collateral transactions are unsupported, or replay disagrees,
status is **pending**. No issue is permitted from pending proof or a below-
minimum snapshot. The Preprod issuer does not accept fixture snapshots.

## Aiken registry

`plan_anchor` mints one unique `plan` NFT from the creator's seed, signed by
the creator, with an empty initial plan state. `membership` is parameterised
by its policy and the authentic ContractsLibrary Settings NFT. It spends and
recreates the exact same registry NFT/value at the same address, with the
same immutable terms. Grant is an issuer-authorized historical attestation:
exact planned height, epoch/hash, minimum and unique (member,period).
Redeem requires the corresponding member payment key and flips only that
entry from unredeemed to redeemed. Duplicate grant/redemption is rejected.
The Settings `pause_protocol` flag gates both grant and redemption.

The validator cannot query old chain history; the creator's on-chain
signature attests the verified provider result. This is an explicitly trusted
issuer, not a cryptographically trustless historical oracle. A malicious issuer
can misattest or refuse an entitlement; it cannot custody the member's UTxOs.
The single growing registry is intended for this small test demonstration,
not high-concurrency production. Registry funds are creator funds, never
members' stake. No claim token or payout ADA is needed: a recorded entitlement
is the off-chain access right.

## Lifecycle and evidence

1. Register/delegate the plan stake credential, launch Settings, publish terms.
2. Member joins at their hybrid address; immediately see both credentials.
3. Until scheduled opening history is verified: pending. If minimum met:
   creator grants one entitlement; member redeems one time.
4. Member withdraws independently, including while Settings is paused.
5. Next opening below minimum means no renewal. If it has not occurred or
   history is unknown, pending. Previous earned rights remain historical.

Epoch fixtures simulate historical stake counted before exit and later possible
rewards from that stake. They do not promise actual rewards or timing and do
not enter the Preprod eligibility path. Actual reward withdrawal is built only
if the plan account reports a positive available balance. No mainnet.
