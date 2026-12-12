use aiken/collection/list
use aiken/crypto.{VerificationKeyHash, sha2_256}
use aiken/interval.{Interval, IntervalBound, Finite}
use aiken/primitive/bytearray
use cardano/address
use cardano/address.{Address}
use cardano/assets.{
  AssetName, Assets, PolicyId, add, from_asset, from_lovelace, lovelace_of,
}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, find_input,
  placeholder,
}
use helpers.{
  mock_output_reference, mock_settings_input, test_settings_policy,
  test_settings_token_name, with_settings,
}
use natillera_helpers.{
  carries_state_token, commission, is_permutation, max_commission_bps,
  pays_exactly, state_outputs, state_token_delta_is, state_token_name,
}
use protocol_settings

// The natillera spend validator, version 3. One UTxO holds the whole state of
// the club: the roster, the turn order, the round, who paid and who collected.
// The state token (minted once by `state_token`) marks that UTxO and makes it
// unique, so every rule below has a single, auditable subject.
//
// Version 3 adds one rule to v2: **`Cobrar` reads the contracts-library
// `Settings` protocol and refuses to pay the pot while `pause_protocol` is
// `True`**. The Settings UTxO arrives as a reference input and must hold the
// settings NFT under the policy this validator is parameterised by; a missing
// or foreign reference input fails closed. A pause gates the payout only:
// `Aportar`, `Reordenar`, `Cerrar` and `Cancelar` are unaffected, so a pause can
// never trap money.
//
// Version 2 closed four audit findings on top of the v1 rules:
//
//   • C1 — a `deadline` (POSIX ms) and a new `Cancelar` redeemer. A member who
//     stops paying can no longer deadlock the pot: once the round's deadline has
//     passed and the round is not fully contributed, anyone may cancel and the
//     members who paid the open round get their money back.
//   • C2 — the turn order is no longer chosen off chain. Each member sends a
//     32-byte `commitment` with its first contribution; the transaction that
//     completes round 1 writes the order those commitments imply, computed here
//     by `compute_order` and rechecked by anyone (see `spec/natillera.md`).
//   • A1 — `Reordenar` only exists before the first collect and every member
//     whose position changes must sign.
//   • A3 — a per-member `bond` paid with the round-1 contribution, returned by
//     `Cerrar` and shared out by `Cancelar`.
//
// None of the v1 rules were relaxed: exact payout, exact change, the rent
// buffer, the one-shot token, the commission cap and the full datum
// revalidation on every spend (I11) are all still here.

/// The natillera roster and its progress. Fixed fields (`organizer`, `members`,
/// `contribution`, `commission_bps`, `round_duration`, `bond`) are written once
/// at creation; `round`, `collected`, `contributed`, `deadline`, `commitments`
/// and `order` move as the club runs.
pub type Natillera {
  organizer: VerificationKeyHash,
  members: List<VerificationKeyHash>,
  /// The turn order: a permutation of `members`. Empty until round 1 is
  /// complete, because the draw needs every member's commitment (C2).
  order: List<VerificationKeyHash>,
  /// Lovelace per member per round.
  contribution: Int,
  /// 0..1000 basis points of the round pot.
  commission_bps: Int,
  /// 1..length(members) while open, length(members) + 1 once finished.
  round: Int,
  /// Who already took the pot, newest first.
  collected: List<VerificationKeyHash>,
  /// Who paid in the current round.
  contributed: List<VerificationKeyHash>,
  /// C1: POSIX time in milliseconds at which the open round may be cancelled.
  /// Set at creation to "creation time + round_duration" and advanced by
  /// `round_duration` on every collect. Advisory: nothing reads it except
  /// `Cancelar`, which the members (or anyone) must choose to use.
  deadline: Int,
  /// C1: how much each collect advances `deadline`.
  round_duration: Int,
  /// C2: each member's 32-byte commitment, sent with its first contribution.
  commitments: List<(VerificationKeyHash, ByteArray)>,
  /// A3: per-member bond, paid together with the round-1 contribution.
  bond: Int,
}

/// What a spend of the state UTxO is allowed to do. Constructor order is part
/// of the ABI: `Aportar` 0, `Cobrar` 1, `Reordenar` 2, `Cerrar` 3,
/// `Cancelar` 4.
pub type Redeemer {
  /// C2: the member's commitment. Exactly 32 bytes in round 1, empty afterwards.
  Aportar { commitment: ByteArray }
  Cobrar
  Reordenar { order: List<VerificationKeyHash> }
  Cerrar
  Cancelar
}

/// C2: every commitment is exactly this many bytes.
pub const commitment_bytes: Int = 32

/// The rules of the Create transaction. They live here because the datum shape
/// lives here; the minting policy calls this function, since minting the state
/// token is the only moment a natillera comes into existence.
///
/// Creation is the spend shape plus "nothing has happened yet", so it delegates
/// to `state_datum_is_valid` instead of restating the rules and drifting from
/// them.
pub fn creation_is_valid(datum: Natillera) -> Bool {
  state_datum_is_valid(datum, True)
    // The natillera starts in round 1 with no history and no drawn order: the
    // order only exists once every member has committed (C2).
    && datum.round == 1
    && list.is_empty(datum.collected)
    && list.is_empty(datum.contributed)
    && list.is_empty(datum.commitments)
    && list.is_empty(datum.order)
}

/// The shape rules that must hold on *every* spend, not only at creation.
///
/// The mint policy checks them once, but the datum can also arrive at this
/// address by an ordinary key spend of a token that was minted elsewhere: the
/// policy cannot name this script's hash (that would be a fixed-point equation,
/// since this validator is parameterised by the policy id), so nothing on the
/// mint side sees such a transfer. Revalidating the whole shape here, before any
/// redeemer logic, is what keeps a forged datum from moving money (I11).
///
/// `live` is `True` for every redeemer that keeps the natillera running. Only
/// `Cerrar` and `Cancelar` may see a finished roster.
pub fn state_datum_is_valid(datum: Natillera, live: Bool) -> Bool {
  let member_count = list.length(datum.members)
  let collected_count = list.length(datum.collected)
  member_count >= 3
    // A duplicate roster entry would let one key collect twice (I3/I7).
    && list.unique(datum.members) == datum.members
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
    // C1: a deadline is what makes `Cancelar` computable at all. Both fields
    // are fixed at creation and only `deadline` ever moves.
    && datum.deadline > 0
    && datum.round_duration > 0
    // A3: a bond may be zero (the v2 default keeps it non-zero, but zero is a
    // meaningful "no collateral" club) and can never be negative.
    && datum.bond >= 0
    // C2: the commitments are exactly one 32-byte value per member, and they
    // appear in the same round as the contributions they came with.
    && commitments_are_valid(datum, member_count)
    // C2: `order` exists exactly when it can be drawn or has been drawn.
    && order_is_valid(datum, member_count)
    // While live, at least one turn is still to be paid.
    && (!live || collected_count < member_count)
}

