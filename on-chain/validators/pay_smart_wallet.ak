// Shared, owner-recoverable payment balance. Experimental Preprod policy only.
// A keeper can debit only a fixed, enabled mandate; no owner key on keeper.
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

pub const period_ms = 2_592_000_000

pub const max_mandates = 6

pub const max_charge_fee = 1_000_000

// Shared floor, not per-plan. The ledger can require a larger actual minimum
// for the serialized output; the builder reports that dynamic minimum.
pub const shared_floor = 2_000_000

const max_nonce = 9_007_199_254_740_991

pub type Paid {
  tier: Int,
  recipient: Address,
  amount: Int,
  nonce: Int,
  until: Int,
  catalog_revision: ByteArray,
  catalog_tag: ByteArray,
}

pub type Mandate {
  shop: ByteArray,
  tier: Int,
  recipient: Address,
  amount: Int,
  nonce: Int,
  enabled: Bool,
  next_due: Int,
  paid: Option<Paid>,
  catalog_revision: ByteArray,
  catalog_tag: ByteArray,
}

pub type Wallet {
  owner: VerificationKeyHash,
  refund: Address,
  id: AssetName,
  next_nonce: Int,
  mandates: List<Mandate>,
  wallet_tag: ByteArray,
}

pub type Spend {
  Charge(ByteArray, Int)
  TopUp(Int)
  Withdraw(Int)
  SetMandate(ByteArray, Int, Address, Int, ByteArray, ByteArray)
  Disable(ByteArray, Int)
  Prune(ByteArray, Int)
  Close(Bool)
}

pub type Mint {
  Open(OutputReference)
  Burn
}

pub fn wallet_name(seed: OutputReference) -> AssetName {
  blake2b_256(builtin.serialise_data(seed))
}

fn key_address(address: Address) -> Bool {
  when address.payment_credential is {
    VerificationKey(key) -> bytearray.length(key) == 28
    _ -> False
  }
}

fn pure(out: Output) -> Bool {
  and {
    out.value == from_lovelace(assets.lovelace_of(out.value)),
    out.datum == transaction.NoDatum,
    out.reference_script == None,
  }
}

fn pure_owner_input(input: Input, owner: VerificationKeyHash) -> Bool {
  input.output.address.payment_credential == VerificationKey(owner) && pure(
    input.output,
  )
}

fn valid_offer(
  owner: VerificationKeyHash,
  shop: ByteArray,
  tier: Int,
  recipient: Address,
  amount: Int,
  nonce: Int,
  revision: ByteArray,
  tag: ByteArray,
) -> Bool {
  and {
    bytearray.length(shop) == 16,
    tier >= 0,
    tier <= 2,
    key_address(recipient),
    recipient.payment_credential != VerificationKey(owner),
    amount >= 2_000_000,
    amount <= 1_000_000_000_000,
    nonce >= 0,
    nonce < max_nonce,
    bytearray.length(revision) == 32,
    bytearray.length(tag) == 32,
  }
}

fn valid_mandate(
  owner: VerificationKeyHash,
  m: Mandate,
  next_nonce: Int,
) -> Bool {
  and {
    valid_offer(
      owner,
      m.shop,
      m.tier,
      m.recipient,
      m.amount,
      m.nonce,
      m.catalog_revision,
      m.catalog_tag,
    ),
    m.nonce < next_nonce,
    m.next_due > 0,
    when m.paid is {
      None -> True
      Some(p) -> and {
          valid_offer(
            owner,
            m.shop,
            p.tier,
            p.recipient,
            p.amount,
            p.nonce,
            p.catalog_revision,
            p.catalog_tag,
          ),
          p.nonce <= m.nonce,
          p.until > 0,
          p.until <= m.next_due,
        }
    },
  }
}

fn unique_mandates(ms: List<Mandate>) -> Bool {
  when ms is {
    [] -> True
    [m, ..rest] ->
      list.all(
        rest,
        fn(other) { other.shop != m.shop && other.nonce != m.nonce },
      ) && unique_mandates(rest)
  }
}

