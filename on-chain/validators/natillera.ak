use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address
use cardano/address.{Address}
use cardano/assets.{
  Assets, PolicyId, add, from_asset, from_lovelace, lovelace_of,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, find_input,
  placeholder,
}
use helpers.{mock_output_reference}
use natillera_helpers.{
  carries_state_token, commission, is_permutation,
  max_commission_bps, pays_exactly, state_outputs, state_token_delta_is,
  state_token_name,
}

// The natillera spend validator. One UTxO holds the whole state of the club:
// the roster, the turn order, the round, who paid and who collected. The state
// token (minted once by `state_token`) marks that UTxO and makes it unique, so
// every rule below has a single, auditable subject.

/// The natillera roster and its progress. Fixed fields (`organizer`, `members`,
/// `contribution`, `commission_bps`) are written once at creation; `round`,
/// `collected` and `contributed` move as the club runs.
pub type Natillera {
  organizer: VerificationKeyHash,
  members: List<VerificationKeyHash>,
  /// The turn order: a permutation of `members`.
  order: List<VerificationKeyHash>,
  /// Lovelace per member per round.
  contribution: Int,
  /// 0..1000 basis points of the round pot.
  commission_bps: Int,
  /// 1..length(members) while open, length(members) + 1 once finished.
  round: Int,
  /// Who already took the pot.
  collected: List<VerificationKeyHash>,
  /// Who paid in the current round.
  contributed: List<VerificationKeyHash>,
}

/// What a spend of the state UTxO is allowed to do.
pub type Redeemer {
  Aportar
  Cobrar
  Reordenar { order: List<VerificationKeyHash> }
  Cerrar
}

/// The rules of the Create transaction. They live here because the datum shape
/// lives here; the minting policy calls this function, since minting the state
/// token is the only moment a natillera comes into existence.
pub fn creation_is_valid(datum: Natillera) -> Bool {
  let member_count = list.length(datum.members)
  member_count >= 3
    // A duplicate roster entry would let one key collect twice and would break
    // I3/I7, so the roster must be a set.
    && list.unique(datum.members) == datum.members
    // A zero contribution can never fill a round; I4 needs a positive amount.
    && datum.contribution > 0
    && datum.commission_bps >= 0
    // I8: the commission is bounded.
    && datum.commission_bps <= max_commission_bps
    // I10: the initial turn order covers every member exactly once.
    && is_permutation(datum.order, datum.members)
    && datum.round == 1
    && list.is_empty(datum.collected)
    && list.is_empty(datum.contributed)
}

validator natillera(state_token: PolicyId) {
  spend(
    datum: Option<Natillera>,
    redeemer: Redeemer,
    own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(current) = datum
    expect Some(state_input) = find_input(tx.inputs, own_ref)
    // I1: this validator only ever guards the UTxO that actually holds the
    // state token. Anything else is not "the natillera".
    expect True = carries_state_token(state_input.output.value, state_token)
    let state_address = state_input.output.address
    let pot = lovelace_of(state_input.output.value)
    when redeemer is {
      Aportar -> {
        let (next_output, next) =
          expect_continuing_state(tx.outputs, state_address, state_token)
        contribute(current, next, tx, next_output, pot)
      }
      Cobrar -> {
        let (next_output, next) =
          expect_continuing_state(tx.outputs, state_address, state_token)
        collect(current, next, tx, next_output, pot)
      }
      Reordenar { order } -> {
        let (next_output, next) =
          expect_continuing_state(tx.outputs, state_address, state_token)
        reorder(current, next, order, tx, next_output, pot)
      }
      Cerrar -> close(current, tx, state_token, state_address, pot)
    }
  }

  else(_) {
    fail
  }
}

// ------------------------------ PER REDEEMER ---------------------------------
// ------------------------------------------------------------------------------

/// I1: a spend that keeps the natillera alive must recreate it exactly once, at
/// this same script address, with the state token and a readable datum.
fn expect_continuing_state(
  outputs: List<Output>,
  state_address: Address,
  state_token: PolicyId,
) -> (Output, Natillera) {
  // Exactly one output may carry the token: no forked state, no shadow copy.
  expect [next_output] = state_outputs(outputs, state_token)
  expect True = next_output.address == state_address
  expect True = carries_state_token(next_output.value, state_token)
  expect InlineDatum(raw_next) = next_output.datum
  expect next: Natillera = raw_next
  (next_output, next)
}

