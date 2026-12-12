# Natillera protocol — version 3

A **natillera** is a rotating savings club: a fixed group contributes a fixed
amount every round, and each round one member takes the whole pot. It runs today
on paper and on trust — a notebook and someone's word. This protocol keeps the
same social model and removes the things trust was paying for: nobody can walk
away with the pot, the record of who paid is public, and — since version 2 —
**the turn order is drawn by the contract and a member who stops paying no longer
freezes everyone else's money.** Since version 3 the payout can also be
**stopped by the [contracts-library](https://github.com/input-output-hk/contracts-library)
`Settings` protocol's pause flag** while something is investigated.

The keeper of the notebook — the **organizer** — keeps its role: it proposes the
order of turns (it may only change it before the first collect and only with the
consent of everyone it moves). It never holds the money.

## Actors

| Actor       | Role                                                                                   |
|-------------|----------------------------------------------------------------------------------------|
| Organizer   | Creates the natillera, names the members, sets the contribution, the commission, the round duration and the bond. Before the first collect it may change the turn order with a strict majority of member signatures **and the signature of every member whose turn moves**. |
| Member      | Contributes once per round, sends a commitment with its first contribution, and receives the pot exactly once, on the turn the contract drew for it. |
| Observer    | Anyone. All state is public; an observer can recompute the draw, audit who paid, who collected, and cancel a deadlocked round after its deadline. |

## Assets

- **State token**: a single native token under the `state_token` minting policy.
  It is minted once, when the natillera is created, and every later transaction
  that touches the state carries exactly that one token. It is the handle that
  makes "the natillera" a single object on chain.
  Its asset name is **`natillera3`** — the version suffix is what keeps a v3
  natillera from ever being confused with a v2 or v1 one (see *Versions and
  migration*).
- **Pot**: lovelace locked at the validator address. The protocol is lovelace
  only; nothing in the design depends on that.
- **Bond**: a per-member lovelace deposit, paid with the round-1 contribution,
  held in the same state UTxO as the pot. It is not a separate asset: it is
  simply part of the pot until `Cerrar` returns it.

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
| Parameters | `state_token: PolicyId`, `seed: OutputReference`, `settings_policy: PolicyId`, `settings_token_name: AssetName` |
| Datum | `Natillera` (see below) |
| Redeemer | `Aportar { commitment }` (0) \| `Cobrar` (1) \| `Reordenar { order }` (2) \| `Cerrar` (3) \| `Cancelar` (4) |

The redeemer constructor indices are part of the ABI and are pinned by tests on
both sides.

Before any redeemer logic runs — for **every** redeemer, `Cerrar` and `Cancelar`
included — the validator revalidates the whole shape of the datum it is spending:

- at least three members with no duplicates;
- `contribution > 0`, `0 <= commission_bps <= 1000`;
- `round = length(collected) + 1` and within `1..length(members) + 1`;
- `collected` and `contributed` duplicate-free subsets of `members`;
- `deadline > 0` and `round_duration > 0` (C1);
- `bond >= 0` (A3);
- `commitments` are duplicate-free, only members, exactly 32 bytes each, one per
  member who paid in round 1, and — from round 2 on — one for every member (C2);
- `order`: empty while round 1 is incomplete, a permutation of `members` from the
  moment round 1 is fully contributed onward (C2).

While the natillera is live, `length(collected) < length(members)`. This fails
closed: a datum that does not describe a natillera cannot move a lovelace.

The mint policy checks the same rules at birth, but a token minted elsewhere can
be handed to this address by an ordinary key spend that no validator inspects.
Revalidating here is what makes that path harmless (I11); it is deliberately not
only a creation check.

```text
Natillera {
  organizer:      VerificationKeyHash,
  members:        List<VerificationKeyHash>,   -- the roster, fixed at creation
  order:          List<VerificationKeyHash>,   -- drawn (C2); empty until round 1 is complete
  contribution:   Int,                         -- lovelace per member per round
  commission_bps: Int,                         -- 0..1000 (0% by default)
  round:          Int,                         -- 1..length(members)+1, and always length(collected) + 1
  collected:      List<VerificationKeyHash>,   -- who already took the pot, newest first (part of the ABI)
  contributed:    List<VerificationKeyHash>,   -- who paid in the current round (cleared each round)
  deadline:       Int,                         -- C1: POSIX ms; this round's cancellation point
  round_duration: Int,                         -- C1: ms added to `deadline` by every collect
  commitments:    List<(VerificationKeyHash, ByteArray)>,  -- C2: 32-byte value per member
  bond:           Int,                         -- A3: lovelace each member pays in round 1
}
```

The first eight fields are the v1 ABI, unchanged and in place; the four v2 fields
are appended, so a v1 datum read by a v2 decoder fails loudly on the missing
fields instead of being silently reinterpreted.

## Transactions

### Create

| | |
|---|---|
| Inputs | the organizer's `seed` UTxO |
| Outputs | one UTxO at the validator with the initial datum and the pot (empty, or seeded) |
| Mint | `+1` state token |

Valid when: `length(members) >= 3`, `contribution > 0`,
`0 <= commission_bps <= 1000`, `round = 1`, `collected`, `contributed`,
`commitments` and `order` are empty, `deadline > 0`, `round_duration > 0`,
`bond >= 0`, and the output holding the state token is at a script address.

`order` is **not** a creation parameter in v2: it is drawn later (C2). The
off-chain builder still accepts the v1 `order` argument, validates it and ignores
it, so the v1 call signature keeps working.

The off-chain builder defaults, when the caller does not say otherwise:

- `round_duration` = 30 days;
- `deadline` = creation time (the builder's clock) + `round_duration`;
- `bond` = one `contribution`.

### Contribute (`Aportar`)

| | |
|---|---|
| Inputs | the state UTxO, a UTxO of the contributing member |
| Outputs | the state UTxO with the contribution added, exactly one carrying the state token |

The redeemer carries `commitment: ByteArray`.

Valid when: the transaction is signed by a member of `members`; that member is not
already in `contributed`; the value that reaches the validator grows by exactly
`contribution` — plus `bond` when this is a round-1 contribution; and the datum
changes only in the expected way:

- `contributed` gains the signer once;
- **in round 1** the signer's 32-byte `commitment` is appended to `commitments`
  (the redeemer's field must be exactly 32 bytes in round 1 and empty
  afterwards), and, if this was the last member of round 1, `order` is set to
  `compute_order(commitments, seed, members)` — any other order is rejected;
  before that, `order` stays empty;
- every other field is unchanged.

Every other field is compared by value against the datum the validator derives,
so a transaction cannot smuggle in a second change.

**`contributed` and `commitments` are sets, not sequences**: the order inside them
is not part of the contract, so a builder may append (the off-chain builder) or
prepend (Aiken's `list.push`) and both are accepted. Only `collected` has an order
that is part of the ABI. This is deliberate and it was learned the hard way: a
validator that compared `contributed` positionally made the *second* member of a
round fail on preprod while both sides' unit tests passed, because the first
contribution is order-agnostic and every test fixture happened to use one order.

### Collect (`Cobrar`)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | the pot to the current turn, the commission to the organizer (only when non-zero), a change output back to the validator |
| Reference inputs | the contracts-library `Settings` UTxO (required, v3) |

Valid when **the protocol is not paused**: the reference input that holds the
settings NFT (under `settings_policy` / `settings_token_name`, both script
parameters) must decode to `ProtocolSettings { pause_protocol: False }`. A
missing reference input, a reference input that is not the Settings UTxO, and a
malformed Settings datum all **fail closed** — the pot only moves on positive
evidence that the protocol is live. Both parameters come from the compiled
script, so a caller cannot choose a Settings instance that suits it.

And: every member has contributed this round; the payee address is the
public key of `order[round - 1]`; that member is not in `collected`; the payee
receives exactly `contribution * length(members) - commission`; the commission
is exactly `contribution * length(members) * commission_bps / 10000` and is paid
only to the organizer; the new datum has `round = round + 1`, an empty
`contributed`, **`deadline = deadline + round_duration`**, and `collected` grown
by exactly the payee.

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

Valid when, **all** of:

- no round has been paid yet: `round = 1` and `collected` is empty (A1);
- the order exists (`length(order) = length(members)`), i.e. round 1 is fully
  contributed and the draw has happened;
- the organizer signs;
- a strict majority of `members` also sign (`2 * approvals > length(members)`);
- every member whose **position changes** signs (A1) — a majority can no longer
  move a third party's turn without that party's consent;
- the new `order` is a permutation of `members`;
- nothing else in the datum changes and no value moves.

After the first collect the queue is frozen: the past and the future are both
closed to the organizer.

### Close (`Cerrar`)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | one output per member of exactly `bond`, the remainder to the organizer |
| Mint | `-1` state token |

Valid when: `round > length(members)`; `contributed` is empty; the state token is
burned; no value remains at the validator; every member receives exactly `bond`;
and the organizer receives exactly the remainder (`pot - length(members) * bond`).

A round can only be collected when every member paid it, so reaching this point
means every member did contribute every round — which is why the bond can simply
be returned here. The remainder is, by construction, the untouched seed and the
rent buffer.

### Cancel (`Cancelar`, C1)

| | |
|---|---|
| Inputs | the state UTxO |
| Outputs | one equal share of the whole state value per payee (below) |
| Mint | `-1` state token |
| Validity | the transaction's validity range must start **at or after** `deadline` |

Valid when: the round is open (`round <= length(members)`); it is **not** fully
contributed (`length(contributed) < length(members)`); the lower bound of the
transaction's `validity_range` is at or after `deadline`; the state token is
burned; no value remains at the validator; and the state value is distributed
exactly as follows.

- **Payees**: the members in `contributed` (the ones who paid the open round), in
  the datum's own order. When nobody paid the open round, every member.
- **Share**: `pot / length(payees)`, integer division, paid to each payee as an
  exact lovelace-only output.
- **Remainder**: `pot - share * length(payees)` (fewer than
  `length(payees)` lovelace) goes to the **first payee in that list**. This keeps
  the split deterministic and recomputable, and leaves nothing at the script.

So each contributor of the open round gets its contribution and its bond back
plus an equal share of the bonds of the members who did not pay; when nobody paid,
everyone gets its bond back and the seed is split equally. Nobody gains more than
the others' forfeited bonds; the organizer gains nothing.

**The deadline is advisory.** The ledger gives a validator no "now", only the
transaction's validity range, so the contract can never *act* on time. Nothing
happens automatically when a deadline passes: the round simply becomes
cancellable, and someone (anyone — `Cancelar` needs no signature) must choose to
use it. A club that wants to wait longer for a member is free to. A club that
never cancels keeps today's behaviour: the round waits.

`Cancelar` can never be used on a fully contributed round — that round must be
collected. It is the escape hatch for a round that *cannot* complete.

## The draw (C2)

The turn order is a pure function of the commitments and the seed UTxO. Anyone
can recompute it from public data.

```text
key(m) = sha2_256( commitment(m) || seed.txHash || uint64_be(seed.outputIndex) || m )
order  = members sorted by key(m) ascending, ties broken by m ascending
```

- `commitment(m)` is the 32-byte value member `m` sent in its round-1 `Aportar`.
- `seed.txHash` is the 32-byte hash of the seed UTxO that parameterises the
  one-shot state token, and `seed.outputIndex` is its 8-byte big-endian output
  index. Both are fixed before any member commits.
- `m` is the member's 28-byte verification key hash.
- `sha2_256` is plain SHA-256 over the 32 + 32 + 8 + 28 = 100 concatenated bytes.
- The comparison is byte order over the 32-byte digests; the tie-break by member
  bytes exists so the function is total, and is unreachable in practice.

Implementation: `order_key` / `compute_order` in
`on-chain/validators/natillera.ak`, and `orderKey` / `computeOrder` in
`off-chain/src/natillera.ts` (with a small SHA-256 so the module stays
dependency-free in a browser). Both sides are pinned to the same two vectors by
tests, one of which draws something other than the roster order.

**Honest limit: the last contributor can still grind.** A member chooses its
commitment when it pays, and the member who pays last sees every earlier
commitment before choosing its own; it can try commitments offline until the draw
gives it the turn it wants. That is the classic last-revealer problem of
commit–reveal, and this version does not solve it: it removes the organizer's
free choice (the finding), not every possible manipulation. Two things bound it:
the order is recomputable by every member before the collect, so a suspicious
draw is visible; and the draw decides nothing but *when* a member collects, since
every member contributes the same amount either way.

## Invariants

These are the properties the protocol must never break. Each one has tests
inline in its validator's file (`on-chain/validators/natillera.ak`,
`on-chain/validators/state_token.ak`), the same way the gift card keeps its tests
beside the validator in `giftcard.ak`; there is no separate test module.

- **I1 — One state object.** Every transaction that spends the state UTxO either
  recreates exactly one output carrying the state token, or burns it in `Cerrar`
  or `Cancelar`. There is never a second live state UTxO and never a second
  natillera per policy.
- **I2 — The token is one-shot.** `state_token` mints only by consuming `seed`,
  and only one token. A second mint is impossible, not merely rejected.
- **I3 — Only members contribute, once per round.** The signer of `Aportar` is in
  `members` and not in `contributed`.
- **I4 — A contribution is exact.** `Aportar` raises the locked value by exactly
  `contribution`, plus the bond in round 1. No more (a member cannot buy extra
  weight) and no less.
- **I5 — A round is paid only when it is complete.** `Cobrar` requires
  `length(contributed) = length(members)`.
- **I6 — Only the turn collects.** The pot goes to `order[round - 1]`, and that
  member is not in `collected`. Nobody else can receive it, including the
  organizer.
- **I7 — Everyone collects exactly once.** `collected` grows by exactly the payee
  per round, so after `n` rounds it holds `members` (newest first), and the
  datum's own arithmetic must agree: `round = length(collected) + 1` on every
  spend, so `round` and `collected` can never tell different stories about who
  was already paid.
- **I8 — The pot is conserved.** Value in equals value out: every lovelace that
  enters is either paid in an eventual round, returned as a bond at `Cerrar`, or
  split at `Cancelar`. The commission is the only deduction, it is computed from
  `commission_bps`, and it is bounded by `commission_bps <= 1000` (10%).
- **I9 — The organizer cannot move the pot.** No redeemer lets the organizer spend
  the pot to itself. `Reordenar` moves nothing, `Cerrar` returns the bonds and the
  residue, and `Cancelar` pays only the members who paid — never the organizer as
  such.
- **I10 — Reordering is majority-approved and confined.** A new `order` needs the
  organizer, a strict majority of member signatures, must be a permutation of
  `members`, and can only happen before the first collect. Since v2 it also needs
  the signature of every member whose position changes (A1).
- **I11 — Every spend revalidates the state.** Before any redeemer logic, the
  spend validator re-checks the whole datum shape described above. The pot is
  guarded where the money is, not only where the token is minted: a state token
  handed to the validator with an arbitrary datum (for instance `round: 3` with
  an empty `collected`, which would pay a third turn and forget the first two)
  is rejected by the same rules that create it. This is why the mint policy does
  not have to name the script hash — which it could not do anyway, since the
  validator is parameterised by the policy id.
- **I12 — The draw is verifiable (C2).** The transaction that completes round 1
  must write exactly `compute_order(commitments, seed, members)`; any other order
  is rejected by the validator, and the function is public and recomputable. The
  organizer never picks the order.
- **I13 — A deadlock has an exit (C1).** Once the open round's `deadline` has
  passed and the round is not fully contributed, `Cancelar` burns the token and
  returns the state value to the members who paid (equal shares, deterministic
  remainder), leaving nothing at the script. The deadline is only enforced when
  someone spends `Cancelar`; the contract never acts on time by itself.
- **I14 — The bond is real money at stake (A3).** Every member pays `bond` with
  its round-1 contribution. `Cerrar` returns exactly `bond` to every member; a
  member who did not pay the open round forfeits it into the `Cancelar` split.
- **I15 — Members are the roster, nothing else (A2).** `members` in the datum is
  the only membership truth the contract has. Any member count kept beside the
  natillera — the rulebook (`reglamento`) field "Número de socios", the app's
  reminder of how many keys were pasted — is a capture-time reminder only. It is
  not configuration, it does not travel on chain, and it never overrides the
  roster. A natillera configured with 10 members and created with 3 has 3
  members.
- **I16 — A pause stops the payout, never the money (v3).** `Cobrar` reads
  `pause_protocol` from the contracts-library `Settings` UTxO named by the
  script's own parameters, and requires it to be `False`; a missing, foreign or
  malformed Settings reference fails closed. `Aportar`, `Reordenar`, `Cerrar` and
  `Cancelar` do not read Settings at all: a pause can never prevent a member from
  paying, from getting its bond back at `Cerrar`, or from refunding a deadlocked
  round with `Cancelar`.

## Versions and migration (M6)

| Version | State token name | Root finding closed |
|---|---|---|
| v1 | `natillera` | — (invoice-order club: exact payout, exact change, I11) |
| v2 | `natillera2` | C1 deadlock, C2 draw, A1 reorder, A3 bond |
| v3 | `natillera3` | Phase 2: `Cobrar` gated by the contracts-library `Settings` pause flag |

The script is immutable, so a new rule set means a new script hash, a new state
address and a new natillera. The asset name carries the version so the two can
never be confused: a v3 builder derives `policyId + "natillera3"`, a v2 state
UTxO holds `policyId + "natillera2"` and a v1 one `policyId + "natillera"`, and
none of them will ever look at another's UTxO — the token names do not collide
even for the same seed.

v3 also changes the *spend* validator's parameters (it gains the Settings script
hash and NFT name), so its script hash and state address differ from v2 even
before the asset name is considered. A v3 natillera additionally needs a live
Settings instance (`just -f off-chain/Justfile settings-init`); the deployment
saved in `settings.json` is part of the natillera's identity.

Rules for a migration:

1. A v1 natillera finishes under v1 and a v2 under v2. v3 does not move, adopt
   or drain older state; the deployed older script is the only thing that can
   spend an older state UTxO.
2. A new version starts from a **fresh seed UTxO**. Reusing the seed of an older
   natillera is impossible anyway: the seed was consumed to mint its token.
3. The members, the contribution and the commission of the new club are a new
   decision, taken by the members — nothing is inherited silently. In particular
   the v2 bond and round duration are new parameters, and the v2 order is drawn
   from scratch from the new commitments.
4. Off-chain, the version is one constant (`STATE_TOKEN_NAME`) plus the bundled
   blueprint. A v1 build and a v2 build produce different state addresses from
   the same seed, so pointing a v2 tool at a v1 club fails loudly ("no state UTxO
   found") instead of building a transaction against the wrong rules.

## Phase 2 (partly done)

- **Emergency pause through contracts-library `Settings`** — **done in v3.**
  `Cobrar` reads `pause_protocol` from a reference input; while it is `True`, no
  pot is paid out and every other redeemer keeps working (contributions, reorder,
  cancel and close are unaffected), so a pause can never trap money. It reuses
  the instance the generated project already ships instead of inventing a second
  admin mechanism. See I16.
- **Replacing a defaulter instead of cancelling.** `Cancelar` closes the club;
  `Reemplazar { saliente, entrante }` would let a member sell its turn and its
  history to a newcomer and keep the club running.
- **Non-ADA contributions** and per-round amounts.

## Why this is safe to run with family

The money never sits with a person. Each member's only exposure is the rounds
before their turn: exactly the exposure a paper natillera already has, minus the
possibility that the collector disappears. The organizer's power is bounded to
proposing an order that the members can jointly change before the first round is
paid — and to a commission it can never take on its own. If someone stops paying,
the round becomes cancellable once its deadline passes and everyone gets back what
they put in plus a share of the bond that member left behind.