/// C2: the commitment list is duplicate-free, holds only members, is made of
/// 32-byte values, and tracks the round-1 contributions one for one. After
/// round 1 it holds every member's commitment and never changes.
fn commitments_are_valid(datum: Natillera, member_count: Int) -> Bool {
  let keys =
    list.map(datum.commitments, fn(entry) {
      let (who, _) = entry
      who
    })
  list.unique(keys) == keys
    && list.all(keys, fn(key) { list.has(datum.members, key) })
    && list.all(datum.commitments, fn(entry) {
      let (_, commitment) = entry
      bytearray.length(commitment) == commitment_bytes
    })
    && list.length(keys) <= member_count
    && (
      if datum.round == 1 {
        list.length(keys) == list.length(datum.contributed)
          && list.all(keys, fn(key) { list.has(datum.contributed, key) })
      } else {
        list.length(keys) == member_count
      }
    )
}

/// C2: before round 1 completes there is no order yet and there must be none;
/// from the moment round 1 is fully contributed (and forever after) the order
/// is a permutation of the roster.
fn order_is_valid(datum: Natillera, member_count: Int) -> Bool {
  let round_one_unfinished =
    datum.round == 1 && list.length(datum.contributed) < member_count
  if round_one_unfinished {
    list.is_empty(datum.order)
  } else {
    is_permutation(datum.order, datum.members)
  }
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

// ------------------------------ THE DRAW (C2) --------------------------------
// The order is a pure function of the commitments and the seed UTxO, so anyone
// can recompute it off chain and see that the transaction that completed round 1
// wrote the only order it could have written.
//
//   key(m) = sha2_256( commitment(m) || seed.transaction_id || m )
//   order  = members sorted by key(m) ascending, ties broken by m ascending
//
// `commitment(m)` is the 32-byte value member `m` sent with its first
// contribution; `seed.transaction_id` is the 32-byte hash of the seed UTxO that
// parameterises the one-shot state token. Both are fixed before the draw, so no
// participant can influence the result except by choosing its own commitment --
// and the last member to contribute can still grind that choice (see
// `spec/natillera.md`, "The draw").

/// The sort key of one member: 32 bytes, uniform for any commitment. The seed
/// UTxO enters as its transaction id plus its output index, so two natilleras
/// seeded by different outputs never share a key.
pub fn order_key(
  commitment: ByteArray,
  seed: OutputReference,
  member: VerificationKeyHash,
) -> ByteArray {
  sha2_256(
    bytearray.concat(
      bytearray.concat(
        bytearray.concat(commitment, seed.transaction_id),
        bytearray.from_int_big_endian(seed.output_index, 8),
      ),
      member,
    ),
  )
}

/// C2: the turn order implied by `commitments` for this `seed`.
pub fn compute_order(
  commitments: List<(VerificationKeyHash, ByteArray)>,
  seed: OutputReference,
  members: List<VerificationKeyHash>,
) -> List<VerificationKeyHash> {
  let key_of =
    fn(member) {
      expect Some(commitment) =
        list.find_map(commitments, fn(entry) {
          let (who, value) = entry
          if who == member {
            Some(value)
          } else {
            None
          }
        })
      order_key(commitment, seed, member)
    }
  list.sort(members, fn(left, right) {
    when bytearray.compare(key_of(left), key_of(right)) is {
      Equal -> bytearray.compare(left, right)
      other -> other
    }
  })
}

validator natillera(
  state_token: PolicyId,
  seed: OutputReference,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) {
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
    // spend, before any redeemer logic, and only the two closing redeemers may
    // see a finished roster. A datum that does not describe a natillera moves
    // no money.
    expect True = state_datum_is_valid(current, keeps_running(redeemer))
    when redeemer is {
      Aportar { commitment } -> {
        let (next_output, next) =
          expect_continuing_state(tx.outputs, state_address, state_token)
        contribute(current, next, tx, next_output, pot, commitment, seed)
      }
      Cobrar -> {
        // v3: the contracts-library Settings gate. `read` resolves the datum of
        // the reference input holding the settings NFT under `settings_policy`
        // (`test_settings_*` in tests). It fails closed when that reference
        // input is missing, when it is not the settings UTxO, or when its datum
        // is malformed -- so the pot only moves on positive evidence that the
        // protocol is live. Both parameters come from the compiled script, never
        // from a datum or a redeemer, so a caller cannot choose its own Settings.
        let settings =
          protocol_settings.read(tx, settings_policy, settings_token_name)
        expect True = !settings.pause_protocol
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
      Cancelar -> cancel(current, tx, state_token, state_address, pot)
    }
  }

  else(_) {
    fail
  }
}

/// A redeemer that leaves the natillera running (every one but the two closing
/// redeemers).
fn keeps_running(redeemer: Redeemer) -> Bool {
  when redeemer is {
    Cerrar -> False
    Cancelar -> False
    _ -> True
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
  commitment: ByteArray,
  seed: OutputReference,
) -> Bool {
  let member_count = list.length(current.members)
  let first_round = current.round == 1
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
  // C2: the commitment arrives with the first contribution and only then. A
  // later contribution must not smuggle one in, because the draw is already
  // decided.
  expect True = if first_round {
    bytearray.length(commitment) == commitment_bytes
  } else {
    bytearray.is_empty(commitment)
  }
  let expected_commitments = if first_round {
    list.push(current.commitments, (signer, commitment))
  } else {
    current.commitments
  }
  // A3: the bond rides along with the first contribution. Every later round is
  // exactly `contribution`.
  let expected_growth = current.contribution + if first_round {
    current.bond
  } else {
    0
  }
  // I4: the locked value grows by exactly that -- no more (extra weight) and no
  // less (partial payment).
  expect True = lovelace_of(next_output.value) == pot + expected_growth
  // C2: the moment the last member of round 1 contributes, the order is drawn
  // and written. Any other order is rejected; before that moment `order` stays
  // empty.
  let expected_order = if first_round && list.length(current.commitments) + 1 == member_count {
    compute_order(expected_commitments, seed, current.members)
  } else {
    current.order
  }
  // I3/I4/C2: the only datum change is the singleton addition of the signer,
  // its commitment, and -- on the last round-1 contribution -- the drawn order.
  // Every other field is compared by value, so a transaction cannot smuggle in
  // a second change.
  next.organizer == current.organizer
    && next.members == current.members
    && next.contribution == current.contribution
    && next.commission_bps == current.commission_bps
    && next.round == current.round
    && next.collected == current.collected
    && next.deadline == current.deadline
    && next.round_duration == current.round_duration
    && next.bond == current.bond
    && next.order == expected_order
    // `contributed` and `commitments` are *sets*: the order inside them is not
    // part of the contract, so a builder may append or prepend. Fixing an order
    // here would silently break every builder that chose the other one (v1's
    // rule was set-based for exactly that reason: the off-chain appends while
    // `list.push` prepends, and both are accepted).
    && gained_exactly(current.contributed, next.contributed, signer)
    && (
      if first_round {
        gained_exactly(
          current.commitments,
          next.commitments,
          (signer, commitment),
        )
      } else {
        next.commitments == current.commitments
      }
    )
}

/// `next` holds every element of `previous` plus exactly `elem`, in any order
/// and with no duplicates (I3: one member pays once per round).
fn gained_exactly(previous: List<a>, next: List<a>, elem: a) -> Bool {
  list.length(next) == list.length(previous) + 1
    && list.unique(next) == next
    && list.has(next, elem)
    && list.all(previous, fn(item) { list.has(next, item) })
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
  // C1: the deadline of the new round is one round duration later, so the
  // deadline is always "the current round's end", not the club's.
  let expected_next =
    Natillera {
      ..current,
      round: current.round + 1,
      collected: list.push(current.collected, payee),
      contributed: [],
      deadline: current.deadline + current.round_duration,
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
  // A1: the organizer's queue can only be touched before the first round is
  // paid. The window opens when round 1 has been fully contributed (that is
  // when the drawn order exists) and closes at the first collect, because
  // `round == 1` also means `collected` is empty.
  expect True = current.round == 1
  expect True = list.is_empty(current.collected)
  // The order must already exist: there is nothing to reorder before the draw.
  expect True = list.length(current.order) == member_count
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
  // A1: every member whose position changes must sign. A majority that moves a
  // third party's turn without that party's consent is exactly what the audit
  // found; it is now refused.
  expect True = list.all(current.members, fn(member) {
    list.index_of(current.order, member) == list.index_of(new_order, member)
      || list.has(tx.extra_signatories, member)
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
  // A3: every member gets its bond back. `Cerrar` is only reachable once every
  // round is complete, and a round completes only when every member paid it, so
  // at this point every member did contribute every round.
  let bond_total = current.bond * member_count
  expect True = pot >= bond_total
  expect True = current.bond == 0 || list.all(current.members, fn(member) {
    pays_exactly(tx.outputs, member, current.bond)
  })
  // ... and the rest of the pot -- by construction the untouched seed and the
  // rent buffer -- goes to the organizer. Every lovelace is accounted for: the
  // bonds above and this remainder are exactly `pot`.
  let remainder = pot - bond_total
  remainder == 0 || pays_exactly(tx.outputs, current.organizer, remainder)
}

/// C1: the escape hatch. Once the open round's deadline has passed and the
/// round is not fully contributed, anyone may cancel: the state token is burned,
/// nothing stays at the script, and the value locked there is split equally
/// among the members who did pay the open round (or among every member when
/// nobody did). That is "each contributor gets its contribution and its bond
/// back, and the bonds of the members who did not pay are shared among them".
///
/// The whole state value is distributed -- contributions of the open round, the
/// bonds of every member and the rent buffer -- so no lovelace is left behind.
/// Integer division leaves fewer than `length(payees)` lovelace; those go to the
/// first payee in the datum's list, which keeps the split deterministic and
/// recomputable.
fn cancel(
  current: Natillera,
  tx: Transaction,
  state_token: PolicyId,
  state_address: Address,
  pot: Int,
) -> Bool {
  let member_count = list.length(current.members)
  // C1: only an open round can be cancelled, and only while it is incomplete.
  // A complete round must be collected: that is the whole point.
  expect True = current.round >= 1 && current.round <= member_count
  expect True = list.length(current.contributed) < member_count
  // C1: the transaction's own validity range says the deadline has passed. The
  // ledger gives no "now", so this is the only honest source of time. The
  // lower bound of the range must be at or after `deadline`.
  expect True = validity_starts_at_or_after(tx.validity_range, current.deadline)
  // I1: the state token is burned and no second state UTxO survives.
  expect True = state_token_delta_is(tx.mint, state_token, -1)
  expect True = list.is_empty(state_outputs(tx.outputs, state_token))
  // I8: nothing may remain locked at the validator ...
  expect True = list.all(tx.outputs, fn(output) {
    output.address != state_address
  })
  // C1/A3: who is paid. The members who paid the open round, in the datum's own
  // order (newest contribution first); when nobody paid, every member.
  let payees = if list.is_empty(current.contributed) {
    current.members
  } else {
    current.contributed
  }
  let payee_count = list.length(payees)
  expect True = payee_count > 0
  let share = pot / payee_count
  // A zero share would need a zero-lovelace output; fail closed instead.
  expect True = share > 0
  let remainder = pot - share * payee_count
  // I8: every lovelace leaves the script, and only to those payees.
  list.all(
    list.indexed_map(payees, fn(index, payee) {
      pays_exactly(tx.outputs, payee, share + if index == 0 { remainder } else { 0 })
    }),
    fn(paid) { paid },
  )
}

/// C1: `range` starts at or after `point`. An inclusive lower bound counts as
/// "at"; an exclusive one must be strictly greater.
fn validity_starts_at_or_after(range: Interval, point: Int) -> Bool {
  when range.lower_bound is {
    IntervalBound { bound_type: Finite(start), is_inclusive } ->
      if is_inclusive {
        start >= point
      } else {
        start > point
      }
    _ -> False
  }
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

const bond = 5_000_000

/// The creation time the fixtures use, in POSIX milliseconds.
const deadline_zero = 1_700_000_000_000

/// 30 days, in milliseconds.
const round_duration = 2_592_000_000

// These commitments draw the roster order (see the C2 pin test below).
const c_alice: ByteArray =
  #"1111111111111111111111111111111111111111111111111111111111111111"

const c_bob: ByteArray =
  #"3333333333333333333333333333333333333333333333333333333333333333"

const c_carol: ByteArray =
  #"8888888888888888888888888888888888888888888888888888888888888888"

// A second set of commitments that draws a different order.
const c_alt_alice: ByteArray =
  #"0000000000000000000000000000000000000000000000000000000000000000"

const c_alt_bob: ByteArray =
  #"6666666666666666666666666666666666666666666666666666666666666666"

const c_alt_carol: ByteArray =
  #"1111111111111111111111111111111111111111111111111111111111111111"

const c_dave: ByteArray =
  #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"

const c_eve: ByteArray =
  #"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"

/// The seed UTxO the validator is parameterised by in these tests. Its
/// transaction id is 32 zero bytes, which is what the expected draws below use.
fn seed() -> OutputReference {
  mock_output_reference(0)
}

fn base_datum() -> Natillera {
  Natillera {
    organizer: organizer_key,
    members: [alice, bob, carol],
    // C2: the order is drawn, so a fresh natillera has none.
    order: [],
    contribution,
    commission_bps: 0,
    round: 1,
    collected: [],
    contributed: [],
    deadline: deadline_zero,
    round_duration,
    commitments: [],
    bond,
  }
}

/// Round 1 fully contributed with `aa/bb/cc` commitments. The draw for those
/// commitments and this seed is the roster order (pinned below).
fn round_one_complete() -> Natillera {
  Natillera {
    ..base_datum(),
    order: [alice, bob, carol],
    contributed: [carol, bob, alice],
    commitments: [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
  }
}

/// The value a fully contributed round 1 leaves: the seed plus one contribution
/// and one bond per member.
const pot_after_round_one = 5_000_000 + 3 * (contribution + bond)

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
  Transaction {
    ..placeholder,
    inputs,
    outputs,
    extra_signatories: signers,
    // v3: every fixture carries a live Settings reference input by default, as
    // an honest `Cobrar` must. Use `with_settings(tx, True)` for the paused case
    // and `reference_inputs: []` for the missing one.
    reference_inputs: [mock_settings_input(False)],
  }
}

fn run(
  current: Natillera,
  redeemer: Redeemer,
  tx: Transaction,
) -> Bool {
  natillera.spend(
    state_policy,
    seed(),
    test_settings_policy,
    test_settings_token_name,
    Some(current),
    redeemer,
    mock_output_reference(0),
    tx,
  )
}

/// A transaction whose validity range starts `start` milliseconds after the
/// epoch: the only way a validator may read "the deadline has passed".
fn tx_valid_from(tx: Transaction, start: Int) -> Transaction {
  Transaction {
    ..tx,
    validity_range: Interval {
      lower_bound: IntervalBound {
        bound_type: Finite(start),
        is_inclusive: True,
      },
      upper_bound: IntervalBound {
        bound_type: Finite(start + 3_600_000),
        is_inclusive: True,
      },
    },
  }
}

/// The same list with its first element moved to the end. For a unique list of
/// three or more elements this is never the same permutation.
fn rotated_one(items: List<a>) -> List<a> {
  list.concat(list.drop(items, 1), [list.expect_head(items)])
}

// --- C2: the draw is a pure function anyone can recompute --------------------

test c02_the_order_function_is_pinned() {
  // These two vectors are recomputed in `off-chain/src/natillera.test.ts` with
  // the same inputs, so both sides of the contract agree on the draw.
  let identity =
    compute_order(
      [(alice, c_alice), (bob, c_bob), (carol, c_carol)],
      seed(),
      [alice, bob, carol],
    )
  let other =
    compute_order(
      [(alice, c_alt_alice), (bob, c_alt_bob), (carol, c_alt_carol)],
      seed(),
      [alice, bob, carol],
    )
  identity == [alice, bob, carol] && other == [alice, carol, bob]
}

test c02_the_draw_does_not_depend_on_the_commitment_order() {
  let a =
    compute_order(
      [(alice, c_alice), (bob, c_bob), (carol, c_carol)],
      seed(),
      [alice, bob, carol],
    )
  let b =
    compute_order(
      [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
      seed(),
      [alice, bob, carol],
    )
  a == b && a == [alice, bob, carol]
}

test c02_a_different_seed_draws_a_different_order() {
  // The seed is mixed into every key, so two natilleras with the same
  // commitments do not share a draw.
  order_key(c_alice, mock_output_reference(7), alice)
    != order_key(c_alice, seed(), alice)
}

// --- Happy paths -------------------------------------------------------------

test contribute_in_round_one_grows_the_pot_by_the_contribution_and_the_bond() {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000 + contribution + bond)],
      [alice],
    )
  lovelace_of(state_output_with(next, 5_000_000 + contribution + bond).value) == 20_000_000
    && run(current, Aportar { commitment: c_alice }, tx)
}

test contribute_in_round_two_grows_the_pot_by_the_contribution_only() {
  // A3: the bond is paid once, with the round-1 contribution.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
    }
  let next = Natillera { ..current, contributed: [carol, bob] }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000 + contribution)],
      [carol],
    )
  run(current, Aportar { commitment: #"" }, tx)
}

test c02_completing_round_one_writes_the_drawn_order() {
  let current =
    Natillera {
      ..base_datum(),
      contributed: [bob, alice],
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let drawn =
    compute_order(
      [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
      seed(),
      current.members,
    )
  let next =
    Natillera {
      ..current,
      order: drawn,
      contributed: [carol, bob, alice],
      commitments: [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000 + 2 * (contribution + bond))],
      [state_output_with(next, pot_after_round_one)],
      [carol],
    )
  drawn == [alice, bob, carol]
    && run(current, Aportar { commitment: c_carol }, tx)
}

test c02_completing_round_one_rejects_any_other_order_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      contributed: [bob, alice],
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let drawn =
    compute_order(
      [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
      seed(),
      current.members,
    )
  // The organizer's preferred order instead of the drawn one.
  let next =
    Natillera {
      ..current,
      order: rotated_one(drawn),
      contributed: [carol, bob, alice],
      commitments: [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000 + 2 * (contribution + bond))],
      [state_output_with(next, pot_after_round_one)],
      [carol],
    )
  run(current, Aportar { commitment: c_carol }, tx)
}

test c02_contribute_rejects_a_commitment_that_is_not_32_bytes_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 20_000_000)],
      [alice],
    )
  run(current, Aportar { commitment: #"aa" }, tx)
}

test c02_contribute_in_round_two_rejects_a_commitment_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
    }
  let next =
    Natillera {
      ..current,
      contributed: [carol, bob],
      commitments: [(carol, c_carol), (bob, c_bob), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 30_000_000)],
      [carol],
    )
  run(current, Aportar { commitment: c_carol }, tx)
}

