use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address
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

fn base_datum() -> Natillera {
  Natillera {
    organizer: organizer_key,
    members: [alice, bob, carol],
    order: [alice, bob, carol],
    contribution: 10_000_000,
    commission_bps: 0,
    round: 1,
    collected: [],
    contributed: [],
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
  // The state UTxO exists exactly once and carries one state token.
  lovelace_of(state_output_with(base_datum(), 5_000_000).value)
    == 5_000_000
    && run_mint(Mint, tx)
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
  let datum = Natillera { ..base_datum(), members: [alice, bob], order: [alice, bob] }
  let tx =
    create_tx(
      [mock_input(seed())],
      [state_output_with(datum, 5_000_000)],
      1,
    )
  run_mint(Mint, tx)
}

test create_rejects_a_duplicated_roster_fail() fail {
  let datum =
    Natillera {
      ..base_datum(),
      members: [alice, bob, alice],
      order: [alice, bob, alice],
    }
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

test create_rejects_an_order_that_is_not_a_permutation_fail() fail {
  let datum = Natillera { ..base_datum(), order: [alice, bob, bob] }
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
