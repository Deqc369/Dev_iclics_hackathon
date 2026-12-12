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
- `Burn` is valid only when exactly one token under this policy is burned.

### `natillera` (spend)

| | |
|---|---|
| Parameters | `state_token: PolicyId` |
| Datum | `Natillera` (see below) |
| Redeemer | `Aportar` \| `Cobrar` \| `Reordenar { order: List<VerificationKeyHash> }` \| `Cerrar` |

```text
Natillera {
  organizer:    VerificationKeyHash,
  members:      List<VerificationKeyHash>,   -- the roster, fixed at creation
  order:        List<VerificationKeyHash>,   -- the turn order, a permutation of members
  contribution: Int,                         -- lovelace per member per round
  commission_bps: Int,                       -- 0..1000 (0% by default)
  round:        Int,                         -- 1..length(members)
  collected:    List<VerificationKeyHash>,   -- who already took the pot
  contributed:  List<VerificationKeyHash>,   -- who paid in the current round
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
`collected` and `contributed` are empty.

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

These are the properties the protocol must never break. Each one is a test in
`on-chain/validators/natillera_test.ak`.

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
  per round, so after `n` rounds it equals `members`.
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
