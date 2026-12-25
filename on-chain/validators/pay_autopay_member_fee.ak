use aiken/builtin
use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, blake2b_256}
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Address, Script, VerificationKey}
use cardano/assets.{AssetName, Assets, PolicyId, add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction,
}

pub const production_period_ms = 2_592_000_000

pub const test_period_ms = 300_000

pub const reserve_lovelace = 5_000_000

// Immutable per-installment ceiling; this reserve is refundable, not a service fee.
pub const max_charge_fee_lovelace = 1_000_000

pub type Terms {
  // Scheme and period are committed to by the parameterized script hash.
  member: VerificationKeyHash,
  refund: Address,
  merchant: Address,
  shop: ByteArray,
  tier: Int,
  amount: Int,
  cycles: Int,
  first_due: Int,
  expires_at: Int,
  catalog_tag: ByteArray,
}

pub type Vault {
  terms: Terms,
  id: AssetName,
  paid: Int,
  next_due: Int,
  fee_remaining: Int,
}

pub type Spend {
  Charge
  Cancel
}

pub type Mint {
  Open(OutputReference)
  Burn
}

pub fn vault_name(seed: OutputReference) -> AssetName {
  blake2b_256(builtin.serialise_data(seed))
}

fn vault_value(policy: PolicyId, state: Vault) -> Assets {
  from_lovelace(refund_value(state))
    |> add(policy, state.id, 1)
}

fn refund_value(state: Vault) -> Int {
  reserve_lovelace + ( state.terms.cycles - state.paid ) * state.terms.amount + state.fee_remaining
}

// A genuine state token progresses through exact successors. These constraints
// also reject malformed initial state or a corrupt spend datum.
fn fee_state_valid(state: Vault) -> Bool {
  let initial = state.terms.cycles * max_charge_fee_lovelace
  let spent = initial - state.fee_remaining
  and {
    state.paid >= 0,
    state.paid <= state.terms.cycles,
    state.fee_remaining >= ( state.terms.cycles - state.paid ) * max_charge_fee_lovelace,
    spent >= state.paid,
    spent <= state.paid * max_charge_fee_lovelace,
  }
}

fn key_address(address: Address) -> Bool {
  when address.payment_credential is {
    VerificationKey(key) -> bytearray.length(key) == 28
    _ -> False
  }
}

fn terms_valid(terms: Terms, period_ms: Int) -> Bool {
  and {
    period_ms == production_period_ms || period_ms == test_period_ms,
    key_address(terms.refund),
    key_address(terms.merchant),
    terms.refund.payment_credential == VerificationKey(terms.member),
    terms.merchant.payment_credential != VerificationKey(terms.member),
    bytearray.length(terms.shop) == 16,
    terms.tier >= 0,
    terms.tier <= 2,
    terms.amount >= 2_000_000,
    terms.amount <= 1_000_000_000_000,
    terms.cycles >= 1,
    terms.cycles <= 6,
    terms.first_due > 0,
    bytearray.length(terms.catalog_tag) == 32,
    terms.expires_at == terms.first_due + terms.cycles * period_ms,
  }
}

fn bounds(tx: Transaction) -> Pair<Int, Int> {
  expect Finite(earliest) = tx.validity_range.lower_bound.bound_type
  expect Finite(latest) = tx.validity_range.upper_bound.bound_type
  expect earliest < latest && latest - earliest <= 120_000
  Pair(earliest, latest)
}

fn exact_payment(
  outputs: List<Output>,
  destination: Address,
  amount: Int,
) -> Bool {
  expect [_] = list.filter(
    outputs,
    fn(out) {
      out.address == destination && out.value == from_lovelace(amount) && out.datum == transaction.NoDatum && out.reference_script == None
    },
  )
  True
}

