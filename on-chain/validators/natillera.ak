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
///
/// Creation is the spend shape plus "nothing has happened yet", so it delegates
/// to `state_datum_is_valid` instead of restating the rules and drifting from
/// them.
pub fn creation_is_valid(datum: Natillera) -> Bool {
  state_datum_is_valid(datum, True)
    // The natillera starts in round 1 with no history.
    && datum.round == 1
    && list.is_empty(datum.collected)
    && list.is_empty(datum.contributed)
}

/// The shape rules that must hold on *every* spend, not only at creation.
///
/// The mint policy checks them once, but the datum can also arrive at this
/// address by an ordinary key spend of a token that was minted elsewhere: the
/// policy cannot name this script's hash (that would be a fixed-point equation,
/// since this validator is parameterised by the policy id), so nothing on the
/// mint side sees such a transfer. Revalidating the whole shape here, before any
/// redeemer logic, is what keeps a forged datum from moving money.
///
/// `live` is `True` for every redeemer that keeps the natillera running. Only
/// `Cerrar` may see a finished roster; while live there must be a turn left.
pub fn state_datum_is_valid(datum: Natillera, live: Bool) -> Bool {
  let member_count = list.length(datum.members)
  let collected_count = list.length(datum.collected)
  member_count >= 3
    // A duplicate roster entry would let one key collect twice (I3/I7).
    && list.unique(datum.members) == datum.members
    // I10: the turn order covers every member exactly once.
    && is_permutation(datum.order, datum.members)
    // I4: a zero contribution can never fill a round.
    && datum.contribution > 0
    && datum.commission_bps >= 0
    // I8: the commission is bounded on every spend, not just at creation.
    && datum.commission_bps <= max_commission_bps
    // I7: the round is exactly one past the collected turns, so `round` and
    // `collected` can never disagree about who was already paid.
    && datum.round == collected_count + 1
    // I7: a live natillera is in an open round; `Cerrar` reads round = n + 1.
    && datum.round >= 1
    && datum.round <= member_count + 1
    // I6/I7: both histories are duplicate-free subsets of the roster.
    && is_member_set(datum.collected, datum.members)
    && is_member_set(datum.contributed, datum.members)
    // While live, at least one turn is still to be paid.
    && (!live || collected_count < member_count)
}

/// `who` holds only members of `members`, each at most once.
fn is_member_set(
  who: List<VerificationKeyHash>,
  members: List<VerificationKeyHash>,
) -> Bool {
  list.unique(who) == who && list.all(who, fn(member) {
    list.has(members, member)
  })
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
    // I11: the mint policy validates the datum once, at birth, but a state
    // token minted elsewhere can be handed to this address by an ordinary key
    // spend that no validator sees. So the whole shape is revalidated on every
    // spend, before any redeemer logic, and only `Cerrar` may see a finished
    // roster. A datum that does not describe a natillera moves no money.
    expect True = state_datum_is_valid(current, redeemer != Cerrar)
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

const eve: VerificationKeyHash =
  #"06060606060606060606060606060606060606060606060606060606"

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

// --- The `collected` order is part of the deployed ABI ------------------------
// `collect` compares the whole next datum, so the order inside `collected` is a
// rule, not a detail: the deployed validator builds its expected datum with
// `list.push`, and in this stdlib `push(self, elem)` prepends -- its body is
// `[elem, ..self]`. `collected` is therefore written newest-first.
//
// That trap is invisible while the list is empty, and it cost a live preprod
// `Cobrar`: round 1 (with `collected = []`) was accepted, round 2 (with one
// entry) was rejected by the ledger, because the off-chain builder appended
// chronologically. These tests pin the order in both directions so the rule
// cannot be "fixed" silently: changing it changes the script hash, which
// changes the state address, which strands any natillera already running.

test collect_round_two_pays_the_next_turn_and_advances_the_round() {
  // The live round-2 datum from preprod: one entry in `collected`, a fully
  // contributed round, the pot at `contribution * n + rent buffer`, and a
  // payout of `contribution * n`.
  let current =
    Natillera {
      ..base_datum(),
      round: 2,
      collected: [alice],
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [bob, alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 5_000_000)],
      [bob],
    )
  // bob is the second turn, the payout is the whole round pot, and the rent
  // buffer is the only value left at the script.
  pays_exactly(tx.outputs, bob, 30_000_000)
    && lovelace_of(state_output_with(next, 5_000_000).value) == 5_000_000
    && run(current, Cobrar, tx)
}

