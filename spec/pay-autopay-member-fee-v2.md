# Dyad Pay member-funded network fee policy v2 (Preprod only)

This is a **separate Aiken validator and minting policy**, not a revision of the
existing keeper-funded policy. No mainnet deployment or actual transaction
has occurred while implementing this validator. Preserve v1 compiled code,
policy/address pins, receipt decoding and independent owner recovery. Existing
v1 vaults are not reinterpreted, migrated or newly enrolled under v2.

## Money and authorization invariants

- Fixed ledger reserve (R=5,000,000) lovelace; fixed charge-fee ceiling
  (C=1,000,000) lovelace per installment.
- Member signs once for up to (N=1..6) installments of full agreed price
  (P) (minimum 2 ADA, immutable original merchant).
- Original ten-field Terms constructor unchanged. Vault constructor appends
  fifth field at index 4: `fee_remaining` (Int). Mint and spend redeemers
  unchanged. State NFT uses same deterministic seed algorithm under **new**
  policy; old and new NFT units differ.
- Enrollment value = (R + N*P + N*C), plus independent opening transaction
  network fee paid by member. Initial fee remaining (F=N*C). All three
  components must be displayed separately. The fee budget is refundable,
  not an upfront platform fee.
- Genuine current locked value = (R+(N-paid)*P+F); (Fge (N-paid)*C),
  and (mathrm{paid}le N*C-Fle mathrm{paid}*C). Every actual positive
  body fee is constrained to ≤ C and deducted from F only, not the fixed
  ledger reserve or merchant installment.
- A charge has one normal input (the authenticated vault), successor with
  exactly one NFT and immutable terms, and a plain pure-lovelace output of
  exactly (P) to the merchant. Two visible outputs only. No reference
  inputs, extra normal key inputs, mint/burn, withdrawal, certificates,
  votes, proposals, treasury amount or donation. Due/expiry/120-second
  validity bound and next-due update unchanged. Strict value balancing:
  input value = successor value + P + actual declared network fee.
- The keeper supplies **separate collateral only**. No normal keeper funds
  or change. Need verify exact serialized body/witnesses, local Plutus eval,
  fee fixed-point estimate, separate confirmed pure collateral owned by
  keeper, actual phase-2 collateral at risk ≤2 ADA and exact remainder
  returned to same keeper wallet. Cardano's Plutus context does not expose
  collateral or bootstrap-address activity; protocol and offchain guard must
  enforce actual serialized one-input/two-output shape and reject unexpected
  transaction fields. Any invisible legacy transfer cannot extract vault
  value because the visible exact outputs + declared fee already consume it.
- Onchain fee field is **actual declared ledger network fee**; no fee
  markup can be sent to keeper. A malicious submitter could burn an
  unnecessarily large declared fee up to C. The production keeper must
  compute minimum defensible fee; no script can query future fee parameters
  to establish the network minimum. If actual fee exceeds C, fail closed:
  no debit, no entitlement, owner can still refund.
- Member may cancel at any time using original signer; exact full refund
  (R+(N-paid)*P+F), no cap penalty or retained member fee. Owner pays
  cancellation network fee separately as in v1. Requires a separate fee
  funding output and collateral; preserve independent recovery tool and
  disclose the need for a usable wallet. A completed/cancelled vault's last
  confirmed paid interval remains eligible until expiry. Confirmed revenue
  counts P, never fee reserve, ledger reserve, or network fee.

## Exact compiled pins

Aiken v1.1.24+bacbeb3, locked dependencies, script code 4252 bytes after
period parameter. Mint/spend/else are identical per period.

| Period | Policy | Testnet script address |
|---|---|---|
| 300000 ms (5 minutes) | ee21cdcc7d09dc0198c0683282f8f41196a94168aa06da8162b02934 | addr_test1wrhzrnwv05yacqvccp5r9qhc7sged22pdz4qdk5pv2czjdq78ch3n |
| 2592000000 ms (30 days) | 314dcd30549f97de5d93d15cbd559597d425fcc314efc4175e86e83b | addr_test1wqc5mnfs2j0e0hjaj0g4e024jktagf0ucv2wl3qht6rwswcf9gmxx |

Legacy v1 pins re-derived and unchanged: a5b0b29a507bb148450acf5be1f40cc14278dfe2d0cc0effc624a60b (accelerated), 427435c967d0411e8ce7e5632976d9adbdd841b59b7dccad9f43c35c (normal).
Build integration must isolate both policies from legacy subscription
blueprint, preserving old `autopayCode` for existing receipt recovery and
using the distinct member-fee blueprint/policy for new enrollment.

## Acceptance

`cd on-chain && aiken check -m 'pay_autopay_member_fee.{..}'` passed 26/26
unit fixtures. Includes both periods, two successful charges with exact
actual fee, twice at maximum fee, zero/above cap, changed body fee, altered
remaining fee, unauthorized/early/late/duplicate charge, extra inputs,
outputs, withdrawal, reference input, donation and merchant datum, malformed
initial fee budget, wrong refund, completed/partial/expired refund.

This proves the validator context logic, **not actual transaction serialization,
collateral behavior, scheduler, real ledger inclusion or economic viability**.
Before any public rollout, implement/audit the distinct offchain fixed-point
fee builder, run both periods against actual local Plutus transaction
evaluation, include malformed serialized body controls and cancel recovery,
then fresh actual 30-day Preprod open, debit and refund with user-approved
bounded test funds. Never treat the old keeper-funded test as evidence for
new member-funded policy, and never enable Mainnet on this evidence.
