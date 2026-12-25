# Smart Pay Wallet V3: independent owner recovery (Cardano Preprod only)

The Smart Pay Wallet is a script-held ADA balance controlled by the payment key
that opened it, **not** ordinary ADA in your existing wallet. A dedicated keeper
can only execute an enabled authorized monthly mandate with fixed recipient and
price; it cannot close, withdraw, top up or change mandates. You control these
operations with your original wallet signature. Closing burns the wallet NFT,
ends future debits and refunds the remaining balance to the **original** owner
base address, less the actual close transaction fee. Past paid membership
periods are not refunded by closing.

The independent source below does not call Dyad's site, merchant catalog,
portfolio API, keeper, database or MAC key. It queries only read-only Cardano
Preprod Koios routes, finds the exact live NFT UTxO plus confirmed valid opening,
and constructs a `Close(true)` transaction. This is an offline construction
and signing workflow, not an automated refund or a transaction submission tool.
The preview expires quickly and the user must review and explicitly sign/submit.
It requires the original payment private key **inside the user's wallet** and a
separate confirmed pure-ADA collateral UTxO of at least 5 tADA at the original
base address. The collateral is not used as an ordinary input; the quote shows
actual phase-2 collateral risk (bounded at 2 tADA) and its expected return.
The closing network fee is at most 1 tADA; if the required ledger fee is above
that bound, this tool fails rather than silently change the consent. The owner
can use an ordinary Cardano transaction builder and the public validator if the
provider/tool is unavailable or needed parameters change. The operator cannot
recover funds for someone who lost access to the original key.

## Keep a copy before funding

Save the `recoveryReceipt` shown when opening your Smart Pay Wallet (version,
network, scheme, policy, scriptAddress, keeperPayment, walletId, openTxHash).
It holds public identifiers only, not a wallet secret. Save the exact Git commit
(or audited release source) used for the opening as well: a later compiler or
validator version may derive a different policy. Verify the policy and script
address against that published source and the original opening transaction.
If your wallet changes its change address, select the original owned base
address from its known addresses, and use a UTxO snapshot including pure ADA
collateral at that address. CIP-30 supports `getUsedAddresses`, `getUnusedAddresses`
and `getUtxos`; a Google/UTXOS wallet may require its approved origin and its
own sign-in/export or recovery support. A Google login by itself is not proof
of key self-custody or exportability. Never paste recovery seed words, private
keys, Google login tokens, passwords, or bearer keys into this CLI or a chat.
Keep the original wallet's access method separately safe.

## Run locally from a verified copy of the repository

1. Use the pinned project build (Node 24, Aiken v1.1.24, locked dependencies;
   `bash website/git-build.sh`). The public validator and generated local
   `.work/off-chain` builder are used. This tool is not hosted as an HTTP route.
2. Obtain the public CIP-30 snapshot from your wallet: `{networkId:0,
   changeAddress:"00…",utxos:["…"]}`. `changeAddress` here explicitly means
   the **original** base address (CIP-30 hex), and ideally filter UTxOs to the
   original address's pure ADA collateral. Store the snapshot privately.
3. Prepare a private JSON input file (do not commit or share it):
   `{"receipt":<saved-recoveryReceipt>,"wallet":<public-CIP30-snapshot>}`.
   Run from repo root:

   ```sh
   umask 077
   node --experimental-transform-types website/keeper/pay-wallet-v3-recovery.mjs quote < recovery-input.json > recovery-quote.json
   ```

   The output has `summary.unsignedCbor`, original wallet ID and recipient,
   `balanceBeforeLovelace`, `refundLovelace`, `feeLovelace`, actual collateral
   risk/return and `expiresAtSlot`. Verify those values and the original address
   in your trusted wallet **before** signing. Never sign a changed transaction.
4. In the original wallet, use CIP-30 `signTx(unsignedCbor, true)` or the UTXOS
   equivalent; if the wallet requires an approved origin, use an independently
   trusted wallet interface. Do not give the tool a private key. Obtain the returned
   witness set CBOR (or full signed transaction CBOR). Create private input JSON
   `{"receipt":<saved-recoveryReceipt>,"packet":<recovery-quote.json>,"witness":"<wallet witness>"}`.
   Then immediately assemble:

   ```sh
   node --experimental-transform-types website/keeper/pay-wallet-v3-recovery.mjs assemble < recovery-witness.json > recovery-signed.json
   ```

   The tool rechecks the exact live state, quoted body, owner, NFT burn, output,
   fee, collateral and validity, and refuses modified witness/body or stale quote.
5. **Manually** review and submit `signedCbor` through the original wallet's
   Cardano Preprod submission method, e.g. CIP-30 `submitTx(signedCbor)` after
   explicit consent. This CLI itself cannot submit. Check the returned hash in
   an independent Preprod explorer; require the exact NFT burn and original
   owner payout to be confirmed. If the quote expired or a payment won the race,
   do not resubmit stale bytes or assume cancellation. Restart from current chain
   state. The valid pending debit can win before the close transaction confirms.

A disconnected provider or a delayed/ambiguous index fails closed. Never trust
an incomplete read. The direct NFT lookup avoids the application's bounded full
history scan and remains usable without the catalog, provided the chain index,
original receipt, original wallet signing and protocol rules remain available.