test collect_pays_the_turn_and_advances_the_round() {
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 20_000_000)],
      [alice],
    )
  // The turn's member gets the whole round pot and the change stays locked.
  pays_exactly(tx.outputs, alice, 30_000_000)
    && lovelace_of(state_output_with(next, 20_000_000).value) == 20_000_000
    && run(current, Cobrar, tx)
}

// --- Settings (contracts-library) : a pause gates the payout only ------------

test settings_a_paused_protocol_cannot_collect_fail() fail {
  // The pot is not paid out while the Settings UTxO says pause_protocol = True.
  // The transaction below is otherwise an honest `Cobrar`.
  let current = round_one_complete()
  run(current, Cobrar, with_settings(cobrar_tx(current), True))
}

test settings_collect_without_a_settings_reference_fails_fail() fail {
  // Fail closed: no reference input at the Settings address means no evidence
  // that the protocol is live, so the pot does not move.
  let current = round_one_complete()
  let tx = Transaction { ..cobrar_tx(current), reference_inputs: [] }
  run(current, Cobrar, tx)
}

test settings_a_reference_input_that_is_not_the_settings_utxo_fails_fail() fail {
  // A reference input at some other address is not a Settings read: only a UTxO
  // holding the settings NFT under the parameterised policy counts.
  let current = round_one_complete()
  let decoy =
    Input {
      output_reference: mock_output_reference(8),
      output: state_output_with(current, 2_000_000),
    }
  run(current, Cobrar, Transaction { ..cobrar_tx(current), reference_inputs: [decoy] })
}