test collect_round_three_keeps_collected_newest_first() {
  // After two collects the history is `[bob, alice]` (newest first); the third
  // round puts carol in front of it.
  let current =
    Natillera {
      ..base_datum(),
      round: 3,
      collected: [bob, alice],
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera {
      ..current,
      round: 4,
      collected: [carol, bob, alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [pubkey_output(carol, 30_000_000), state_output_with(next, 5_000_000)],
      [carol],
    )
  run(current, Cobrar, tx)
}

test collect_requires_collected_newest_first_fail() fail {
  // The exact shape the off-chain builder emitted on preprod: round 2, paid
  // correctly, but `collected` appended chronologically (`[alice, bob]`). The
  // deployed validator rejects it -- that was the reported ledger failure. The
  // builder, not the validator, has to change: the script hash is already on
  // chain.
  let current =
    Natillera {
      ..base_datum(),
      round: 2,
      collected: [alice],
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [alice, bob],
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
  // The record has already paid bob, but round 2 is bob's turn again. The
  // transaction is otherwise the honest collect for bob (correct payee, correct
  // payout, correct change), so the `!list.has(collected, payee)` guard is the
  // only reason it must fail.
  let current =
    Natillera {
      ..base_datum(),
      round: 2,
      contributed: [alice, bob, carol],
      collected: [bob],
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [bob, bob],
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

// --- I11: every spend revalidates the datum's shape -------------------------
// The witnesses below were all live under the previous validator: the mint
// policy checked the datum once, at birth, but the spend side only enforced
// continuity, so a crafted datum handed to this address could drain the pot.
// The shape check runs before any redeemer logic, so each test fails for that
// reason and not because a payout or a signature was forgotten.

/// An otherwise-honest `Aportar` for `current`: alice pays one contribution.
fn aportar_tx(current: Natillera) -> Transaction {
  let next =
    Natillera { ..current, contributed: list.push(current.contributed, alice) }
  mock_tx(
    [state_input_with(current, 5_000_000)],
    [state_output_with(next, 5_000_000 + current.contribution)],
    [alice],
  )
}

/// The member whose turn `current.round` points at, or alice when a crafted
/// datum puts the round outside `order`.
fn turn_payee(current: Natillera) -> VerificationKeyHash {
  when list.at(current.order, current.round - 1) is {
    Some(payee) -> payee
    None -> alice
  }
}

/// An otherwise-honest `Cobrar` for `current`: the turn is paid its full pot and
/// the change stays locked.
fn cobrar_tx(current: Natillera) -> Transaction {
  let payee = turn_payee(current)
  let member_count = list.length(current.members)
  let fee =
    commission(current.contribution, member_count, current.commission_bps)
  let payout = current.contribution * member_count - fee
  let raw_change = 35_000_000 - payout - fee
  let change = if raw_change < 0 {
    0
  } else {
    raw_change
  }
  let next =
    Natillera {
      ..current,
      round: current.round + 1,
      collected: list.push(current.collected, payee),
      contributed: [],
    }
  mock_tx(
    [state_input_with(current, 35_000_000)],
    [pubkey_output(payee, payout), state_output_with(next, change)],
    [payee],
  )
}

/// An otherwise-honest `Reordenar` that keeps the current order and moves no
/// money, signed by the organizer plus two members.
fn reordenar_tx(current: Natillera) -> Transaction {
  mock_tx(
    [state_input_with(current, 5_000_000)],
    [state_output_with(current, 5_000_000)],
    [organizer_key, alice, bob],
  )
}

/// An otherwise-honest `Cerrar`: burns the token and returns the pot.
fn cerrar_tx(current: Natillera) -> Transaction {
  Transaction {
    ..mock_tx(
      [state_input_with(current, 5_000_000)],
      [pubkey_output(organizer_key, 5_000_000)],
      [organizer_key],
    ),
    mint: from_asset(state_policy, state_token_name, -1),
  }
}

fn datum_with_duplicate_member() -> Natillera {
  Natillera {
    ..base_datum(),
    members: [alice, bob, alice],
    order: [alice, bob, alice],
  }
}

fn datum_with_order_not_a_permutation() -> Natillera {
  Natillera { ..base_datum(), order: [alice, bob, bob] }
}

fn datum_with_zero_contribution() -> Natillera {
  Natillera { ..base_datum(), contribution: 0 }
}

// --- The drain: `round` must equal length(collected) + 1 ---------------------

test i11_forged_round_cannot_contribute_fail() fail {
  // Live state claiming round 3 with an empty `collected`. Every other field is
  // coherent, so under the old validator this `Aportar` was accepted.
  let current = Natillera { ..base_datum(), round: 3, collected: [] }
  run(current, Aportar, aportar_tx(current))
}

test i11_forged_round_cannot_drain_the_pot_fail() fail {
  // The full witness: round 3 with `collected: []` on a 35 ADA pot. `Cobrar`
  // pays carol (order[2]) 30 ADA, alice and bob are never repaid, and `Cerrar`
  // then returns the residue to the organizer.
  let current =
    Natillera {
      ..base_datum(),
      round: 3,
      collected: [],
      contributed: [alice, bob, carol],
    }
  run(current, Cobrar, cobrar_tx(current))
}

test i11_forged_round_cannot_close_fail() fail {
  // The same forged state one step later: the token burns and the residue goes
  // to the organizer, so nothing could ever re-check the datum.
  let current =
    Natillera { ..base_datum(), round: 4, collected: [], contributed: [] }
  run(current, Cerrar, cerrar_tx(current))
}

test i11_round_too_high_for_collected_fails() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 3,
      collected: [alice],
      contributed: [alice, bob, carol],
    }
  run(current, Cobrar, cobrar_tx(current))
}

test i11_round_too_low_for_collected_fails() fail {
  let current =
    Natillera {
      ..base_datum(),
      round: 2,
      collected: [],
      contributed: [alice, bob, carol],
    }
  run(current, Cobrar, cobrar_tx(current))
}

// --- The commission cap holds on the spend side too --------------------------

test i11_commission_above_the_cap_cannot_be_collected_fail() fail {
  // The transaction is otherwise the honest collect at 9000 bps: alice gets her
  // 3 ADA payout, the organizer gets 27 ADA, and the 5 ADA change stays locked.
  // Under the old validator it was accepted, because only creation checked the
  // 10% cap.
  let current =
    Natillera {
      ..base_datum(),
      commission_bps: 9000,
      contributed: [alice, bob, carol],
    }
  let next =
    Natillera { ..current, round: 2, collected: [alice], contributed: [] }
  let tx =
    mock_tx(
      [state_input_with(current, 35_000_000)],
      [
        pubkey_output(alice, 3_000_000),
        pubkey_output(organizer_key, 27_000_000),
        state_output_with(next, 5_000_000),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- A malformed datum is rejected on every redeemer path --------------------

test i11_duplicate_member_cannot_contribute_fail() fail {
  let current = datum_with_duplicate_member()
  run(current, Aportar, aportar_tx(current))
}

test i11_duplicate_member_cannot_collect_fail() fail {
  let current = datum_with_duplicate_member()
  run(current, Cobrar, cobrar_tx(current))
}

test i11_duplicate_member_cannot_reorder_fail() fail {
  let current = datum_with_duplicate_member()
  run(current, Reordenar { order: current.order }, reordenar_tx(current))
}

test i11_duplicate_member_cannot_close_fail() fail {
  let current =
    Natillera {
      ..datum_with_duplicate_member(),
      round: 4,
      collected: [alice, bob, alice],
    }
  run(current, Cerrar, cerrar_tx(current))
}

test i11_order_not_a_permutation_cannot_contribute_fail() fail {
  let current = datum_with_order_not_a_permutation()
  run(current, Aportar, aportar_tx(current))
}

test i11_order_not_a_permutation_cannot_collect_fail() fail {
  let current = datum_with_order_not_a_permutation()
  run(current, Cobrar, cobrar_tx(current))
}

test i11_order_not_a_permutation_cannot_reorder_fail() fail {
  let current = datum_with_order_not_a_permutation()
  run(current, Reordenar { order: current.order }, reordenar_tx(current))
}

test i11_order_not_a_permutation_cannot_close_fail() fail {
  let current =
    Natillera {
      ..datum_with_order_not_a_permutation(),
      round: 4,
      collected: [alice, bob, carol],
    }
  run(current, Cerrar, cerrar_tx(current))
}

test i11_zero_contribution_cannot_contribute_fail() fail {
  let current = datum_with_zero_contribution()
  run(current, Aportar, aportar_tx(current))
}

test i11_zero_contribution_cannot_collect_fail() fail {
  let current = datum_with_zero_contribution()
  run(current, Cobrar, cobrar_tx(current))
}

test i11_zero_contribution_cannot_reorder_fail() fail {
  // Reordering moves no money, so only the shape check stops a zero
  // contribution from sitting in the state.
  let current = datum_with_zero_contribution()
  run(current, Reordenar { order: current.order }, reordenar_tx(current))
}

test i11_zero_contribution_cannot_close_fail() fail {
  let current =
    Natillera {
      ..datum_with_zero_contribution(),
      round: 4,
      collected: [alice, bob, carol],
    }
  run(current, Cerrar, cerrar_tx(current))
}

// --- I10: the majority boundary, even and odd --------------------------------

fn datum_with_four_members() -> Natillera {
  Natillera {
    ..base_datum(),
    members: [alice, bob, carol, dave],
    order: [alice, bob, carol, dave],
  }
}

fn datum_with_five_members() -> Natillera {
  Natillera {
    ..datum_with_four_members(),
    members: [alice, bob, carol, dave, eve],
    order: [alice, bob, carol, dave, eve],
  }
}

test i10_two_of_four_members_is_not_a_majority_fail() fail {
  // 2 * 2 = 4 is not > 4: exactly half is not a majority.
  let current = datum_with_four_members()
  let new_order = [bob, alice, carol, dave]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_three_of_four_members_accepts() {
  let current = datum_with_four_members()
  let new_order = [bob, alice, carol, dave]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_two_of_five_members_is_not_a_majority_fail() fail {
  // 2 * 2 = 4 is not > 5.
  let current = datum_with_five_members()
  let new_order = [bob, alice, carol, dave, eve]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_three_of_five_members_accepts() {
  let current = datum_with_five_members()
  let new_order = [bob, alice, carol, dave, eve]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}