fn valid_wallet(state: Wallet) -> Bool {
  and {
    state.refund.payment_credential == VerificationKey(state.owner),
    key_address(state.refund),
    bytearray.length(state.id) == 32,
    bytearray.length(state.wallet_tag) == 32,
    state.next_nonce >= 0,
    state.next_nonce <= max_nonce,
    list.length(state.mandates) <= max_mandates,
    unique_mandates(state.mandates),
    list.all(
      state.mandates,
      fn(m) { valid_mandate(state.owner, m, state.next_nonce) },
    ),
  }
}

fn clean_tx(tx: Transaction) -> Bool {
  and {
    tx.reference_inputs == [],
    tx.certificates == [],
    tx.withdrawals == [],
    tx.votes == [],
    tx.proposal_procedures == [],
    tx.treasury_donation == None,
    tx.current_treasury_amount == None,
    tx.fee > 0,
  }
}

fn bounds(tx: Transaction) -> Pair<Int, Int> {
  expect Finite(earliest) = tx.validity_range.lower_bound.bound_type
  expect Finite(latest) = tx.validity_range.upper_bound.bound_type
  expect earliest < latest && latest - earliest <= 120_000
  Pair(earliest, latest)
}

fn wallet_value(policy: PolicyId, id: AssetName, coin: Int) -> Assets {
  from_lovelace(coin) |> add(policy, id, 1)
}

fn exact_wallet_output(
  out: Output,
  address: Address,
  policy: PolicyId,
  state: Wallet,
  coin: Int,
) -> Bool {
  let raw: Data = state
  and {
    valid_wallet(state),
    coin >= shared_floor,
    out.address == address,
    out.reference_script == None,
    out.datum == InlineDatum(raw),
    out.value == wallet_value(policy, state.id, coin),
  }
}

fn map_mandate(ms: List<Mandate>, replacement: Mandate) -> List<Mandate> {
  list.map(
    ms,
    fn(m) {
      if m.shop == replacement.shop {
        replacement
      } else {
        m
      }
    },
  )
}

fn owner_outputs(outputs: List<Output>, next: Output, refund: Address) -> Bool {
  list.all(outputs, fn(o) { o == next || o.address == refund && pure(o) })
}