test settings_a_pause_does_not_block_a_contribution() {
  // A pause stops the payout, never the money coming in: a member that cannot
  // pay because of a pause would be the trap the pause exists to avoid.
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000 + contribution + bond)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, with_settings(tx, True))
}

test c01_collect_advances_the_deadline_by_one_round_duration_fail() fail {
  // C1: a collect that forgets to move the deadline would leave the next round
  // cancellable as soon as the previous one was due.
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 20_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

test i03_contributed_is_a_set_so_a_builder_may_append() {
  // The off-chain builder appends (`[...state.contributed, signer]`) while
  // Aiken's `list.push` prepends. v1 accepted both because it compared
  // `contributed` as a set, and this is the exact next datum
  // `NatilleraContract.contribute` writes on preprod: appending here would
  // otherwise be rejected on chain while every unit test on both sides passes.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let next = Natillera { ..current, contributed: [bob, carol] }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000 + contribution)],
      [carol],
    )
  run(current, Aportar { commitment: #"" }, tx)
}

test i03_a_reordered_contributed_list_is_the_same_set() {
  // The same contribution, recorded in the other order: no rule depends on it.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob, carol],
      deadline: deadline_zero + round_duration,
    }
  let next = Natillera { ..current, contributed: [bob, carol, alice] }
  let next_reordered =
    Natillera { ..current, contributed: [alice, carol, bob] }
  let tx_with = fn(datum) {
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(datum, 20_000_000 + contribution)],
      [alice],
    )
  }
  run(current, Aportar { commitment: #"" }, tx_with(next))
    && run(current, Aportar { commitment: #"" }, tx_with(next_reordered))
}

test c02_commitments_are_a_set_in_round_one() {
  // Appending the commitments, as the off-chain builder does, is accepted; the
  // draw is computed from the set either way, which is why `compute_order` must
  // not depend on the list order (see c02_the_draw_does_not_depend_on_the_
  // commitment_order).
  let current =
    Natillera {
      ..base_datum(),
      contributed: [alice, bob],
      commitments: [(alice, c_alice), (bob, c_bob)],
    }
  let drawn =
    compute_order(
      [(alice, c_alice), (bob, c_bob), (carol, c_carol)],
      seed(),
      current.members,
    )
  let next =
    Natillera {
      ..current,
      order: drawn,
      contributed: [alice, bob, carol],
      commitments: [(alice, c_alice), (bob, c_bob), (carol, c_carol)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000 + 2 * (contribution + bond))],
      [state_output_with(next, pot_after_round_one)],
      [carol],
    )
  drawn == [alice, bob, carol]
    && run(current, Aportar { commitment: c_carol }, tx)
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
  // The live round-2 datum from preprod, one round later: one entry in
  // `collected`, a fully contributed round, the pot at `contribution * n + the
  // bonds + the rent buffer`, and a payout of `contribution * n`.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [carol, bob, alice],
      deadline: deadline_zero + round_duration,
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [bob, alice],
      contributed: [],
      deadline: deadline_zero + 2 * round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 20_000_000)],
      [bob],
    )
  // bob is the second turn, the payout is the whole round pot, and the bonds
  // plus the rent buffer are the only value left at the script.
  pays_exactly(tx.outputs, bob, 30_000_000)
    && lovelace_of(state_output_with(next, 20_000_000).value) == 20_000_000
    && run(current, Cobrar, tx)
}

