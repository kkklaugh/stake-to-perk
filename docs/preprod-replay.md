# Independent Preprod replay

This is a second recorded run of the subscription protocol using new
disposable programmatic wallets on Cardano Preprod. Wallets signed real
testnet transactions; the table is not a frontend simulation, an extension
compatibility test, or evidence of earned staking rewards. The short-lived
demo plan is now ended.

| Step | Preprod block | Receipt |
| --- | ---: | --- |
| Publish the finite plan | — | [Publication](https://preprod.cardanoscan.io/transaction/0633e6056ffc1699263d3a767a81e546ac3899bc9e1e1ed1e9d8104d956d961a) |
| Member deposits 8 tADA into the dual-credential address | 5,519,207 | [Join](https://preprod.cardanoscan.io/transaction/a46c67a15f44e70ec1b0cc6a4de6125c48333d87459bbe45c7032f29600eb08f) |
| Creator grants one perk against the first opening | 5,519,216 | [Grant](https://preprod.cardanoscan.io/transaction/09f408912f936287c3659edede083430e9688f9e64d9791b83e6f043601e769f) |
| Member redeems that perk once | 5,519,217 | [Redeem](https://preprod.cardanoscan.io/transaction/270d026f191db26bd06f8b2288cb277f17007df59d0c72f1da0e6883d1c08525) |
| Member spends the hybrid output without creator approval | 5,519,218 | [Exit](https://preprod.cardanoscan.io/transaction/44de0a3d038066e3886e3fc95010bfecfb046cb67042b8b73dd656b7e43704b8) |

The exit produced **7.834719 tADA** back to the member from an 8 tADA
hybrid input; **0.165281 tADA** was the exit transaction's network fee.
The 5 tADA minimum was met at the first opening (block **5,519,211**,
8 tADA), but not at the second opening (block **5,519,223**, 0 tADA).
Both are historical balances verified against Preprod through Koios, not
predictions based on today’s balance. This records non-renewal by
withdrawing before the next opening.

The [read-only creator API](creator-api.md) was checked against both the
default deployment and this replay. The ended status reflects the current
chain height and published end block; that status does not convey entitlement.
No new transaction was required to serve these API reads.
