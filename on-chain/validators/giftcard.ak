use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{VerificationKey}
use cardano/assets.{AssetName, PolicyId, add, from_asset, from_lovelace, lovelace_of}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction, placeholder}
use helpers.{
  mock_input, mock_output_reference, test_policy_id, test_settings_policy,
  test_settings_token_name, test_token_name, with_settings,
}
use protocol_settings

// A creator issues one ticket for a published, off-chain eligibility snapshot.
// A ticket is bound to a member payment credential, not a transferable asset or
// a claim on the member's staked ADA. A successful claim consumes the sole pass
// and returns the issuer's own escrow deposit; the perk itself is off-chain.
pub type Action {
  Mint
  Burn
}

validator gift_card(
  token_name: ByteArray,
  utxo_ref: OutputReference,
  issuer: VerificationKeyHash,
) {
  mint(rdmr: Action, policy_id: PolicyId, tx: Transaction) {
    expect [Pair(asset_name, amount)] =
      tx.mint |> assets.tokens(policy_id) |> dict.to_pairs()
    when rdmr is {
      Mint -> {
        expect Some(seed) =
          list.find(tx.inputs, fn(input) { input.output_reference == utxo_ref })
        and {
          seed.output.address.payment_credential == VerificationKey(issuer),
          list.has(tx.extra_signatories, issuer),
          amount == 1,
          asset_name == token_name,
        }
      }
      Burn -> amount == -1 && asset_name == token_name
    }
  }

  else(_) {
    fail
  }
}

// Settings is the real contracts-library NFT, fixed as script parameters.
// The refund is tagged with this unique policy id. It is an exact creator-only
// output, not a payment to the member. Each ticket has its own refund tag.
validator redeem(
  token_name: ByteArray,
  policy_id: PolicyId,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
  member: VerificationKeyHash,
  issuer: VerificationKeyHash,
) {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    let settings = protocol_settings.read(tx, settings_policy, settings_token_name)
    expect Some(own) =
      list.find(tx.inputs, fn(input) { input.output_reference == own_ref })
    let escrow = from_lovelace(lovelace_of(own.output.value))
    let refund_tag: Data = policy_id
    expect [Pair(asset_name, amount)] =
      tx.mint |> assets.tokens(policy_id) |> dict.to_pairs()
    and {
      !settings.pause_protocol,
      list.has(tx.extra_signatories, member),
      own.output.value == add(escrow, policy_id, token_name, 1),
      amount == -1,
      asset_name == token_name,
      list.any(
        tx.outputs,
        fn(out) {
          out.address.payment_credential == VerificationKey(issuer) &&
          out.datum == InlineDatum(refund_tag) && out.value == escrow
        },
      ),
    }
  }

  else(_) {
    fail
  }
}

// Unit fixtures exercise the actual validator with a distinct issuer/member.
const issuer = #"00000000000000000000000000000000000000000000000000000000"
const member = #"22222222222222222222222222222222222222222222222222222222"
const deposit = 5_000_000

fn mint_tx(amount: Int) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [mock_input(mock_output_reference(0))],
    extra_signatories: [issuer],
    mint: from_asset(test_policy_id, test_token_name, amount),
  }
}

fn run_mint(tx: Transaction) -> Bool {
  gift_card.mint(test_token_name, mock_output_reference(0), issuer, Mint, test_policy_id, tx)
}

fn claim_tx() -> Transaction {
  let seed = mock_input(mock_output_reference(0))
  let locked =
    Output {
      ..seed.output,
      address: address.from_script(test_policy_id),
      value: from_lovelace(deposit) |> add(test_policy_id, test_token_name, 1),
    }
  let tag: Data = test_policy_id
  let refund =
    Output {
      ..seed.output,
      address: address.from_verification_key(issuer),
      datum: InlineDatum(tag),
      value: from_lovelace(deposit),
    }
  Transaction {
    ..placeholder,
    inputs: [Input { ..seed, output: locked }],
    outputs: [refund],
    extra_signatories: [member],
    mint: from_asset(test_policy_id, test_token_name, -1),
  }
    |> with_settings(False)
}

fn run_claim(tx: Transaction) -> Bool {
  redeem.spend(
    test_token_name,
    test_policy_id,
    test_settings_policy,
    test_settings_token_name,
    member,
    issuer,
    None,
    "",
    mock_output_reference(0),
    tx,
  )
}

test creator_can_issue_one() {
  run_mint(mint_tx(1))
}

test issue_requires_one_unit() fail {
  run_mint(mint_tx(2))
}

test issue_requires_seed() fail {
  run_mint(Transaction { ..mint_tx(1), inputs: [] })
}

test issue_requires_issuer() fail {
  run_mint(Transaction { ..mint_tx(1), extra_signatories: [] })
}

test member_can_claim_live_ticket_and_return_escrow() {
  let tx = claim_tx()
  gift_card.mint(test_token_name, mock_output_reference(0), issuer, Burn, test_policy_id, tx) && run_claim(tx)
}

test claim_requires_member() fail {
  run_claim(Transaction { ..claim_tx(), extra_signatories: [issuer] })
}

test claim_requires_live_settings() fail {
  run_claim(claim_tx() |> with_settings(True))
}

test claim_requires_settings_reference() fail {
  run_claim(Transaction { ..claim_tx(), reference_inputs: [] })
}

test claim_requires_original_ticket() fail {
  run_claim(Transaction { ..claim_tx(), inputs: [] })
}

test claim_requires_burn() fail {
  run_claim(Transaction { ..claim_tx(), mint: from_asset(test_policy_id, test_token_name, 0) })
}

test claim_returns_creator_deposit() fail {
  run_claim(Transaction { ..claim_tx(), outputs: [] })
}