test collect_round_three_keeps_collected_newest_first() {
  // After two collects the history is `[bob, alice]` (newest first); the third
  // round puts carol in front of it.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 3,
      collected: [bob, alice],
      contributed: [carol, bob, alice],
      deadline: deadline_zero + 2 * round_duration,
    }
  let next =
    Natillera {
      ..current,
      round: 4,
      collected: [carol, bob, alice],
      contributed: [],
      deadline: deadline_zero + 3 * round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(carol, 30_000_000), state_output_with(next, 20_000_000)],
      [carol],
    )
  run(current, Cobrar, tx)
}

test collect_requires_collected_newest_first_fail() fail {
  // The exact shape the off-chain builder emitted on preprod: round 2, paid
  // correctly, but `collected` appended chronologically (`[alice, bob]`). The
  // validator rejects it -- the builder, not the validator, has to change.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [carol, bob, alice],
      deadline: deadline_zero + round_duration,
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [alice, bob],
      contributed: [],
      deadline: deadline_zero + 2 * round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 20_000_000)],
      [bob],
    )
  run(current, Cobrar, tx)
}

// --- A1: reorder only before the first collect, every moved member signs ----

test a01_reorder_before_the_first_collect_accepts() {
  let current = round_one_complete()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000 + 3 * (contribution + bond))],
      [state_output_with(next, 5_000_000 + 3 * (contribution + bond))],
      // organizer plus 2 of 3 members = strict majority, and the two moved
      // members (alice and bob) both sign.
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test a01_reorder_without_the_moved_member_fails() fail {
  // organizer + carol + alice is a strict majority, but bob is moved from
  // position 2 to 1 without signing: exactly the audit's A1.
  let current = round_one_complete()
  let changed = [bob, alice, carol]
  let next = Natillera { ..current, order: changed }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      [organizer_key, alice, carol],
    )
  run(current, Reordenar { order: changed }, tx)
}

test a01_reorder_after_the_first_collect_fails() fail {
  // One round is paid, so the queue is closed for changes.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      deadline: deadline_zero + round_duration,
    }
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test a01_reorder_before_the_draw_fails() fail {
  // Round 1 is not complete, so there is no order to reorder yet.
  let current = base_datum()
  let next = Natillera { ..current, order: [alice, bob, carol] }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: [alice, bob, carol] }, tx)
}

// --- C1: cancel --------------------------------------------------------------