validator pay_autopay_member_fee(period_ms: Int) {
  mint(action: Mint, policy: PolicyId, tx: Transaction) {
    when action is {
      Open(seed) -> {
        let id = vault_name(seed)
        expect Some(funding) = list.find(
          tx.inputs,
          fn(input) { input.output_reference == seed },
        )
        expect [out] = list.filter(
          tx.outputs,
          fn(o) { assets.quantity_of(o.value, policy, id) == 1 },
        )
        expect InlineDatum(raw) = out.datum
        expect state: Vault = raw
        let Pair(_, latest) = bounds(tx)
        and {
          tx.mint == from_asset(policy, id, 1),
          out.address.payment_credential == Script(policy),
          out.address.stake_credential == None,
          out.reference_script == None,
          funding.output.address.payment_credential == VerificationKey(
            state.terms.member,
          ),
          list.has(tx.extra_signatories, state.terms.member),
          terms_valid(state.terms, period_ms),
          state.id == id,
          state.paid == 0,
          fee_state_valid(state),
          state.next_due == state.terms.first_due,
          latest <= state.next_due,
          state.next_due - latest <= 300_000,
          out.value == vault_value(policy, state),
        }
      }
      Burn -> {
        expect [Pair(id, -1)] = tx.mint
          |> assets.tokens(policy)
          |> dict.to_pairs()
        // An authentic state token can only be burned while spending its own vault.
        // That spending handler separately requires the owner's refund consent.
        expect [_] = list.filter(
          tx.inputs,
          fn(input) {
            input.output.address.payment_credential == Script(policy) && assets.quantity_of(
              input.output.value,
              policy,
              id,
            ) == 1
          },
        )
        tx.mint == from_asset(policy, id, -1)
      }
    }
  }

  spend(
    datum: Option<Vault>,
    action: Spend,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(state) = datum
    expect Some(own) = list.find(
      tx.inputs,
      fn(input) { input.output_reference == own_ref },
    )
    expect Script(policy) = own.output.address.payment_credential
    let terms = state.terms
    expect terms_valid(terms, period_ms)
    expect fee_state_valid(state)
    expect own.output.value == vault_value(policy, state)
    // Single-vault settlement. A payment or refund output cannot satisfy two
    // script spends, even when different period variants share a recipient.
    expect
      list.all(
        tx.inputs,
        fn(input: Input) {
          input.output_reference == own_ref || key_address(input.output.address)
        },
      )
    when action is {
      Charge -> {
        let Pair(earliest, latest) = bounds(tx)
        expect [next] = list.filter(
          tx.outputs,
          fn(out) { assets.quantity_of(out.value, policy, state.id) == 1 },
        )
        let updated = Vault {
          ..state,
          paid: state.paid + 1,
          next_due: latest + period_ms,
          fee_remaining: state.fee_remaining - tx.fee,
        }
        let expected: Data = updated
        and {
          // No normal keeper input or change: the lone authenticated vault
          // pays exactly the ledger fee and the full fixed merchant installment.
          // Plutus collateral is a separate phase-2 ledger mechanism, not an input here.
          list.length(tx.inputs) == 1,
          list.length(tx.outputs) == 2,
          tx.reference_inputs == [],
          tx.certificates == [],
          tx.withdrawals == [],
          tx.votes == [],
          tx.proposal_procedures == [],
          tx.treasury_donation == None,
          tx.current_treasury_amount == None,
          tx.fee > 0,
          tx.fee <= max_charge_fee_lovelace,
          tx.fee <= state.fee_remaining,
          fee_state_valid(updated),
          state.paid < terms.cycles,
          earliest >= state.next_due,
          latest <= terms.expires_at,
          tx.mint == assets.zero,
          next.address == own.output.address,
          next.reference_script == None,
          next.datum == InlineDatum(expected),
          next.value == vault_value(policy, updated),
          exact_payment(tx.outputs, terms.merchant, terms.amount),
        }
      }
      Cancel -> and {
          list.has(tx.extra_signatories, terms.member),
          tx.mint == from_asset(policy, state.id, -1),
          exact_payment(tx.outputs, terms.refund, refund_value(state)),
        }
    }
  }

  else(_) {
    fail
  }
}

const fixture_policy =
  #"11111111111111111111111111111111111111111111111111111111"

const fixture_member =
  #"22222222222222222222222222222222222222222222222222222222"

const fixture_merchant =
  #"33333333333333333333333333333333333333333333333333333333"

const fixture_ref =
  OutputReference {
    transaction_id: #"4444444444444444444444444444444444444444444444444444444444444444",
    output_index: 0,
  }

const fixture_seed =
  OutputReference {
    transaction_id: #"5555555555555555555555555555555555555555555555555555555555555555",
    output_index: 0,
  }

