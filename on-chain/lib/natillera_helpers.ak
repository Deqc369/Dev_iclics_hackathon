use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{VerificationKeyHash}
use cardano/address.{VerificationKey}
use cardano/assets.{
  AssetName, Assets, PolicyId, lovelace_of, policies, quantity_of, tokens,
  without_lovelace,
}
use cardano/transaction.{Output}

// Shared vocabulary of the natillera protocol. Both validators read the state
// token and the commission through these helpers, so the two sides cannot
// drift apart on the token name or on the basis-point arithmetic.

/// Name of the single token minted by the `state_token` policy. It is fixed
/// here so the minting policy (parameterised only by the seed) and the spend
/// validator (parameterised only by the policy id) agree without a third
/// parameter. Also see `spec/natillera.md`, "Assets".
pub const state_token_name: AssetName = "natillera3"

/// Commission is expressed in basis points of the round pot (100% = 10000).
pub const basis_points: Int = 10000

/// I8: the commission can never exceed 10% of the pot.
pub const max_commission_bps: Int = 1000

/// I8: commission = contribution * members * commission_bps / 10000.
pub fn commission(
  contribution: Int,
  member_count: Int,
  commission_bps: Int,
) -> Int {
  contribution * member_count * commission_bps / basis_points
}

/// I10 / Create: `candidates` holds the same elements as `members`, in any
/// order. Equal length plus every member present is a permutation by
/// pigeonhole, provided `members` itself has no duplicates (checked at
/// creation).
pub fn is_permutation(
  candidates: List<VerificationKeyHash>,
  members: List<VerificationKeyHash>,
) -> Bool {
  list.length(candidates) == list.length(members)
    && list.all(members, fn(member) { list.has(candidates, member) })
}

/// A value holding lovelace only, no native tokens.
pub fn is_lovelace_only(value: Assets) -> Bool {
  policies(without_lovelace(value)) == []
}

/// Outputs whose *payment* credential is exactly `who`. A member may use any
/// stake credential (or none), so only the payment part is constrained.
pub fn outputs_to(
  outputs: List<Output>,
  who: VerificationKeyHash,
) -> List<Output> {
  list.filter(outputs, fn(output) {
    output.address.payment_credential == VerificationKey(who)
  })
}

/// There is a lovelace-only output paying `who` exactly `amount` lovelace.
/// I6/I8/I9: used as "this exact amount reaches this exact key".
pub fn pays_exactly(
  outputs: List<Output>,
  who: VerificationKeyHash,
  amount: Int,
) -> Bool {
  list.any(outputs_to(outputs, who), fn(output) {
    is_lovelace_only(output.value) && lovelace_of(output.value) == amount
  })
}

/// I1: a live state UTxO holds lovelace plus exactly one state token and
/// nothing else. Other tokens would have no way out of the pot, so the MVP
/// rejects them instead of letting them be stranded.
pub fn carries_state_token(value: Assets, state_token: PolicyId) -> Bool {
  let policy_tokens = tokens(value, state_token)
  dict.size(policy_tokens) == 1
    && dict.get(policy_tokens, state_token_name) == Some(1)
    && policies(without_lovelace(value)) == [state_token]
}

/// Outputs that keep the natillera alive: the ones carrying the state token.
pub fn state_outputs(
  outputs: List<Output>,
  state_token: PolicyId,
) -> List<Output> {
  list.filter(outputs, fn(output) {
    quantity_of(output.value, state_token, state_token_name) > 0
  })
}

/// The part of `mint` that concerns this policy moves exactly one asset name
/// by `expected`. Other policies in the same transaction are ignored: this
/// policy only speaks for itself.
pub fn state_token_delta_is(
  mint: Assets,
  state_token: PolicyId,
  expected: Int,
) -> Bool {
  let policy_tokens = tokens(mint, state_token)
  dict.size(policy_tokens) == 1
    && dict.get(policy_tokens, state_token_name) == Some(expected)
}