test c01_cancel_returns_the_open_round_to_each_contributor() {
  // Round 2, two of three members paid. The state holds the seed (5 ADA), three
  // bonds (15 ADA) and the two contributions (20 ADA): 40 ADA. The two payees
  // split it, so each gets its contribution and bond back plus half of the
  // absent member's bond.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob, alice],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 40_000_000)],
        [pubkey_output(alice, 20_000_000), pubkey_output(bob, 20_000_000)],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  let tx =
    tx_valid_from(
      tx,
      deadline_zero + round_duration,
    )
  pays_exactly(tx.outputs, alice, 20_000_000)
    && pays_exactly(tx.outputs, bob, 20_000_000)
    && run(current, Cancelar, tx)
}

test c01_cancel_before_the_deadline_fails() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 30_000_000)],
        [pubkey_output(bob, 30_000_000)],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  // One millisecond early: the deadline is inclusive, and the range must reach
  // it.
  run(
    current,
    Cancelar,
    tx_valid_from(tx, deadline_zero + round_duration - 1),
  )
}

test c01_cancel_after_the_deadline_is_accepted_even_when_late() {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 30_000_000)],
        [pubkey_output(bob, 30_000_000)],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  // Long after the deadline the same transaction still cancels: the deadline is
  // advisory, it never expires.
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + 100 * round_duration))
}

test c01_cancel_of_a_complete_round_fails() fail {
  // Every member paid: the round must be collected, not cancelled.
  let current = round_one_complete()
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, pot_after_round_one)],
        [
          pubkey_output(alice, 15_000_000),
          pubkey_output(bob, 15_000_000),
          pubkey_output(carol, 20_000_000),
        ],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + round_duration))
}

test c01_cancel_without_burning_the_state_token_fails() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, 30_000_000)],
      [pubkey_output(bob, 30_000_000)],
      [],
    )
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + round_duration))
}

test c01_cancel_cannot_leave_value_at_the_script_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 30_000_000)],
        [
          pubkey_output(bob, 20_000_000),
          Output {
            address: state_address(),
            value: from_lovelace(10_000_000),
            datum: NoDatum,
            reference_script: None,
          },
        ],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + round_duration))
}

test c01_cancel_cannot_pay_a_non_contributor_fail() fail {
  // carol did not pay the open round; bob's share is redirected to her.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [bob],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 30_000_000)],
        [pubkey_output(carol, 30_000_000)],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + round_duration))
}

test c01_cancel_splits_when_nobody_paid_the_open_round() {
  // Round 2 with no contributions at all: every member gets its bond back out
  // of the 15 ADA of bonds, and the 5 ADA seed is split too. 20 ADA / 3 =
  // 6_666_666 each, and the 2 lovelace remainder go to the first member.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        [
          pubkey_output(alice, 6_666_668),
          pubkey_output(bob, 6_666_666),
          pubkey_output(carol, 6_666_666),
        ],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cancelar, tx_valid_from(tx, deadline_zero + round_duration))
}

// --- A3: close returns the bonds --------------------------------------------

test a03_close_returns_the_bond_to_every_member() {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
      contributed: [],
    }
  // The pot left after every round is the seed plus the three bonds.
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        [
          pubkey_output(alice, bond),
          pubkey_output(bob, bond),
          pubkey_output(carol, bond),
          pubkey_output(organizer_key, 5_000_000),
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  pays_exactly(tx.outputs, alice, bond)
    && pays_exactly(tx.outputs, bob, bond)
    && pays_exactly(tx.outputs, carol, bond)
    && pays_exactly(tx.outputs, organizer_key, 5_000_000)
    && run(current, Cerrar, tx)
}

test a03_close_cannot_keep_a_member_s_bond_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
      contributed: [],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        [
          pubkey_output(alice, bond),
          pubkey_output(bob, bond),
          // carol's bond stays with the organizer.
          pubkey_output(organizer_key, 10_000_000),
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}

// --- I1: one state object ----------------------------------------------------

test i01_contribute_cannot_fork_the_state_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // Two live state UTxOs would let two different futures claim the pot.
      [state_output_with(next, 20_000_000), state_output_with(next, 1)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

test i01_state_token_cannot_leave_the_validator_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [
        Output {
          address: address.from_verification_key(alice),
          value: state_value(20_000_000),
          datum: InlineDatum(next),
          reference_script: None,
        },
      ],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

// --- I3: only members contribute, once per round -----------------------------

test i03_non_member_cannot_contribute_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [dave],
      commitments: [(dave, c_dave)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 20_000_000)],
      [dave],
    )
  run(current, Aportar { commitment: c_dave }, tx)
}

test i03_member_cannot_contribute_twice_in_the_same_round_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  // The datum cannot grow a second time for the same member.
  let next =
    Natillera {
      ..current,
      contributed: [alice, alice],
      commitments: [(alice, c_alice), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 35_000_000)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

test i03_two_member_signatures_are_ambiguous_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [bob, alice],
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 35_000_000)],
      [alice, bob],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

// --- I4: a contribution is exact ---------------------------------------------

test i04_contribution_cannot_be_larger_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // One lovelace extra: a member must not buy extra weight.
      [state_output_with(next, 20_000_001)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

test i04_contribution_cannot_be_smaller_fail() fail {
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      // One lovelace short: the round must not look complete on cheap payments.
      [state_output_with(next, 19_999_999)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

test i04_round_one_bond_cannot_be_skipped_fail() fail {
  // A3: without the bond the first member has nothing at stake.
  let current = base_datum()
  let next =
    Natillera {
      ..current,
      contributed: [alice],
      commitments: [(alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000)],
      [state_output_with(next, 5_000_000 + contribution)],
      [alice],
    )
  run(current, Aportar { commitment: c_alice }, tx)
}

// --- I5: a round is paid only when complete ---------------------------------

test i05_round_pays_only_when_complete_fail() fail {
  // Two of three members paid, but the transaction is otherwise the honest
  // collect transaction (full pot, exact payee, exact change).
  let current =
    Natillera {
      ..base_datum(),
      order: [alice, bob, carol],
      contributed: [bob, alice],
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 20_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I6: only the turn collects ---------------------------------------------

test i06_only_the_turn_collects_fail() fail {
  // Round 1 is alice's turn; bob is paid instead.
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [bob],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 20_000_000)],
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
      ..round_one_complete(),
      round: 2,
      contributed: [carol, bob, alice],
      collected: [bob],
      deadline: deadline_zero + round_duration,
    }
  let next =
    Natillera {
      ..current,
      round: 3,
      collected: [bob, bob],
      contributed: [],
      deadline: deadline_zero + 2 * round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(bob, 30_000_000), state_output_with(next, 20_000_000)],
      [bob],
    )
  run(current, Cobrar, tx)
}

// --- I7: everyone collects exactly once -------------------------------------

test i07_collected_grows_by_exactly_the_payee_fail() fail {
  // The payout is correct for alice, but the datum also marks bob as collected.
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice, bob],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [pubkey_output(alice, 30_000_000), state_output_with(next, 20_000_000)],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I8: the pot is conserved ------------------------------------------------

test i08_commission_is_exact_and_the_pot_is_conserved() {
  let current =
    Natillera { ..round_one_complete(), commission_bps: 1000 }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  // 10% of 30 ADA = 3 ADA. Pot 50 ADA = 27 payout + 3 commission + 20 change.
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(alice, 27_000_000),
        pubkey_output(organizer_key, 3_000_000),
        state_output_with(next, 20_000_000),
      ],
      [alice],
    )
  pays_exactly(tx.outputs, alice, 27_000_000)
    && pays_exactly(tx.outputs, organizer_key, 3_000_000)
    && lovelace_of(state_output_with(next, 20_000_000).value) == 20_000_000
    && run(current, Cobrar, tx)
}