fn fixture(period: Int) -> Vault {
  let first_due = 1_000_000
  Vault {
    terms: Terms {
      member: fixture_member,
      refund: Address {
        payment_credential: VerificationKey(fixture_member),
        stake_credential: None,
      },
      merchant: Address {
        payment_credential: VerificationKey(fixture_merchant),
        stake_credential: None,
      },
      shop: #"66666666666666666666666666666666",
      tier: 0,
      amount: 10_000_000,
      cycles: 2,
      first_due,
      expires_at: first_due + 2 * period,
      catalog_tag: #"7777777777777777777777777777777777777777777777777777777777777777",
    },
    id: vault_name(fixture_seed),
    paid: 0,
    next_due: first_due,
    fee_remaining: 2 * max_charge_fee_lovelace,
  }
}

fn vault_out(state: Vault) -> Output {
  let datum: Data = state
  Output {
    address: Address {
      payment_credential: Script(fixture_policy),
      stake_credential: None,
    },
    datum: InlineDatum(datum),
    reference_script: None,
    value: vault_value(fixture_policy, state),
  }
}

fn key_out(address: Address, lovelace: Int) -> Output {
  Output {
    address,
    datum: transaction.NoDatum,
    reference_script: None,
    value: from_lovelace(lovelace),
  }
}

fn charge(state: Vault, period: Int, lower: Int) -> Transaction {
  charge_with_fee(state, period, lower, 200_000)
}

fn charge_with_fee(
  state: Vault,
  period: Int,
  lower: Int,
  fee: Int,
) -> Transaction {
  let latest = lower + 10_000
  let updated = Vault {
    ..state,
    paid: state.paid + 1,
    next_due: latest + period,
    fee_remaining: state.fee_remaining - fee,
  }
  Transaction {
    ..transaction.placeholder,
    inputs: [Input { output_reference: fixture_ref, output: vault_out(state) }],
    outputs: [
      vault_out(updated),
      key_out(state.terms.merchant, state.terms.amount),
    ],
    fee,
    validity_range: interval.between(lower, latest),
  }
}

test open_requires_real_member_seed() {
  let state = fixture(test_period_ms)
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: fixture_seed,
        output: key_out(state.terms.refund, 30_000_000),
      },
    ],
    outputs: [vault_out(state)],
    extra_signatories: [fixture_member],
    mint: from_asset(fixture_policy, state.id, 1),
    validity_range: interval.between(950_000, 975_000),
  }
  pay_autopay_member_fee.mint(
    test_period_ms,
    Open(fixture_seed),
    fixture_policy,
    tx,
  )
}

test keeper_can_charge_twice_at_both_periods() {
  list.all(
    [test_period_ms, production_period_ms],
    fn(period) {
      let state = fixture(period)
      let first = charge(state, period, state.next_due)
      let second_state = Vault {
        ..state,
        paid: 1,
        next_due: state.next_due + 10_000 + period,
        fee_remaining: state.fee_remaining - 200_000,
      }
      let second = charge(second_state, period, second_state.next_due)
      and {
        pay_autopay_member_fee.spend(
          period,
          Some(state),
          Charge,
          fixture_ref,
          first,
        ),
        pay_autopay_member_fee.spend(
          period,
          Some(second_state),
          Charge,
          fixture_ref,
          second,
        ),
      }
    },
  )
}

test early_charge_rejected() fail {
  let v = fixture(test_period_ms)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    charge(v, test_period_ms, v.next_due - 1),
  )
}

test expired_charge_rejected() fail {
  let v = fixture(test_period_ms)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    charge(v, test_period_ms, v.terms.expires_at),
  )
}

test capped_charge_rejected() fail {
  let v = Vault { ..fixture(test_period_ms), paid: 2, fee_remaining: 1_600_000 }
  let candidate = Transaction {
    ..charge(v, test_period_ms, v.next_due),
    outputs: [vault_out(v)],
  }
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    candidate,
  )
}

test wrong_recipient_rejected() fail {
  let v = fixture(test_period_ms)
  let attempt = charge(v, test_period_ms, v.next_due)
  expect [successor, _] = attempt.outputs
  let altered = Transaction {
    ..attempt,
    outputs: [successor, key_out(v.terms.refund, v.terms.amount)],
  }
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    altered,
  )
}