validator pay_smart_wallet(keeper_payment: VerificationKeyHash) {
  mint(action: Mint, policy: PolicyId, tx: Transaction) {
    expect clean_tx(tx)
    when action is {
      Open(seed) -> {
        let id = wallet_name(seed)
        expect Some(funding) = list.find(
          tx.inputs,
          fn(input) { input.output_reference == seed },
        )
        expect [out] = list.filter(
          tx.outputs,
          fn(o) { assets.quantity_of(o.value, policy, id) == 1 },
        )
        expect InlineDatum(raw) = out.datum
        expect state: Wallet = raw
        let Pair(earliest, latest) = bounds(tx)
        and {
          tx.mint == from_asset(policy, id, 1),
          earliest < latest,
          out.address.payment_credential == Script(policy),
          out.address.stake_credential == None,
          pure_owner_input(funding, state.owner),
          list.all(tx.inputs, fn(i) { pure_owner_input(i, state.owner) }),
          list.has(tx.extra_signatories, state.owner),
          state.id == id,
          state.next_nonce == 0,
          state.mandates == [],
          exact_wallet_output(
            out,
            out.address,
            policy,
            state,
            assets.lovelace_of(out.value),
          ),
          owner_outputs(tx.outputs, out, state.refund),
        }
      }
      Burn -> {
        expect [Pair(id, -1)] = tx.mint
          |> assets.tokens(policy)
          |> dict.to_pairs()
        expect [_] = list.filter(
          tx.inputs,
          fn(i) {
            i.output.address.payment_credential == Script(policy) && assets.quantity_of(
              i.output.value,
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
    datum: Option<Wallet>,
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
    let coin = assets.lovelace_of(own.output.value)
    expect valid_wallet(state)
    expect own.output.address.stake_credential == None
    expect own.output.reference_script == None
    expect own.output.value == wallet_value(policy, state.id, coin)
    expect coin >= shared_floor
    expect clean_tx(tx)
    let Pair(earliest, latest) = bounds(tx)
    when action is {
      Charge(shop, nonce) -> {
        expect Some(m) = list.find(state.mandates, fn(x) { x.shop == shop })
        expect m.nonce == nonce && m.enabled
        let paid_until = latest + period_ms
        let updated = Mandate {
          ..m,
          next_due: paid_until,
          paid: Some(
            Paid {
              tier: m.tier,
              recipient: m.recipient,
              amount: m.amount,
              nonce: m.nonce,
              until: paid_until,
              catalog_revision: m.catalog_revision,
              catalog_tag: m.catalog_tag,
            },
          ),
        }
        let next_state = Wallet {
          ..state,
          mandates: map_mandate(state.mandates, updated),
        }
        expect [next] = list.filter(
          tx.outputs,
          fn(o) { assets.quantity_of(o.value, policy, state.id) == 1 },
        )
        expect [merchant] = list.filter(
          tx.outputs,
          fn(o) { o.address == m.recipient && pure(o) },
        )
        and {
          list.length(tx.inputs) == 1,
          list.length(tx.outputs) == 2,
          bytearray.length(keeper_payment) == 28,
          list.has(tx.extra_signatories, keeper_payment),
          tx.mint == assets.zero,
          earliest >= m.next_due,
          tx.fee <= max_charge_fee,
          merchant.value == from_lovelace(m.amount),
          exact_wallet_output(
            next,
            own.output.address,
            policy,
            next_state,
            coin - m.amount - tx.fee,
          ),
        }
      }
      _ -> {
        // All other actions are solely owner-authorized and no additional script
        // input may share/satisfy this wallet's refund or continuation.
        expect list.has(tx.extra_signatories, state.owner)
        let other_inputs = list.filter(
          tx.inputs,
          fn(i) { i.output_reference != own_ref },
        )
        expect
          list.all(other_inputs, fn(i) { pure_owner_input(i, state.owner) })
        let external = list.foldl(
          other_inputs,
          0,
          fn(i, total) { total + assets.lovelace_of(i.output.value) },
        )
        when action is {
          Close(fee_from_vault) -> {
            expect [refund] = tx.outputs
            and {
              tx.mint == from_asset(policy, state.id, -1),
              refund.address == state.refund,
              pure(refund),
              refund.value == from_lovelace(coin + external - tx.fee),
              if fee_from_vault {
                external == 0
              } else {
                external >= tx.fee
              },
            }
          }
          _ -> {
            expect tx.mint == assets.zero
            expect external >= tx.fee
            expect [next] = list.filter(
              tx.outputs,
              fn(o) { assets.quantity_of(o.value, policy, state.id) == 1 },
            )
            expect owner_outputs(tx.outputs, next, state.refund)
            let Pair(next_state, next_coin) = when action is {
              TopUp(amount) -> {
                expect amount > 0
                Pair(state, coin + amount)
              }
              Withdraw(amount) -> {
                expect amount > 0
                Pair(state, coin - amount)
              }
              SetMandate(
                shop,
                tier,
                recipient,
                amount,
                catalog_revision,
                catalog_tag,
              ) -> {
                expect
                  valid_offer(
                    state.owner,
                    shop,
                    tier,
                    recipient,
                    amount,
                    state.next_nonce,
                    catalog_revision,
                    catalog_tag,
                  )
                let mandates = when
                  list.find(state.mandates, fn(m) { m.shop == shop })
                is {
                  None -> {
                    expect list.length(state.mandates) < max_mandates
                    list.concat(
                      state.mandates,
                      [
                        Mandate {
                          shop,
                          tier,
                          recipient,
                          amount,
                          nonce: state.next_nonce,
                          enabled: True,
                          next_due: latest,
                          paid: None,
                          catalog_revision,
                          catalog_tag,
                        },
                      ],
                    )
                  }
                  Some(prior) ->
                    map_mandate(
                      state.mandates,
                      Mandate {
                        ..prior,
                        tier,
                        recipient,
                        amount,
                        nonce: state.next_nonce,
                        enabled: True,
                        catalog_revision,
                        catalog_tag,
                      },
                    )
                }
                Pair(
                  Wallet { ..state, next_nonce: state.next_nonce + 1, mandates },
                  coin,
                )
              }
              Disable(shop, nonce) -> {
                expect Some(m) = list.find(
                  state.mandates,
                  fn(x) { x.shop == shop },
                )
                expect m.enabled && m.nonce == nonce
                Pair(
                  Wallet {
                    ..state,
                    mandates: map_mandate(
                      state.mandates,
                      Mandate { ..m, enabled: False },
                    ),
                  },
                  coin,
                )
              }
              Prune(shop, nonce) -> {
                expect Some(m) = list.find(
                  state.mandates,
                  fn(x) { x.shop == shop },
                )
                expect !m.enabled && m.nonce == nonce
                expect
                  when m.paid is {
                    None -> True
                    Some(p) -> p.until <= earliest
                  }
                Pair(
                  Wallet {
                    ..state,
                    mandates: list.filter(
                      state.mandates,
                      fn(x) { x.shop != shop },
                    ),
                  },
                  coin,
                )
              }
              _ -> fail
            }
            exact_wallet_output(
              next,
              own.output.address,
              policy,
              next_state,
              next_coin,
            )
          }
        }
      }
    }
  }

  else(_) {
    fail
  }
}

// Independent adversarial script-context tests. All keys/refs are synthetic.
const test_policy = #"11111111111111111111111111111111111111111111111111111111"

const test_owner = #"22222222222222222222222222222222222222222222222222222222"

const test_keeper = #"33333333333333333333333333333333333333333333333333333333"

const test_merchant =
  #"44444444444444444444444444444444444444444444444444444444"

const test_other = #"55555555555555555555555555555555555555555555555555555555"

const test_shop = #"66666666666666666666666666666666"

const test_id =
  #"7777777777777777777777777777777777777777777777777777777777777777"

const test_tag =
  #"8888888888888888888888888888888888888888888888888888888888888888"

const test_revision =
  #"9999999999999999999999999999999999999999999999999999999999999999"

const test_ref =
  OutputReference {
    transaction_id: #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    output_index: 0,
  }

const test_funding_ref =
  OutputReference {
    transaction_id: #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    output_index: 0,
  }

fn test_key(key: VerificationKeyHash) -> Address {
  Address { payment_credential: VerificationKey(key), stake_credential: None }
}

fn test_state() -> Wallet {
  Wallet {
    owner: test_owner,
    refund: test_key(test_owner),
    id: test_id,
    next_nonce: 1,
    mandates: [
      Mandate {
        shop: test_shop,
        tier: 0,
        recipient: test_key(test_merchant),
        amount: 2_000_000,
        nonce: 0,
        enabled: True,
        next_due: 1_000_000,
        paid: None,
        catalog_revision: test_revision,
        catalog_tag: test_tag,
      },
    ],
    wallet_tag: test_tag,
  }
}

fn test_wallet_out(s: Wallet, coin: Int) -> Output {
  let raw: Data = s
  Output {
    address: Address {
      payment_credential: Script(test_policy),
      stake_credential: None,
    },
    value: wallet_value(test_policy, s.id, coin),
    datum: InlineDatum(raw),
    reference_script: None,
  }
}

fn test_pay_out(a: Address, amount: Int) -> Output {
  Output {
    address: a,
    value: from_lovelace(amount),
    datum: transaction.NoDatum,
    reference_script: None,
  }
}

fn test_charged(s: Wallet, upper: Int) -> Wallet {
  expect [m] = s.mandates
  let until = upper + period_ms
  Wallet {
    ..s,
    mandates: [
      Mandate {
        ..m,
        next_due: until,
        paid: Some(
          Paid {
            tier: m.tier,
            recipient: m.recipient,
            amount: m.amount,
            nonce: m.nonce,
            until,
            catalog_revision: m.catalog_revision,
            catalog_tag: m.catalog_tag,
          },
        ),
      },
    ],
  }
}

fn test_charge(s: Wallet, coin: Int, fee: Int, lower: Int) -> Transaction {
  let upper = lower + 10_000
  expect [m] = s.mandates
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input { output_reference: test_ref, output: test_wallet_out(s, coin) },
    ],
    outputs: [
      test_wallet_out(test_charged(s, upper), coin - m.amount - fee),
      test_pay_out(m.recipient, m.amount),
    ],
    fee,
    validity_range: interval.between(lower, upper),
    extra_signatories: [test_keeper],
  }
}

fn test_spend(s: Wallet, tx: Transaction) -> Bool {
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    Charge(test_shop, 0),
    test_ref,
    tx,
  )
}

test exact_charge_and_member_fee_allowed() {
  let s = test_state()
  test_spend(s, test_charge(s, 10_000_000, 600_000, 1_000_000))
}

test unrelated_signer_cannot_charge() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  test_spend(s, Transaction { ..tx, extra_signatories: [test_other] })
}

test owner_alone_cannot_impersonate_keeper() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  test_spend(s, Transaction { ..tx, extra_signatories: [test_owner] })
}

