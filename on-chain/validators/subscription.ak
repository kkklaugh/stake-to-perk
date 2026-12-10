use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use aiken/primitive/bytearray
use cardano/address.{Script, VerificationKey}
use cardano/assets.{AssetName, PolicyId, add, from_asset, from_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, OutputReference, Transaction, placeholder}
use helpers.{mock_input, mock_output_reference, test_policy_id, test_settings_policy, test_settings_token_name, with_settings}
use protocol_settings

pub const plan_token = "plan"

// Terms published in the singleton state, immutable throughout its life.
// The hybrid address is a normal key/key CIP-19 address, not this script.
pub type Terms {
  creator: VerificationKeyHash,
  stake: VerificationKeyHash,
  minimum: Int,
  first_height: Int,
  period_blocks: Int,
  periods: Int,
}

// An issuer-attested historical opening block. A validator cannot query an
// indexer or reconstruct an old chain snapshot; the creator's key attests it.
// The off-chain issuer must establish the exact balance from complete history.
pub type Entitlement {
  member: VerificationKeyHash,
  period: Int,
  height: Int,
  block_hash: ByteArray,
  epoch: Int,
  balance: Int,
  redeemed: Bool,
}

pub type PlanState {
  terms: Terms,
  entitlements: List<Entitlement>,
}

pub type Action {
  Grant(Entitlement)
  Redeem { member: VerificationKeyHash, period: Int }
}

fn valid_terms(terms: Terms) -> Bool {
  and {
    bytearray.length(terms.creator) == 28,
    bytearray.length(terms.stake) == 28,
    terms.creator != terms.stake,
    terms.minimum >= 2_000_000,
    terms.first_height > 0,
    terms.period_blocks > 0,
    terms.periods > 0,
    terms.periods <= 12,
  }
}

fn same_period(e: Entitlement, member: VerificationKeyHash, period: Int) -> Bool {
  e.member == member && e.period == period
}

fn valid_grant(e: Entitlement, terms: Terms) -> Bool {
  and {
    bytearray.length(e.member) == 28,
    e.period >= 0,
    e.period < terms.periods,
    e.height == terms.first_height + e.period * terms.period_blocks,
    bytearray.length(e.block_hash) == 32,
    e.epoch >= 0,
    e.balance >= terms.minimum,
    !e.redeemed,
  }
}

// One plan registry NFT: only the creator's unique key-controlled seed can mint
// it, exactly once. Initial state has immutable terms and no entitlements.
validator plan_anchor(seed: OutputReference, creator: VerificationKeyHash) {
  mint(_redeemer: Data, policy: PolicyId, tx: Transaction) {
    expect Some(input) = list.find(tx.inputs, fn(i) { i.output_reference == seed })
    expect [Pair(name, qty)] = tx.mint |> assets.tokens(policy) |> dict.to_pairs()
    expect [out] = list.filter(tx.outputs, fn(o) { assets.quantity_of(o.value, policy, plan_token) == 1 })
    expect Script(_) = out.address.payment_credential
    expect InlineDatum(raw) = out.datum
    expect state: PlanState = raw
    and {
      input.output.address.payment_credential == VerificationKey(creator),
      list.has(tx.extra_signatories, creator),
      name == plan_token,
      qty == 1,
      state.terms.creator == creator,
      valid_terms(state.terms),
      state.entitlements == [],
    }
  }
  else(_) { fail }
}

// A single ledger keeps one entry per (member, period). The creator attests an
// opening snapshot; only the member's *payment* key consumes their entitlement.
// Neither this validator nor Settings participates in the principal withdrawal.
validator membership(
  plan_policy: PolicyId,
  settings_policy: PolicyId,
  settings_name: AssetName,
) {
  spend(datum: Option<PlanState>, action: Action, own_ref: OutputReference, tx: Transaction) {
    expect Some(old) = datum
    expect Some(own) = list.find(tx.inputs, fn(i) { i.output_reference == own_ref })
    expect [next_output] =
      list.filter(tx.outputs, fn(o) { assets.quantity_of(o.value, plan_policy, plan_token) == 1 })
    expect InlineDatum(raw) = next_output.datum
    expect next: PlanState = raw
    let settings = protocol_settings.read(tx, settings_policy, settings_name)
    let terms = old.terms
    let expected = when action is {
      Grant(entry) -> {
        expect list.has(tx.extra_signatories, terms.creator)
        expect valid_grant(entry, terms)
        expect !list.any(old.entitlements, fn(e) { same_period(e, entry.member, entry.period) })
        [entry, ..old.entitlements]
      }
      Redeem { member, period } -> {
        expect list.has(tx.extra_signatories, member)
        expect Some(entry) = list.find(old.entitlements, fn(e) { same_period(e, member, period) })
        expect !entry.redeemed
        list.map(old.entitlements, fn(e) {
          if same_period(e, member, period) { Entitlement { ..e, redeemed: True } } else { e }
        })
      }
    }
    and {
      !settings.pause_protocol,
      valid_terms(terms),
      assets.quantity_of(own.output.value, plan_policy, plan_token) == 1,
      assets.quantity_of(tx.mint, plan_policy, plan_token) == 0,
      next_output.address == own.output.address,
      next_output.value == own.output.value,
      next.terms == terms,
      next.entitlements == expected,
    }
  }
  else(_) { fail }
}