test altered_terms_rejected() fail {
  let v = fixture(test_period_ms)
  let tx = charge(v, test_period_ms, v.next_due)
  let next = Vault {
    ..v,
    paid: 1,
    next_due: v.next_due + 10_000 + test_period_ms,
    fee_remaining: v.fee_remaining - 200_000,
    terms: Terms { ..v.terms, shop: #"0123456789abcdef0123456789abcdef" },
  }
  let altered = Transaction {
    ..tx,
    outputs: [vault_out(next), key_out(v.terms.merchant, v.terms.amount)],
  }
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    altered,
  )
}

fn refund_tx(v: Vault) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [Input { output_reference: fixture_ref, output: vault_out(v) }],
    outputs: [key_out(v.terms.refund, refund_value(v))],
    mint: from_asset(fixture_policy, v.id, -1),
    extra_signatories: [fixture_member],
  }
}

test unilateral_refund_returns_only_unspent_balance() {
  let v = Vault { ..fixture(test_period_ms), paid: 1, fee_remaining: 1_800_000 }
  let tx = refund_tx(v)
  and {
    pay_autopay_member_fee.spend(
      test_period_ms,
      Some(v),
      Cancel,
      fixture_ref,
      tx,
    ),
    pay_autopay_member_fee.mint(test_period_ms, Burn, fixture_policy, tx),
  }
}

test keeper_cannot_cancel() fail {
  let v = fixture(test_period_ms)
  let tx = Transaction { ..refund_tx(v), extra_signatories: [fixture_merchant] }
  pay_autopay_member_fee.spend(test_period_ms, Some(v), Cancel, fixture_ref, tx)
}

test vault_cannot_fund_fee_from_refund() fail {
  let v = fixture(test_period_ms)
  let tx = Transaction {
    ..refund_tx(v),
    outputs: [key_out(v.terms.refund, refund_value(v) - 1)],
  }
  pay_autopay_member_fee.spend(test_period_ms, Some(v), Cancel, fixture_ref, tx)
}

test canonical_seed_name_matches_off_chain() {
  vault_name(fixture_seed) == #"e66d254554f2f914857ce1387ae5d9ffb4be8c72fd43dbc4b8049b9d4c0eb1fb"
}

// These tests exercise the actual fee field seen by the Plutus validator;
// ledger minimum fee and collateral are tested separately in serialized CBOR.
test member_fee_exact_conservation_and_full_cap_both_periods() {
  list.all(
    [test_period_ms, production_period_ms],
    fn(period) {
      let v = fixture(period)
      let tx = charge_with_fee(v, period, v.next_due, max_charge_fee_lovelace)
      let next = Vault {
        ..v,
        paid: 1,
        next_due: v.next_due + 10_000 + period,
        fee_remaining: max_charge_fee_lovelace,
      }
      let tx2 = charge_with_fee(
        next,
        period,
        next.next_due,
        max_charge_fee_lovelace,
      )
      let last = Vault {
        ..next,
        paid: 2,
        next_due: next.next_due + 10_000 + period,
        fee_remaining: 0,
      }
      and {
        refund_value(v) == 27_000_000,
        refund_value(next) == 16_000_000,
        refund_value(last) == reserve_lovelace,
        pay_autopay_member_fee.spend(period, Some(v), Charge, fixture_ref, tx),
        pay_autopay_member_fee.spend(
          period,
          Some(next),
          Charge,
          fixture_ref,
          tx2,
        ),
        pay_autopay_member_fee.spend(
          period,
          Some(last),
          Cancel,
          fixture_ref,
          refund_tx(last),
        ),
      }
    },
  )
}

test zero_charge_fee_rejected() fail {
  let v = fixture(test_period_ms)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    charge_with_fee(v, test_period_ms, v.next_due, 0),
  )
}

test above_cap_charge_fee_rejected_normal() fail {
  let v = fixture(production_period_ms)
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    charge_with_fee(
      v,
      production_period_ms,
      v.next_due,
      max_charge_fee_lovelace + 1,
    ),
  )
}

test charged_fee_differs_from_actual_body_rejected() fail {
  let v = fixture(test_period_ms)
  let tx = charge(v, test_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction { ..tx, fee: tx.fee + 1 },
  )
}