test fee_above_one_ada_rejected() fail {
  let s = test_state()
  test_spend(s, test_charge(s, 10_000_000, max_charge_fee + 1, 1_000_000))
}

test early_and_duplicate_charge_rejected() fail {
  let s = test_state()
  let paid = test_charged(s, 1_010_000)
  test_spend(paid, test_charge(paid, 7_400_000, 600_000, 1_020_000))
}

test disabled_mandate_rejected() fail {
  let s = test_state()
  expect [m] = s.mandates
  let cancelled = Wallet { ..s, mandates: [Mandate { ..m, enabled: False }] }
  test_spend(cancelled, test_charge(cancelled, 10_000_000, 600_000, 1_000_000))
}

test incorrect_mandate_nonce_rejected() fail {
  let s = test_state()
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    Charge(test_shop, 1),
    test_ref,
    test_charge(s, 10_000_000, 600_000, 1_000_000),
  )
}

test wrong_merchant_rejected() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  expect [next, _] = tx.outputs
  test_spend(
    s,
    Transaction {
      ..tx,
      outputs: [next, test_pay_out(test_key(test_other), 2_000_000)],
    },
  )
}

test short_merchant_and_extra_keeper_change_rejected() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  expect [next, _] = tx.outputs
  test_spend(
    s,
    Transaction {
      ..tx,
      outputs: [
        next,
        test_pay_out(test_key(test_merchant), 1_500_000),
        test_pay_out(test_key(test_keeper), 500_000),
      ],
    },
  )
}