const creator_key = #"00000000000000000000000000000000000000000000000000000000"
const stake_key = #"33333333333333333333333333333333333333333333333333333333"
const member_key = #"22222222222222222222222222222222222222222222222222222222"
const demo_terms = Terms { creator: creator_key, stake: stake_key, minimum: 5_000_000, first_height: 100, period_blocks: 10, periods: 2 }
const entry = Entitlement {
  member: member_key, period: 0, height: 100,
  block_hash: #"1111111111111111111111111111111111111111111111111111111111111111",
  epoch: 42, balance: 8_000_000, redeemed: False,
}

fn state(entries: List<Entitlement>) -> PlanState {
  PlanState { terms: demo_terms, entitlements: entries }
}

fn ledger_output(d: PlanState) -> Output {
  let seed = mock_input(mock_output_reference(0))
  Output {
    ..seed.output,
    address: address.from_script(test_policy_id),
    value: from_lovelace(10_000_000) |> add(test_policy_id, plan_token, 1),
    datum: InlineDatum(d),
  }
}

fn transition(old: PlanState, next: PlanState, signer: VerificationKeyHash, paused: Bool) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [Input { output_reference: mock_output_reference(0), output: ledger_output(old) }],
    outputs: [ledger_output(next)],
    extra_signatories: [signer],
  } |> with_settings(paused)
}

fn run(old: PlanState, action: Action, tx: Transaction) -> Bool {
  membership.spend(test_policy_id, test_settings_policy, test_settings_token_name, Some(old), action, mock_output_reference(0), tx)
}

test publish_plan_once() {
  let ref = mock_output_reference(0)
  let tx = Transaction {
    ..placeholder,
    inputs: [mock_input(ref)],
    mint: from_asset(test_policy_id, plan_token, 1),
    outputs: [ledger_output(state([]))],
    extra_signatories: [creator_key],
  }
  plan_anchor.mint(ref, creator_key, "", test_policy_id, tx)
}

test grant_historical_eligibility() {
  let old = state([])
  run(old, Grant(entry), transition(old, state([entry]), creator_key, False))
}

test reject_below_minimum() fail {
  let old = state([])
  let low = Entitlement { ..entry, balance: 4_999_999 }
  run(old, Grant(low), transition(old, state([low]), creator_key, False))
}

test reject_wrong_opening_point() fail {
  let old = state([])
  let bad = Entitlement { ..entry, height: 101 }
  run(old, Grant(bad), transition(old, state([bad]), creator_key, False))
}

test reject_grant_duplicate_period() fail {
  let old = state([entry])
  run(old, Grant(entry), transition(old, state([entry, entry]), creator_key, False))
}

test reject_grant_outside_term() fail {
  let old = state([])
  let late = Entitlement { ..entry, period: 2, height: 120 }
  run(old, Grant(late), transition(old, state([late]), creator_key, False))
}

test settings_pauses_entitlement() fail {
  let old = state([])
  run(old, Grant(entry), transition(old, state([entry]), creator_key, True))
}

test member_redeems_one_period() {
  let old = state([entry])
  run(old, Redeem { member: member_key, period: 0 }, transition(old, state([Entitlement { ..entry, redeemed: True }]), member_key, False))
}

test reject_other_signer() fail {
  let old = state([entry])
  run(old, Redeem { member: member_key, period: 0 }, transition(old, state([Entitlement { ..entry, redeemed: True }]), creator_key, False))
}

test reject_second_redemption() fail {
  let old = state([Entitlement { ..entry, redeemed: True }])
  run(old, Redeem { member: member_key, period: 0 }, transition(old, old, member_key, False))
}

test reject_change_terms() fail {
  let old = state([])
  let next = PlanState { terms: Terms { ..demo_terms, minimum: 2_000_000 }, entitlements: [entry] }
  run(old, Grant(entry), transition(old, next, creator_key, False))
}