test wrong_successor_fee_remaining_rejected_normal() fail {
  let v = fixture(production_period_ms)
  let tx = charge(v, production_period_ms, v.next_due)
  let wrong = Vault {
    ..v,
    paid: 1,
    next_due: v.next_due + 10_000 + production_period_ms,
    fee_remaining: v.fee_remaining - tx.fee - 1,
  }
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      outputs: [vault_out(wrong), key_out(v.terms.merchant, v.terms.amount)],
    },
  )
}

test unrelated_normal_input_rejected() fail {
  let v = fixture(test_period_ms)
  let tx = charge(v, test_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      inputs: [
        Input {
          output_reference: fixture_seed,
          output: key_out(v.terms.refund, 5_000_000),
        },
        ..tx.inputs
      ],
    },
  )
}

test extra_keeper_change_rejected_normal() fail {
  let v = fixture(production_period_ms)
  let tx = charge(v, production_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      outputs: [key_out(v.terms.refund, 1_000_000), ..tx.outputs],
    },
  )
}

test reference_input_rejected() fail {
  let v = fixture(test_period_ms)
  let tx = charge(v, test_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      reference_inputs: [
        Input {
          output_reference: fixture_seed,
          output: key_out(v.terms.refund, 5_000_000),
        },
      ],
    },
  )
}

test unexpected_withdrawal_rejected_normal() fail {
  let v = fixture(production_period_ms)
  let tx = charge(v, production_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      withdrawals: [Pair(VerificationKey(fixture_member), 1)],
    },
  )
}

test treasury_donation_rejected() fail {
  let v = fixture(test_period_ms)
  let tx = charge(v, test_period_ms, v.next_due)
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction { ..tx, treasury_donation: Some(1) },
  )
}

test merchant_output_with_datum_rejected_normal() fail {
  let v = fixture(production_period_ms)
  let tx = charge(v, production_period_ms, v.next_due)
  expect [successor, merchant] = tx.outputs
  let arbitrary: Data = 1
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Charge,
    fixture_ref,
    Transaction {
      ..tx,
      outputs: [successor, Output { ..merchant, datum: InlineDatum(arbitrary) }],
    },
  )
}

test opening_short_fee_budget_rejected() fail {
  let v = fixture(test_period_ms)
  let wrong = Vault { ..v, fee_remaining: v.fee_remaining - 1 }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: fixture_seed,
        output: key_out(v.terms.refund, 40_000_000),
      },
    ],
    outputs: [vault_out(wrong)],
    extra_signatories: [fixture_member],
    mint: from_asset(fixture_policy, v.id, 1),
    validity_range: interval.between(950_000, 975_000),
  }
  pay_autopay_member_fee.mint(
    test_period_ms,
    Open(fixture_seed),
    fixture_policy,
    tx,
  )
}

test cancel_after_expiry_refunds_all_fee_remainder_normal() {
  let v = Vault {
    ..fixture(production_period_ms),
    paid: 1,
    fee_remaining: 1_800_000,
  }
  let tx = Transaction {
    ..refund_tx(v),
    validity_range: interval.between(
      v.terms.expires_at + 1,
      v.terms.expires_at + 10_000,
    ),
  }
  and {
    refund_value(v) == 16_800_000,
    pay_autopay_member_fee.spend(
      production_period_ms,
      Some(v),
      Cancel,
      fixture_ref,
      tx,
    ),
    pay_autopay_member_fee.mint(production_period_ms, Burn, fixture_policy, tx),
  }
}

test cancel_forfeiting_fee_remainder_rejected_normal() fail {
  let v = Vault {
    ..fixture(production_period_ms),
    paid: 1,
    fee_remaining: 1_800_000,
  }
  let tx = Transaction {
    ..refund_tx(v),
    outputs: [key_out(v.terms.refund, refund_value(v) - 1)],
  }
  pay_autopay_member_fee.spend(
    production_period_ms,
    Some(v),
    Cancel,
    fixture_ref,
    tx,
  )
}

test fee_state_impossible_prior_debit_rejected() fail {
  let v = Vault { ..fixture(test_period_ms), paid: 1, fee_remaining: 2_000_000 }
  pay_autopay_member_fee.spend(
    test_period_ms,
    Some(v),
    Cancel,
    fixture_ref,
    refund_tx(v),
  )
}