test altered_successor_rejected() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  let paid = test_charged(s, 1_010_000)
  expect [m] = paid.mandates
  let altered = Wallet {
    ..paid,
    mandates: [Mandate { ..m, next_due: m.next_due + 1 }],
  }
  expect [_, merchant] = tx.outputs
  test_spend(
    s,
    Transaction {
      ..tx,
      outputs: [test_wallet_out(altered, 7_400_000), merchant],
    },
  )
}

test inadequate_balance_cannot_spend_wallet_floor() fail {
  let s = test_state()
  test_spend(s, test_charge(s, 4_000_000, 600_000, 1_000_000))
}

test extra_ordinary_input_rejected_for_charge() fail {
  let s = test_state()
  let tx = test_charge(s, 10_000_000, 600_000, 1_000_000)
  test_spend(
    s,
    Transaction {
      ..tx,
      inputs: [
        Input {
          output_reference: test_funding_ref,
          output: test_pay_out(test_key(test_keeper), 5_000_000),
        },
        ..tx.inputs
      ],
    },
  )
}

fn test_owner_edit(s: Wallet, next: Wallet) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: test_ref,
        output: test_wallet_out(s, 10_000_000),
      },
      Input {
        output_reference: test_funding_ref,
        output: test_pay_out(test_key(test_owner), 5_000_000),
      },
    ],
    outputs: [
      test_wallet_out(next, 10_000_000),
      test_pay_out(test_key(test_owner), 4_400_000),
    ],
    fee: 600_000,
    extra_signatories: [test_owner],
    validity_range: interval.between(1_020_000, 1_030_000),
  }
}

