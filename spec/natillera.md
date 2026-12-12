# Natillera protocol

A **natillera** is a rotating savings club: a fixed group contributes a fixed
amount every round, and each round one member takes the whole pot. It runs today
on paper and on trust — a notebook and someone's word. This protocol keeps the
same social model and removes the two things trust was paying for: nobody can
walk away with the pot, and the record of who paid is public.

The keeper of the notebook — the **organizer** — keeps its role: it decides the
order of turns, and it may change that order with the members' approval. It never
holds the money.

## Actors

| Actor       | Role                                                                                   |
|-------------|----------------------------------------------------------------------------------------|
| Organizer   | Creates the natillera, names the members, sets the contribution and the commission, and may reorder future turns with a strict majority of member signatures. |
| Member      | Contributes once per round and receives the pot exactly once, on its turn.              |
| Observer    | Anyone. All state is public; an observer can audit who paid and who collected.           |

## Assets

- **State token**: a single native token under the `state_token` minting policy.
  It is minted once, when the natillera is created, and every later transaction
  that touches the state carries exactly that one token. It is the handle that
  makes "the natillera" a single object on chain.
- **Pot**: native assets locked at the validator address. The MVP is lovelace
  only; nothing in the design depends on that.

## Validators

### `state_token` (mint)

| | |
|---|---|
| Parameters | `seed: OutputReference` — the UTxO consumed when the natillera is created |
| Redeemer | `Mint` \| `Burn` |

- `Mint` is valid only in a transaction that consumes `seed`, and mints exactly
  one token under this policy. The seed being consumed is what makes the policy
  one-shot: no second natillera can share this policy id.
- `Mint` also requires the output that receives the token to sit at a **script
  address**. A key address could later hand the token to the natillera validator
  together with any datum it liked, and no validator would see that transfer.
  Refusing a key address at birth removes the easiest way to do that.
- This address binding is defence in depth, not the guarantee. The mint policy is
  parameterised by `seed` only; it cannot also require "this script's address",
  because the natillera validator is parameterised by the policy id. Naming the
  script hash inside the policy would be a fixed-point equation. The guarantee
  against a forged datum is therefore on the spend side: see I11.
- `Burn` is valid only when exactly one token under this policy is burned.

### `natillera` (spend)

| | |
|---|---|
| Parameters | `state_token: PolicyId` |
| Datum | `Natillera` (see below) |
| Redeemer | `Aportar` \| `Cobrar` \| `Reordenar { order: List<VerificationKeyHash> }` \| `Cerrar` |

Before any redeemer logic runs — for **every** redeemer, `Cerrar` included — the
validator revalidates the whole shape of the datum it is spending: at least three
members with no duplicates, `order` a permutation of `members`,
`contribution > 0`, `0 <= commission_bps <= 1000`, `round` equal to
`length(collected) + 1` and within `1..length(members) + 1`, and `collected` and
`contributed` duplicate-free subsets of `members`. While the natillera is live,
`length(collected) < length(members)`. This fails closed: a datum that does not
describe a natillera cannot move a lovelace.

The mint policy checks the same rules at birth, but a token minted elsewhere can
be handed to this address by an ordinary key spend that no validator inspects.
Revalidating here is what makes that path harmless (I11); it is deliberately not
only a creation check.

```text
Natillera {
  organizer:    VerificationKeyHash,
  members:      List<VerificationKeyHash>,   -- the roster, fixed at creation
  order:        List<VerificationKeyHash>,   -- the turn order, a permutation of members
  contribution: Int,                         -- lovelace per member per round
  commission_bps: Int,                       -- 0..1000 (0% by default)
  round:        Int,                         -- 1..length(members)+1, and always length(collected) + 1
  collected:    List<VerificationKeyHash>,   -- who already took the pot, newest first (part of the ABI)
  contributed:  List<VerificationKeyHash>,   -- who paid in the current round (cleared each round)
}
```

## Transactions

### Create

| | |
|---|---|
| Inputs | the organizer's `seed` UTxO |
| Outputs | one UTxO at the validator with the initial datum and the pot (empty, or seeded) |
| Mint | `+1` state token |

Valid when: `length(members) >= 3`, `contribution > 0`,
`0 <= commission_bps <= 1000`, `order` is a permutation of `members`, `round = 1`,
`collected` and `contributed` are empty, and the output holding the state token is
at a script address.

### Contribute (`Aportar`)

| | |
|---|---|
| Inputs | the state UTxO, a UTxO of the contributing member |
| Outputs | the state UTxO with the contribution added, exactly one carrying the state token |

Valid when: the transaction is signed by a member of `members`; that member is not
already in `contributed`; the value that reaches the validator grows by exactly
`contribution`; the datum changes only `contributed` (a singleton addition) and
is otherwise identical.