fn contribute(
  current: Natillera,
  next: Natillera,
  tx: Transaction,
  next_output: Output,
  pot: Int,
) -> Bool {
  let member_count = list.length(current.members)
  // I3: exactly one member signs. With two member signatures it would be
  // ambiguous who the contribution is credited to, so the transaction is
  // rejected rather than guessed.
  expect [signer] =
    list.filter(tx.extra_signatories, fn(vk) { list.has(current.members, vk) })
  // I3: a member pays at most once per round.
  expect True = !list.has(current.contributed, signer)
  // Fail closed: a datum that cannot describe an open round must not accept
  // money (there would be no round in which to collect it).
  expect True = current.contribution > 0
  expect True = current.round >= 1 && current.round <= member_count
  // I4: the locked value grows by exactly the contribution -- no more (extra
  // weight) and no less (partial payment).
  expect True = lovelace_of(next_output.value) == pot + current.contribution
  // I3/I4: the only datum change is the singleton addition of the signer.
  datum_only_gained_contributor(current, next, signer)
}

/// The datum is identical except that `contributed` gained `signer` once.
fn datum_only_gained_contributor(
  current: Natillera,
  next: Natillera,
  signer: VerificationKeyHash,
) -> Bool {
  next.organizer == current.organizer
    && next.members == current.members
    && next.order == current.order
    && next.contribution == current.contribution
    && next.commission_bps == current.commission_bps
    && next.round == current.round
    && next.collected == current.collected
    && list.length(next.contributed) == list.length(current.contributed) + 1
    && list.has(next.contributed, signer)
    && list.all(current.contributed, fn(member) {
      list.has(next.contributed, member)
    })
}

fn collect(
  current: Natillera,
  next: Natillera,
  tx: Transaction,
  next_output: Output,
  pot: Int,
) -> Bool {
  let member_count = list.length(current.members)
  // I6: the turn exists and belongs to a member of the roster.
  expect True = current.round >= 1 && current.round <= member_count
  expect Some(payee) = list.at(current.order, current.round - 1)
  expect True = list.has(current.members, payee)
  // I5: the round is only paid when every member contributed. Checking the set
  // (not just the length) fails closed if the roster ever held duplicates.
  expect True = list.length(current.contributed) == member_count
  expect True = list.all(current.members, fn(member) {
    list.has(current.contributed, member)
  })
  // I6/I7: the member whose turn it is has not collected yet.
  expect True = !list.has(current.collected, payee)
  let fee = commission(current.contribution, member_count, current.commission_bps)
  let payout = current.contribution * member_count - fee
  // I8: a payout that cannot be computed must not be paid.
  expect True = payout >= 0 && fee >= 0
  // I6: the pot goes to the turn's member and to nobody else. Exact amount,
  // lovelace only.
  expect True = pays_exactly(tx.outputs, payee, payout)
  // I8: the commission, when non-zero, is an exact payment to the organizer.
  // Note that when the payee *is* the organizer, the payout and the commission
  // must still be separate outputs of their exact sizes.
  expect True = fee == 0 || pays_exactly(tx.outputs, current.organizer, fee)
  // I8/I9: everything not paid out stays locked at the validator. Because this
  // change is exact, no output can be funded out of the pot's remainder, which
  // is what stops the organizer (or the payee) from redirecting it.
  let change = pot - payout - fee
  expect True = change >= 0
  expect True = lovelace_of(next_output.value) == change
  // I7: `collected` grows by exactly the payee and the round advances.
  let expected_next =
    Natillera {
      ..current,
      round: current.round + 1,
      collected: list.push(current.collected, payee),
      contributed: [],
    }
  next == expected_next
}