fn test_edit_action() -> Spend {
  SetMandate(
    test_shop,
    1,
    test_key(test_merchant),
    3_000_000,
    test_revision,
    test_tag,
  )
}

fn test_edit_successor(s: Wallet) -> Wallet {
  expect [m] = s.mandates
  Wallet {
    ..s,
    next_nonce: s.next_nonce + 1,
    mandates: [Mandate { ..m, tier: 1, amount: 3_000_000, nonce: s.next_nonce }],
  }
}

test owner_edit_keeps_original_paid_tier_and_receipt() {
  let s = test_charged(test_state(), 1_010_000)
  let next = test_edit_successor(s)
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    test_edit_action(),
    test_ref,
    test_owner_edit(s, next),
  )
}

test owner_cannot_fabricate_paid_receipt() fail {
  let s = test_state()
  let next = test_edit_successor(s)
  expect [m] = next.mandates
  let bogus = Wallet {
    ..next,
    mandates: [
      Mandate {
        ..m,
        paid: Some(
          Paid {
            tier: 1,
            recipient: m.recipient,
            amount: m.amount,
            nonce: m.nonce,
            until: m.next_due,
            catalog_revision: m.catalog_revision,
            catalog_tag: m.catalog_tag,
          },
        ),
      },
    ],
  }
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    test_edit_action(),
    test_ref,
    test_owner_edit(s, bogus),
  )
}

test owner_cannot_rebind_previous_paid_tier() fail {
  let s = test_charged(test_state(), 1_010_000)
  let next = test_edit_successor(s)
  expect [m] = next.mandates
  expect Some(p) = m.paid
  let bogus = Wallet {
    ..next,
    mandates: [
      Mandate {
        ..m,
        paid: Some(
          Paid {
            ..p,
            tier: 1,
            recipient: test_key(test_other),
            amount: 3_000_000,
          },
        ),
      },
    ],
  }
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    test_edit_action(),
    test_ref,
    test_owner_edit(s, bogus),
  )
}

fn test_close(s: Wallet) -> Transaction {
  Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: test_ref,
        output: test_wallet_out(s, 10_000_000),
      },
    ],
    outputs: [test_pay_out(s.refund, 9_400_000)],
    mint: from_asset(test_policy, s.id, -1),
    fee: 600_000,
    extra_signatories: [test_owner],
    validity_range: interval.between(1_020_000, 1_030_000),
  }
}

test original_owner_close_needs_no_keeper() {
  let s = test_charged(test_state(), 1_010_000)
  let tx = test_close(s)
  and {
    pay_smart_wallet.spend(test_keeper, Some(s), Close(True), test_ref, tx),
    pay_smart_wallet.mint(test_keeper, Burn, test_policy, tx),
  }
}

test keeper_cannot_close_or_redirect_owner_funds() fail {
  let s = test_state()
  let tx = test_close(s)
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    Close(True),
    test_ref,
    Transaction {
      ..tx,
      extra_signatories: [test_keeper],
      outputs: [test_pay_out(test_key(test_keeper), 9_400_000)],
    },
  )
}

test owner_close_cannot_redirect_or_underpay() fail {
  let s = test_state()
  let tx = test_close(s)
  pay_smart_wallet.spend(
    test_keeper,
    Some(s),
    Close(True),
    test_ref,
    Transaction {
      ..tx,
      outputs: [test_pay_out(test_key(test_owner), 9_399_999)],
    },
  )
}