### Collect (`Cobrar`)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | the pot to the current turn, the commission to the organizer (only when non-zero), a change output back to the validator |
| Reference inputs | the Settings UTxO (phase 2, see below) |

Valid when: every member has contributed this round; the payee address is the
public key of `order[round - 1]`; that member is not in `collected`; the payee
receives exactly `contribution * length(members) - commission`; the commission
is exactly `contribution * length(members) * commission_bps / 10000` and is paid
only to the organizer; the new datum has `round = round + 1`, an empty
`contributed`, and `collected` grown by exactly the payee.

**`collected` is ordered newest first**, and that order is part of the contract,
not an implementation detail. `collect` compares the whole next datum against the
one it derives with Aiken's `list.push`, and `list.push` *prepends*
(`[elem, ..self]`). A prepend and an append agree only while the list is empty,
so a builder that appends chronologically is accepted in round 1 and rejected in
round 2 — the preprod `Cobrar` failure, fixed in the off-chain builder. The order
cannot be changed on the validator side for a running natillera: the compiled
script is the payment credential of the state address, so a different datum rule
means a different script hash, a different state address, and an unreachable
state UTxO.

### Reorder (`Reordenar`)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | the state UTxO with a new `order` |

Valid when: the organizer signs; a strict majority of `members` also sign; the new
`order` is a permutation of `members`; turns already taken keep their positions;
nothing else in the datum changes.

### Close (`Cerrar`)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | the remaining value to the organizer |
| Mint | `-1` state token |

Valid when: `round > length(members)`; `contributed` is empty; the state token is
burned; no value remains at the validator.

## Invariants

These are the properties the protocol must never break. Each one has tests
inline in its validator's file (`on-chain/validators/natillera.ak`,
`on-chain/validators/state_token.ak`), the same way the gift card keeps its tests
beside the validator in `giftcard.ak`; there is no separate test module.

- **I1 — One state object.** Every transaction that spends the state UTxO either
  recreates exactly one output carrying the state token, or burns it in `Cerrar`.
  There is never a second live state UTxO and never a second natillera per policy.
- **I2 — The token is one-shot.** `state_token` mints only by consuming `seed`,
  and only one token. A second mint is impossible, not merely rejected.
- **I3 — Only members contribute, once per round.** The signer of `Aportar` is in
  `members` and not in `contributed`.
- **I4 — A contribution is exact.** `Aportar` raises the locked value by exactly
  `contribution`. No more (a member cannot buy extra weight) and no less.
- **I5 — A round is paid only when it is complete.** `Cobrar` requires
  `length(contributed) = length(members)`.
- **I6 — Only the turn collects.** The pot goes to `order[round - 1]`, and that
  member is not in `collected`. Nobody else can receive it, including the
  organizer.
- **I7 — Everyone collects exactly once.** `collected` grows by exactly the payee
  per round, so after `n` rounds it holds `members` (newest first), and the
  datum's own arithmetic
  must agree: `round = length(collected) + 1` on every spend, so `round` and
  `collected` can never tell different stories about who was already paid.
- **I8 — The pot is conserved.** Value in equals value out: every lovelace that
  enters is either paid in an eventual round or returned once at `Cerrar`. The
  commission is the only deduction, it is computed from `commission_bps`, and it
  is bounded by `commission_bps <= 1000` (10%).
- **I9 — The organizer cannot move the pot.** No redeemer lets the organizer spend
  the pot to itself. `Reordenar` and `Cerrar` preserve or return value; they never
  redirect another member's round.
- **I10 — Reordering is majority-approved and never rewrites the past.** A new
  `order` needs the organizer plus a strict majority of member signatures, must be
  a permutation of `members`, and cannot move a member who already collected.
- **I11 — Every spend revalidates the state.** Before any redeemer logic, the
  spend validator re-checks the whole datum shape described above. The pot is
  guarded where the money is, not only where the token is minted: a state token
  handed to the validator with an arbitrary datum (for instance `round: 3` with
  an empty `collected`, which would pay a third turn and forget the first two)
  is rejected by the same rules that create it. This is why the mint policy does
  not have to name the script hash — which it could not do anyway, since the
  validator is parameterised by the policy id.

## Phase 2 (not in the MVP)

- **Emergency pause through contracts-library `Settings`.** `Cobrar` reads
  `pause_protocol` from a reference input; while it is `True`, no pot is paid out
  (contributions continue). This reuses the instance the generated project already
  ships instead of inventing a second admin mechanism.
- **Late payments and expulsion.** A miss that blocks the round, a late fee, and
  a member vote to replace the defaulter.
- **Non-ADA contributions** and per-round amounts.

## Why this is safe to run with family

The money never sits with a person. Each member's only exposure is the rounds
before their turn: exactly the exposure a paper natillera already has, minus the
possibility that the collector disappears. The organizer's power is bounded to
the order of the queue and a commission it can never take on its own.