fn reorder(
  current: Natillera,
  next: Natillera,
  new_order: List<VerificationKeyHash>,
  tx: Transaction,
  next_output: Output,
  pot: Int,
) -> Bool {
  let member_count = list.length(current.members)
  // The organizer is the keeper of the queue, so it must consent.
  expect True = list.has(tx.extra_signatories, current.organizer)
  // I10: a strict majority of the members must approve, in addition to the
  // organizer. `2 * approvals > member_count` is the integer form of "more
  // than half".
  let approvals =
    list.count(current.members, fn(member) {
      list.has(tx.extra_signatories, member)
    })
  expect True = approvals * 2 > member_count
  // I10: the new queue still holds every member exactly once.
  expect True = is_permutation(new_order, current.members)
  // I10: turns already taken keep their positions -- the past is immutable.
  let taken = list.length(current.collected)
  expect True = list.take(new_order, taken) == list.take(current.order, taken)
  expect True = list.all(current.collected, fn(member) {
    list.index_of(new_order, member) == list.index_of(current.order, member)
  })
  // I9: reordering moves no money.
  expect True = lovelace_of(next_output.value) == pot
  // Nothing but `order` changes.
  let expected_next = Natillera { ..current, order: new_order }
  next == expected_next
}

fn close(
  current: Natillera,
  tx: Transaction,
  state_token: PolicyId,
  state_address: Address,
  pot: Int,
) -> Bool {
  let member_count = list.length(current.members)
  // The natillera can only be closed after every member had its turn.
  expect True = current.round > member_count
  expect True = list.is_empty(current.contributed)
  // I1: the state token is burned and no second state UTxO survives.
  expect True = state_token_delta_is(tx.mint, state_token, -1)
  expect True = list.is_empty(state_outputs(tx.outputs, state_token))
  // I8: nothing may remain locked at the validator ...
  expect True = list.all(tx.outputs, fn(output) {
    output.address != state_address
  })
  // ... and the whole remaining pot goes to the organizer. `Cerrar` only ever
  // pays the organizer (I9: it cannot pay itself another member's round, and
  // the remaining value is by definition the untouched seed).
  pays_exactly(tx.outputs, current.organizer, pot)
}

// --------------------------------- TESTS -------------------------------------
// ------------------------------------------------------------------------------
// Each invariant has a test named after it. Positive tests assert the observable
// outcome (accepted, exact payee, exact amount, exact next datum); negative
// tests use `fail` so an unexpected acceptance breaks the suite.

const organizer_key: VerificationKeyHash =
  #"01010101010101010101010101010101010101010101010101010101"

const alice: VerificationKeyHash =
  #"02020202020202020202020202020202020202020202020202020202"

const bob: VerificationKeyHash =
  #"03030303030303030303030303030303030303030303030303030303"

const carol: VerificationKeyHash =
  #"04040404040404040404040404040404040404040404040404040404"

const dave: VerificationKeyHash =
  #"05050505050505050505050505050505050505050505050505050505"

const state_policy: PolicyId =
  #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

const contribution = 10_000_000

fn base_datum() -> Natillera {
  Natillera {
    organizer: organizer_key,
    members: [alice, bob, carol],
    order: [alice, bob, carol],
    contribution,
    commission_bps: 0,
    round: 1,
    collected: [],
    contributed: [],
  }
}

fn state_address() -> Address {
  address.from_script(state_policy)
}

fn state_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(state_policy, state_token_name, 1)
}

fn state_output_with(datum: Natillera, lovelace: Int) -> Output {
  Output {
    address: state_address(),
    value: state_value(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn state_input_with(datum: Natillera, lovelace: Int) -> Input {
  Input {
    output_reference: mock_output_reference(0),
    output: state_output_with(datum, lovelace),
  }
}

fn pubkey_output(key: VerificationKeyHash, lovelace: Int) -> Output {
  Output {
    address: address.from_verification_key(key),
    value: from_lovelace(lovelace),
    datum: NoDatum,
    reference_script: None,
  }
}

fn mock_tx(
  inputs: List<Input>,
  outputs: List<Output>,
  signers: List<VerificationKeyHash>,
) -> Transaction {
  Transaction { ..placeholder, inputs, outputs, extra_signatories: signers }
}

fn run(
  current: Natillera,
  redeemer: Redeemer,
  tx: Transaction,
) -> Bool {
  natillera.spend(
    state_policy,
    Some(current),
    redeemer,
    mock_output_reference(0),
    tx,
  )
}

// --- Happy paths -------------------------------------------------------------

test contribute_accepts_and_grows_the_pot_by_exactly_the_contribution() {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 15_000_000)],
      [alice],
    )
  lovelace_of(state_output_with(next, 15_000_000).value) == 15_000_000
    && run(current, Aportar, tx)
}