test i08_wrong_commission_fails() fail {
  let current =
    Natillera { ..round_one_complete(), commission_bps: 1000 }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  // The totals still add up to 50 ADA, but the organizer takes 5 ADA against a
  // 3 ADA commission: the rule, not just the arithmetic, must reject it.
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(alice, 27_000_000),
        pubkey_output(organizer_key, 5_000_000),
        state_output_with(next, 18_000_000),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I9: the organizer cannot move the pot ----------------------------------

test i09_organizer_cannot_redirect_the_pot_fail() fail {
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  // The organizer pays itself the round and leaves the change: a valid-looking,
  // fully conserved transaction whose payee is wrong.
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(organizer_key, 30_000_000),
        state_output_with(next, 20_000_000),
      ],
      [organizer_key],
    )
  run(current, Cobrar, tx)
}

test i09_change_must_return_to_the_validator_fail() fail {
  let current = round_one_complete()
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  // The payee is paid correctly but the 20 ADA change is sent to the organizer
  // instead of staying locked: the pot is being skimmed.
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(alice, 30_000_000),
        pubkey_output(organizer_key, 20_000_000),
        state_output_with(next, 0),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- I10: majority reorder, never the past ----------------------------------

test i10_reorder_without_a_member_majority_fails() fail {
  let current = round_one_complete()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      // Organizer plus a single member: not a strict majority of 3.
      [organizer_key, alice],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_without_the_organizer_fails() fail {
  let current = round_one_complete()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      // A member majority cannot depose the organizer's queue on its own.
      [alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_cannot_rewrite_a_collected_turn_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 3,
      collected: [bob, alice],
      contributed: [],
      deadline: deadline_zero + 2 * round_duration,
    }
  // alice and bob already had their turns; swapping them rewrites the past.
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_must_stay_a_permutation_fail() fail {
  let current = round_one_complete()
  // dave is not a member and carol disappears: not a permutation.
  let new_order = [alice, bob, dave]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}

test i10_reorder_moves_no_money_fail() fail {
  let current = round_one_complete()
  let new_order = [bob, alice, carol]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(organizer_key, 1_000_000),
        state_output_with(next, pot_after_round_one - 1_000_000),
      ],
      [organizer_key, alice, bob],
    )
  run(current, Reordenar { order: new_order }, tx)
}

// --- Close -------------------------------------------------------------------

test close_requires_every_round_paid_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 3,
      collected: [bob, alice],
      deadline: deadline_zero + 2 * round_duration,
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        [
          pubkey_output(alice, bond),
          pubkey_output(bob, bond),
          pubkey_output(carol, bond),
          pubkey_output(organizer_key, 5_000_000),
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}

test close_requires_the_state_token_burn_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [
        pubkey_output(alice, bond),
        pubkey_output(bob, bond),
        pubkey_output(carol, bond),
        pubkey_output(organizer_key, 5_000_000),
      ],
      [organizer_key],
    )
  run(current, Cerrar, tx)
}

test close_cannot_leave_value_at_the_validator_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        // The whole pot reaches the members, but a lovelace-only output stays
        // behind at the script address: nothing may remain locked.
        [
          pubkey_output(alice, bond),
          pubkey_output(bob, bond),
          pubkey_output(carol, bond),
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

test close_must_pay_every_lovelace_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
    }
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        // 1 ADA is kept aside for a member: the remainder is not exact.
        [
          pubkey_output(alice, bond),
          pubkey_output(bob, bond),
          pubkey_output(carol, bond),
          pubkey_output(organizer_key, 4_000_000),
        ],
        [organizer_key],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  run(current, Cerrar, tx)
}

// --- I11: every spend revalidates the datum's shape -------------------------
// The witnesses below were all live under the v1 validator: the mint policy
// checked the datum once, at birth, but the spend side only enforced
// continuity, so a crafted datum handed to this address could drain the pot.
// The shape check runs before any redeemer logic, so each test fails for that
// reason and not because a payout or a signature was forgotten.

/// An otherwise-honest `Aportar` for `current`: alice pays one contribution.
fn aportar_tx(current: Natillera) -> Transaction {
  let next =
    Natillera {
      ..current,
      contributed: list.push(current.contributed, alice),
      commitments: list.push(current.commitments, (alice, c_alice)),
    }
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
  let raw_change = pot_after_round_one - payout - fee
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
      deadline: current.deadline + current.round_duration,
    }
  mock_tx(
    [state_input_with(current, pot_after_round_one)],
    [pubkey_output(payee, payout), state_output_with(next, change)],
    [payee],
  )
}

/// An otherwise-honest `Reordenar` that keeps the current order and moves no
/// money, signed by the organizer plus every member.
fn reordenar_tx(current: Natillera) -> Transaction {
  mock_tx(
    [state_input_with(current, 20_000_000)],
    [state_output_with(current, 20_000_000)],
    [organizer_key, alice, bob, carol],
  )
}

/// An otherwise-honest `Cerrar`: burns the token, returns the bonds and gives
/// the remainder to the organizer.
fn cerrar_tx(current: Natillera) -> Transaction {
  Transaction {
    ..mock_tx(
      [state_input_with(current, 20_000_000)],
      [
        pubkey_output(alice, bond),
        pubkey_output(bob, bond),
        pubkey_output(carol, bond),
        pubkey_output(organizer_key, 5_000_000),
      ],
      [organizer_key],
    ),
    mint: from_asset(state_policy, state_token_name, -1),
  }
}

/// An otherwise-honest `Cancelar`, valid after the deadline.
fn cancelar_tx(current: Natillera) -> Transaction {
  let tx =
    Transaction {
      ..mock_tx(
        [state_input_with(current, 20_000_000)],
        [pubkey_output(alice, 20_000_000)],
        [],
      ),
      mint: from_asset(state_policy, state_token_name, -1),
    }
  tx_valid_from(tx, current.deadline)
}

