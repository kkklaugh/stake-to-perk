# Stake to Perk V2 — Access & settlement policy
2026-12-22 · Preprod only

## Member access
- Never confiscate the ADA principal or introduce a principal lock. Join creates an exact hybrid output with the member's payment credential and the merchant's delegated staking credential.
- For the new join flow, access becomes eligible after the actual on-chain join transaction is confirmed by the indexer, and the qualifying outpoint remains unspent. This is separate from staking activation.
- Merchant can enable an optional, non-refundable one-time activation fee in the signed publication settings. It is estimated from finalized historical pool APR for the remaining current epoch plus the next epoch, i.e. only until the first active reward epoch. It is not a guaranteed reward. The member signs one transaction showing principal, fee paid directly to the merchant, and independent network fee.
- For a quoted fee below the minimum safe pure-ADA output, waive it entirely, never round it up. The merchant accepts that small or waived activation fees do not guarantee revenue. If the APR cannot be established for a paid quote, retry rather than invent a number. Near the epoch boundary re-quote paid activation.
- A server-authenticated, short-validity enrollment marker binds the member, merchant, tier and actual quoted fee. Verify the merchant's actual fee output before granting immediate access. Independent legacy joins can qualify via the historical snapshot; older positions under the default free merchant policy can qualify immediately after confirmation. Changing a merchant policy does not invalidate a verified new enrollment.
- Do not grant access based on a transaction hash, wallet address, old snapshot or client-side button alone. V2 wallet proof issues a 60-second bearer pass scoped to its merchant/tier/origin; access-check must independently re-read the live chain position. API errors are unavailable, not a false negative. Creator sites must enforce on their server; downloadable content cannot be revoked. This endpoint is the V2 same-origin proof interface, not a general external creator SDK.
- Exit is independent of the merchant and leaves the original principal spendable minus Cardano network fees. Eligibility is revoked when the spend is confirmed by the chain provider; previously earned staking rewards are unaffected.

## Revenue and accounting
- A join in N normally appears in Mark at N+1, becomes active at N+2, is calculated in N+3, and receives the first reward in N+4. The initial delay is not backpaid. The streaming counter reflects *estimated* yield from verified active stake for the current epoch only, not money credited by the protocol.
- Cardano pays actual delegation rewards directly to the merchant stake credential. Dyad does not custody, advance or pay rewards. Merchant withdrawal timing is their own choice.
- Monthly reporting is a separate next implementation: sum activation fees from verified enrollment outputs; attribute confirmed delegation rewards by earned epoch and spendable epoch, using the canonical historical stake distribution and per-member outpoint history. Exclude the merchant's own funds, prior rewards, non-subscription funds and unrelated reward types from subscription income. Keep pending estimates and confirmed credited rewards separate; reconcile late credits and never present historical APR as actual payout.
- Monthly allocation must not use current UTxO balance or reward account balance as a proxy for historical contribution. No fabricated earnings, automatic payout, or mainnet claim.

## Acceptance
- Both free and enabled-but-waived joins unlock after confirmed enrollment; pending transaction is not access.
- A payable activation fee requires an exact direct output to the merchant, in the same signed transaction as the full principal. Tampered payment or marker cannot grant instant paid access.
- The current reward timer starts only with verified active stake; an exit revokes access independently of the rewards pipeline.
- Legacy V1 is unchanged; existing V2 members retain exit capability. Public testnet only.
- The real first reward and per-member monthly report must be validated against chain data before claiming full financial settlement.

## Merchant revenue management (V2)

The merchant portal has a separate revenue view. The read-only endpoint matches the registered payment/stake pair and returns only aggregation of public ledger data, never member identities. It counts confirmed native V2 join receipts from bounded stake-account history; only exact currently unspent V2 positions contribute to the live principal and unique member counts. A member with several outputs is counted once at their highest tier. Current verified active stake, not-yet-active stake and unverifiable mature stake are separate. Historical direct activation payments must pass the authenticated receipt and exact merchant output checks, even after that output was spent.

The dashboard separately shows the stake account's actual available rewards, cumulative credits and withdrawals (including any non-Dyad rewards), verified cumulative V2 activation fees, and the estimated current epoch streaming fee from currently live verified active positions. The estimate does not include spent positions from the same snapshot and is not the final chain payout. No transfer is initiated by the panel. Merchant withdrawal remains in the wallet. Exclusive Dyad reward attribution by historical snapshot and monthly reconciliation remain to be verified against actual credited epochs. The member's portfolio no longer asks for a message signature just to show subscription status; the access proof API remains available for the protected service's actual access check.
