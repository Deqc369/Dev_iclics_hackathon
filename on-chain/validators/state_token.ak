use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address
use cardano/address.{Credential}
use cardano/assets.{
  Assets, PolicyId, add, from_asset, from_lovelace, lovelace_of,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use helpers.{mock_input, mock_output_reference}
use natillera.{Natillera, creation_is_valid}
use natillera_helpers.{
  carries_state_token, state_outputs, state_token_delta_is, state_token_name,
}

// The one-shot minting policy of the natillera state token. The parameter is
// the UTxO that seeds the natillera: spending it is a one-time event, so the
// token -- and therefore the natillera -- can exist only once per policy id.
// This is also where the Create rules live: minting the token is the only
// moment a natillera is born.

/// What the state token is being used for.
pub type Action {
  Mint
  Burn
}

validator state_token(seed: OutputReference) {
  mint(redeemer: Action, policy_id: PolicyId, tx: Transaction) {
    when redeemer is {
      Mint -> {
        // I2: the seed must be consumed. A UTxO can be spent only once, which
        // is what makes a second mint impossible rather than merely rejected.
        expect True =
          list.any(tx.inputs, fn(input) {
            input.output_reference == seed
          })
        // I2: exactly one state token, under this policy.
        expect True = state_token_delta_is(tx.mint, policy_id, 1)
        // I1: the token lands in exactly one output, which becomes the single
        // live state UTxO.
        let carrying = state_outputs(tx.outputs, policy_id)
        expect [state_output] = carrying
        // The pot must be lovelace only (MVP), otherwise value would be stuck.
        expect True = carries_state_token(state_output.value, policy_id)
        // Defence in depth: the state UTxO must be born at a script address. A
        // key address can later hand the token to the natillera validator with
        // any datum it likes, and no validator sees that transfer -- so the
        // mint refuses to let a key address hold the state token at birth. This
        // is a second lock, not the guarantee: the spend side revalidates the
        // datum's whole shape (I11), which is what actually protects the pot.
        expect Credential.Script(_) = state_output.address.payment_credential
        expect InlineDatum(raw_datum) = state_output.datum
        expect datum: Natillera = raw_datum
        // The Create rules from `spec/natillera.md`.
        creation_is_valid(datum)
      }
      // I1/I8: the token leaves circulation only one at a time, so `Cerrar`
      // cannot burn a phantom supply.
      Burn -> state_token_delta_is(tx.mint, policy_id, -1)
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS -------------------------------------
// ------------------------------------------------------------------------------

const organizer_key: VerificationKeyHash =
  #"01010101010101010101010101010101010101010101010101010101"

const alice: VerificationKeyHash =
  #"02020202020202020202020202020202020202020202020202020202"

const bob: VerificationKeyHash =
  #"03030303030303030303030303030303030303030303030303030303"

const carol: VerificationKeyHash =
  #"04040404040404040404040404040404040404040404040404040404"

const state_policy: PolicyId =
  #"ffffffffffffffffffffffffffffffffffffffffffffffffffffffff"

fn seed() -> OutputReference {
  mock_output_reference(0)
}

/// 30 days, in milliseconds: the v2 round cadence of these fixtures.
const round_duration = 2_592_000_000

fn base_datum() -> Natillera {
  Natillera {
    organizer: organizer_key,
    members: [alice, bob, carol],
    // C2: the turn order is drawn from the members' commitments, so a fresh
    // natillera has none yet.
    order: [],
    contribution: 10_000_000,
    commission_bps: 0,
    round: 1,
    collected: [],
    contributed: [],
    deadline: 1_700_000_000_000 + round_duration,
    round_duration,
    commitments: [],
    bond: 5_000_000,
  }
}

fn state_value(lovelace: Int) -> Assets {
  from_lovelace(lovelace) |> add(state_policy, state_token_name, 1)
}

fn state_output_with(datum: Natillera, lovelace: Int) -> Output {
  Output {
    address: address.from_script(state_policy),
    value: state_value(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn create_tx(
  inputs: List<Input>,
  outputs: List<Output>,
  mint_amount: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs,
    outputs,
    mint: from_asset(state_policy, state_token_name, mint_amount),
  }
}

fn run_mint(redeemer: Action, tx: Transaction) -> Bool {
  state_token.mint(seed(), redeemer, state_policy, tx)
}

// --- Happy paths -------------------------------------------------------------

test create_accepts_a_valid_initial_datum() {
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(base_datum(), 5_000_000)],
      1,
    )
  // The transaction really produces one state UTxO: a script address holding
  // exactly one state token and the 5 ADA seed.
  let state_utxos = state_outputs(tx.outputs, state_policy)
  list.length(state_utxos) == 1
    && list.all(state_utxos, fn(output) {
      carries_state_token(output.value, state_policy)
        && lovelace_of(output.value) == 5_000_000
        && output.address.payment_credential == Credential.Script(state_policy)
    })
    && run_mint(Mint, tx)
}

test i11_mint_cannot_leave_the_state_token_at_a_key_address_fail() fail {
  // A key address can later hand the token to the natillera validator with any
  // datum it chooses, and no validator sees that transfer: the token must be
  // born at a script address.
  let tx =
    create_tx(
      [mock_input(seed())],
      [
        Output {
          address: address.from_verification_key(organizer_key),
          value: state_value(5_000_000),
          datum: InlineDatum(base_datum()),
          reference_script: None,
        },
      ],
      1,
    )
  run_mint(Mint, tx)
}

test i02_burn_of_exactly_one_token_accepts() {
  let tx = create_tx([], [], -1)
  run_mint(Burn, tx)
}

// --- I2: the token is one-shot ----------------------------------------------

test i02_second_mint_is_impossible_without_the_seed_fail() fail {
  // A second natillera cannot exist: minting requires spending the one seed.
  let tx =
    create_tx(
      [mock_input(mock_output_reference(1))],
      [state_output_with(base_datum(), 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test i02_minting_more_than_one_token_fails() fail {
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(base_datum(), 5_000_000)],
      2,
    )
  run_mint(Mint, tx)
}

test i02_mint_must_produce_exactly_one_state_utxo_fail() fail {
  let tx =
    create_tx(
      [mock_input(seed())],
      // Two copies would be two live natilleras.
      [
        state_output_with(base_datum(), 5_000_000),
        state_output_with(base_datum(), 1_000_000),
      ],
      1,
    )
  run_mint(Mint, tx)
}

test i02_burn_of_more_than_one_token_fails() fail {
  let tx = create_tx([], [], -2)
  run_mint(Burn, tx)
}

test i02_burn_cannot_mint_fail() fail {
  let tx = create_tx([], [], 1)
  run_mint(Burn, tx)
}

test i02_burn_of_the_wrong_asset_name_fails() fail {
  let tx =
    Transaction {
      ..placeholder,
      mint: from_asset(state_policy, "not-the-state-token", -1),
    }
  run_mint(Burn, tx)
}

// --- Create rules ------------------------------------------------------------

test create_rejects_a_roster_of_two_fail() fail {
  let datum = Natillera { ..base_datum(), members: [alice, bob] }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_duplicated_roster_fail() fail {
  let datum = Natillera { ..base_datum(), members: [alice, bob, alice] }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_zero_contribution_fail() fail {
  let datum = Natillera { ..base_datum(), contribution: 0 }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_commission_above_the_cap_fail() fail {
  let datum = Natillera { ..base_datum(), commission_bps: 1001 }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_negative_commission_fail() fail {
  let datum = Natillera { ..base_datum(), commission_bps: -1 }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_prefilled_order_fail() fail {
  // C2: the order is drawn from the commitments when round 1 completes, so a
  // creation that already names one is not a valid birth datum.
  let datum = Natillera { ..base_datum(), order: [alice, bob, carol] }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_round_other_than_one_fail() fail {
  let datum = Natillera { ..base_datum(), round: 2 }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_prefilled_history_fail() fail {
  let datum = Natillera { ..base_datum(), contributed: [alice] }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}