test collect_pays_the_turn_and_advances_the_round() {
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob, carol] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 5_000_000)],
      [alice],
    )
  // The turn's member gets the whole round pot and the change stays locked.
  pays_exactly(tx.outputs, alice, 30_000_000)
    && lovelace_of(state_output_with(next, 5_000_000).value) == 5_000_000
    && run(current, Cobrar, tx)
}

test reorder_with_a_member_majority_accepts() {
  let current = base_datum()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      // organizer plus 2 of 3 members = strict majority of members.
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test close_returns_the_remaining_pot_to_the_organizer() {
  let current =
    Natillera {
      ..base_datum(),
      round: 4,
      collected: [alice, bob, carol],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 5_000_000)],
        [pubkey_output(organizer_key, 5_000_000)],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  pays_exactly(tx.outputs, organizer_key, 5_000_000)
    && run(current, Cerrar, tx)
}

// --- I1: one state object ----------------------------------------------------

test i01_contribute_cannot_fork_the_state_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // Two live state UTxOs would let two different futures claim the pot.
      [state_output_with(next, 15_000_000), state_output_with(next, 1)],
      [alice],
    )
  run(current, Aportar, tx)
}

test i01_state_token_cannot_leave_the_validator_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [
        Output {
          address: address.from_verification_key(alice),
          value: state_value(15_000_000),
          datum: InlineDatum(next),
          reference_script: None,
        },
      ],
      [alice],
    )
  run(current, Aportar, tx)
}

// --- I3: only members contribute, once per round -----------------------------

test i03_non_member_cannot_contribute_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [dave] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 15_000_000)],
      [dave],
    )
  run(current, Aportar, tx)
}

test i03_member_cannot_contribute_twice_in_the_same_round_fail() fail {
  let current =
    Natillera { ..base_datum(), contributed: [alice] }
  // The datum cannot grow a second time for the same member.
  let next = Natillera { ..current, contributed: [alice, alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 15_000_000)],
      [state_output_with(next, 25_000_000)],
      [alice],
    )
  run(current, Aportar, tx)
}

test i03_two_member_signatures_are_ambiguous_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice, bob] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 15_000_000)],
      [alice, bob],
    )
  run(current, Aportar, tx)
}

// --- I4: a contribution is exact ---------------------------------------------

test i04_contribution_cannot_be_larger_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // One lovelace extra: a member must not buy extra weight.
      [state_output_with(next, 15_000_001)],
      [alice],
    )
  run(current, Aportar, tx)
}

test i04_contribution_cannot_be_smaller_fail() fail {
  let current = base_datum()
  let next = Natillera { ..current, contributed: [alice] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // One lovelace short: the round must not look complete on cheap payments.
      [state_output_with(next, 14_999_999)],
      [alice],
    )
  run(current, Aportar, tx)
}

// --- I5: a round is paid only when complete ---------------------------------

test i05_round_pays_only_when_complete_fail() fail {
  // Two of three members paid, but the transaction is otherwise the honest
  // collect transaction (full pot, exact payee, exact change).
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 5_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I6: only the turn collects ---------------------------------------------

test i06_only_the_turn_collects_fail() fail {
  // Round 1 is alice's turn; bob is paid instead.
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob, carol] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [bob],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 5_000_000)],
      [bob],
    )
  run(current, Cobrar, tx)
}