fn datum_with_duplicate_member() -> Natillera {
  Natillera {
    ..round_one_complete(),
    members: [alice, bob, alice],
    order: [alice, bob, alice],
  }
}

fn datum_with_order_not_a_permutation() -> Natillera {
  Natillera { ..round_one_complete(), order: [alice, bob, bob] }
}

fn datum_with_zero_contribution() -> Natillera {
  Natillera { ..round_one_complete(), contribution: 0 }
}

// --- The drain: `round` must equal length(collected) + 1 ---------------------

test i11_forged_round_cannot_contribute_fail() fail {
  // Live state claiming round 3 with an empty `collected`. Every other field is
  // coherent, so under the v1 validator this `Aportar` was accepted.
  let current = Natillera { ..base_datum(), round: 3, collected: [] }
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
}

test i11_forged_round_cannot_drain_the_pot_fail() fail {
  // The full witness: round 3 with `collected: []` on a fully paid pot.
  // `Cobrar` pays carol (order[2]), alice and bob are never repaid, and
  // `Cerrar` then returns the residue to the organizer.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 3,
      collected: [],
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
      ..round_one_complete(),
      round: 3,
      collected: [alice],
    }
  run(current, Cobrar, cobrar_tx(current))
}

test i11_round_too_low_for_collected_fails() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [],
    }
  run(current, Cobrar, cobrar_tx(current))
}

// --- The commission cap holds on the spend side too --------------------------

test i11_commission_above_the_cap_cannot_be_collected_fail() fail {
  // The transaction is otherwise the honest collect at 9000 bps: alice gets her
  // 3 ADA payout, the organizer gets 27 ADA, and the 20 ADA change stays
  // locked. Under the v1 validator it was accepted, because only creation
  // checked the 10% cap.
  let current =
    Natillera { ..round_one_complete(), commission_bps: 9000 }
  let next =
    Natillera {
      ..current,
      round: 2,
      collected: [alice],
      contributed: [],
      deadline: deadline_zero + round_duration,
    }
  let tx =
    mock_tx(
      [state_input_with(current, pot_after_round_one)],
      [
        pubkey_output(alice, 3_000_000),
        pubkey_output(organizer_key, 27_000_000),
        state_output_with(next, 20_000_000),
      ],
      [alice],
    )
  run(current, Cobrar, tx)
}

// --- C1/C2/A3: new fields are validated on every redeemer path --------------

test i11_zero_deadline_cannot_contribute_fail() fail {
  let current = Natillera { ..base_datum(), deadline: 0 }
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
}

test i11_zero_round_duration_cannot_collect_fail() fail {
  let current = Natillera { ..round_one_complete(), round_duration: 0 }
  run(current, Cobrar, cobrar_tx(current))
}

test i11_negative_bond_cannot_close_fail() fail {
  let current =
    Natillera {
      ..round_one_complete(),
      round: 4,
      collected: [carol, bob, alice],
      bond: -1,
    }
  run(current, Cerrar, cerrar_tx(current))
}

test i11_short_commitment_cannot_contribute_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      contributed: [alice],
      commitments: [(alice, #"aa")],
    }
  run(current, Aportar { commitment: c_bob }, aportar_tx(current))
}

test i11_commitment_from_a_non_member_cannot_contribute_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      contributed: [alice],
      commitments: [(dave, c_dave)],
    }
  run(current, Aportar { commitment: c_bob }, aportar_tx(current))
}

test i11_commitment_count_must_match_the_round_one_contributions_fail() fail {
  // A contribution without its commitment would let a member skip the draw.
  let current =
    Natillera {
      ..base_datum(),
      contributed: [bob, alice],
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let next =
    Natillera {
      ..current,
      order: [alice, bob, carol],
      contributed: [carol, bob, alice],
      // carol's contribution is recorded, her commitment is missing.
      commitments: [(bob, c_bob), (alice, c_alice)],
    }
  let tx =
    mock_tx(
      [state_input_with(current, 5_000_000 + 2 * (contribution + bond))],
      [state_output_with(next, pot_after_round_one)],
      [carol],
    )
  run(current, Aportar { commitment: c_carol }, tx)
}

test i11_order_cannot_appear_before_round_one_completes_fail() fail {
  let current =
    Natillera {
      ..base_datum(),
      order: [alice, bob, carol],
    }
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
}

test i11_missing_commitments_after_round_one_cannot_collect_fail() fail {
  // After round 1 every member must have committed; a datum that lost them
  // cannot be collected on.
  let current =
    Natillera {
      ..round_one_complete(),
      round: 2,
      collected: [alice],
      commitments: [(alice, c_alice)],
    }
  run(current, Cobrar, cobrar_tx(current))
}

// --- A malformed datum is rejected on every redeemer path -------------------

test i11_duplicate_member_cannot_contribute_fail() fail {
  let current = datum_with_duplicate_member()
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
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

test i11_duplicate_member_cannot_cancel_fail() fail {
  let current = datum_with_duplicate_member()
  run(current, Cancelar, cancelar_tx(current))
}

test i11_order_not_a_permutation_cannot_contribute_fail() fail {
  let current = datum_with_order_not_a_permutation()
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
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
  run(current, Aportar { commitment: c_alice }, aportar_tx(current))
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
    ..round_one_complete(),
    members: [alice, bob, carol, dave],
    order: [alice, bob, carol, dave],
    contributed: [dave, carol, bob, alice],
    commitments: [
      (dave, c_dave),
      (carol, c_carol),
      (bob, c_bob),
      (alice, c_alice),
    ],
  }
}

fn datum_with_five_members() -> Natillera {
  Natillera {
    ..datum_with_four_members(),
    members: [alice, bob, carol, dave, eve],
    order: [alice, bob, carol, dave, eve],
    contributed: [eve, dave, carol, bob, alice],
    commitments: [
      (eve, c_eve),
      (dave, c_dave),
      (carol, c_carol),
      (bob, c_bob),
      (alice, c_alice),
    ],
  }
}

test i10_two_of_four_members_is_not_a_majority_fail() fail {
  // 2 * 2 = 4 is not > 4: exactly half is not a majority.
  let current = datum_with_four_members()
  let new_order = [bob, alice, carol, dave]
  let next = Natillera { ..current, order: new_order }
  let tx =
    mock_tx(
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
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
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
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
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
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
      [state_input_with(current, 20_000_000)],
      [state_output_with(next, 20_000_000)],
      [organizer_key, alice, bob, carol],
    )
  run(current, Reordenar { order: new_order }, tx)
}
