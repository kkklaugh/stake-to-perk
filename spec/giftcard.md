# Stake to Perk: one-time creator perk

## Scope

A creator publishes one demo eligibility attestation for one member payment
key, issues a unique on-chain ticket, and the member claims an off-chain creator
perk (here: studio access). The claim transaction is the receipt. All amounts
and fees in this prototype are test ADA; it never reads or moves staking
principal or rewards. Eligibility is trusted creator-attested sample data,
not a live staking calculation or an oracle.

## Actors and assets

- **Creator:** attests membership, spends their own seed and escrows 5 tADA
  with the ticket. Receives the exact escrow back when claimed.
- **Member:** payment key fixed by the ticket validator. Pays the testnet fee
  and signs the one-time claim. Receives the off-chain perk, not an ADA payout.
- **Campaign admin:** controls a ContractsLibrary Settings NFT; its current
  `pause_protocol` boolean gates claims.
- **Pass:** exactly one native asset under a policy parameterised by the
  token name, issuer key and a unique one-shot seed UTxO. Its policy ID
  identifies the specific published entitlement.

## Validators

### `gift_card` mint (Plutus V3)

Parameters: `token_name`, `utxo_ref`, `issuer` payment key hash.
Redeemers: Mint (constructor 0) and Burn (constructor 1).

- Mint requires the unique seed among inputs, its payment credential to equal
  the issuer, the issuer in extra signatories and exactly +1 of the named
  asset (no additional asset under this policy).
- Burn requires exactly -1 of that asset.

### `redeem` spend (Plutus V3)

Parameters: `token_name`, `policy_id`, `settings_policy`,
`settings_token_name`, `member`, `issuer`. Datum is a public display hint;
identity and policy authority come from parameters, not the datum. Unit
redeemer. Rules:

1. The exact own input contains only lovelace and one matching pass asset.
2. The member payment key must be in transaction extra signatories.
3. A reference input holding the fixed ContractsLibrary Settings NFT must
   decode correctly and have `pause_protocol = False`.
4. Exactly -1 of the named pass must be burned under its policy.
5. A creator-key output must contain exactly the input's lovelace, no tokens,
   and the inline datum equal to this policy ID (unique refund tag).

The original seed cannot be spent twice, the original pass cannot be minted
again, and the spent ticket cannot be used as a live input again. The off-chain
builder checks current unspent outputs against the published issue transaction.
Claim confirmation is not inferred solely from wallet UI state.

### Settings (ContractsLibrary)

The official `settings_typed` script ships with
`@contracts-library/meshjs@0.2.0` and is driven by its launch/propose/apply
parts. The matching Aiken library is pinned in `on-chain/aiken.toml`.
The spend validator uses `get_settings_datum` on-chain and decodes the current
one-field record. The settings NFT policy/name are validator parameters.
The admin can propose a pause flag update then apply it after the configured
delay. The Yaci test exercises the actual Settings launch and updates.

## Transactions

| Action | Inputs / reference | Mint | Outputs / authority |
|---|---|---|---|
| Issue | Creator seed and funding | +1 pass | 5 tADA and pass at member-bound script; issuer signs |
| Claim | Live ticket, member fee inputs, Settings reference | -1 pass | Exact tagged escrow to creator, change to member; member signs |

The frontend refuses mainnet and verifies the CIP-30 wallet's UTxOs on Preprod
because Preview and Preprod share network ID 0. Preview creates an unsigned
transaction. Signing and submission are separate explicit wallet operations.

## Limitations

One published ticket is one campaign entitlement. This MVP does not implement
a global registry of human accounts or prevent a trusted creator from setting
up a new campaign with a new seed. It does not prove real stake/reward status,
auto-renew, lock members' ADA, return rewards, or deliver the off-chain benefit
itself. There is no expiry or reclaim if a member abandons an issued ticket.
Wallet switching is by payment key, not by a person's email or stake credential.
No personal wallets or real assets should be used on this unaudited prototype.
The official ContractsLibrary dependency is beta, not an audited production
deployment.