test i06_a_collected_member_cannot_collect_again_fail() fail {
  // Round 2 must go to bob, but alice (already collected) is paid again.
  let current =
    Natillera {
      ..base_datum(),
      round: 2,
      contributed: [alice, bob, carol],
      collected: [alice],
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [alice, alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 5_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I7: everyone collects exactly once -------------------------------------

test i07_collected_grows_by_exactly_the_payee_fail() fail {
  // The payout is correct for alice, but the datum also marks bob as collected.
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob, carol] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice, bob],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 5_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I8: the pot is conserved ------------------------------------------------

test i08_commission_is_exact_and_the_pot_is_conserved() {
  let current =
    Natillera {
      ..base_datum(),
      commission_bps: 1000,
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  // 10% of 30 ADA = 3 ADA. Pot 35 ADA = 27 payout + 3 commission + 5 change.
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [
        pubkey_output(alice, 27_000_000),
        pubkey_output(organizer_key, 3_000_000),
        state_output_with(next, 5_000_000),
      ],
      [alice],
    )
  pays_exactly(tx.outputs, alice, 27_000_000)
    && pays_exactly(tx.outputs, organizer_key, 3_000_000)
    && lovelace_of(state_output_with(next, 5_000_000).value) == 5_000_000
    && run(current, Cobrar, tx)
}

test i08_wrong_commission_fails() fail {
  let current =
    Natillera {
      ..base_datum(),
      commission_bps: 1000,
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  // The totals still add up to 35 ADA, but the organizer takes 5 ADA against a
  // 3 ADA commission: the rule, not just the arithmetic, must reject it.
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [
        pubkey_output(alice, 27_000_000),
        pubkey_output(organizer_key, 5_000_000),
        state_output_with(next, 3_000_000),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I9: the organizer cannot move the pot ----------------------------------

test i09_organizer_cannot_redirect_the_pot_fail() fail {
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob, carol] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  // The organizer pays itself the round and leaves the change: a valid-looking,
  // fully conserved transaction whose payee is wrong.
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [
        pubkey_output(organizer_key, 30_000_000),
        state_output_with(next, 5_000_000),
      ],
      [organizer_key],
    )
  run(current, Cobrar, tx)
}

test i09_change_must_return_to_the_validator_fail() fail {
  let current =
    Natillera { ..base_datum(), contributed: [alice, bob, carol] }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  // The payee is paid correctly but the 5 ADA change is sent to the organizer
  // instead of staying locked: the pot is being skimmed.
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [
        pubkey_output(alice, 30_000_000),
        pubkey_output(organizer_key, 5_000_000),
        state_output_with(next, 0),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I10: majority reorder, never the past ----------------------------------

test i10_reorder_without_a_member_majority_fails() fail {
  let current = base_datum()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      // Organizer plus a single member: not a strict majority of 3.
      [organizer_key, alice],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_without_the_organizer_fails() fail {
  let current = base_datum()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      // A member majority cannot depose the organizer's queue on its own.
      [alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_cannot_rewrite_a_collected_turn_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 3,
      collected: [alice, bob],
      contributed: [],
    }
  // alice and bob already had their turns; swapping them rewrites the past.
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_must_stay_a_permutation_fail() fail {
  let current = base_datum()
  // dave is not a member and carol disappears: not a permutation.
  let new_order = [alice, bob, dave]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

// --- Close -------------------------------------------------------------------

test close_requires_every_round_paid_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 3,
      collected: [alice, bob],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 5_000_000)],
        [pubkey_output(organizer_key, 5_000_000)],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}

test close_requires_the_state_token_burn_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 4,
      collected: [alice, bob, carol],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [pubkey_output(organizer_key, 5_000_000)],
      [organizer_key],
    )
  run(current, Cerrar, tx)
}

test close_cannot_leave_value_at_the_validator_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 4,
      collected: [alice, bob, carol],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 5_000_000)],
        // The whole pot reaches the organizer, but a lovelace-only output stays
        // behind at the script address: nothing may remain locked.
        [
          pubkey_output(organizer_key, 5_000_000),
          Output {
            address: state_address(),
            value: from_lovelace(0),
            datum: NoDatum,
            reference_script: None,
          },
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}

test close_must_pay_the_whole_pot_to_the_organizer_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 4,
      collected: [alice, bob, carol],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 5_000_000)],
        // 1 ADA is kept aside for a member: not "the remaining value".
        [
          pubkey_output(organizer_key, 4_000_000),
          pubkey_output(alice, 1_000_000),
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}
