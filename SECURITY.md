# Security

A natillera holds other people's savings, so this file states what protects
them, what is known to be missing, and where the evidence lives. It is short on
purpose: the full review is [`docs/auditoria.md`](docs/auditoria.md).

## What holds the money

| Property | Where it is enforced | How it was checked |
|---|---|---|
| The pot never passes through a person's hands | `natillera.ak`: `Cobrar` pays `contribution × members − commission` to the turn's key hash and the change back to the script | Run end to end on `cardano-preprod`; the transaction trail is in the README |
| Every member collects exactly once | `collected` grows by exactly the payee, and round advances in the same transaction | Invariant tests I6, I7 |
| A round is paid only when it is complete | `length(contributed) = length(members)` and membership of the set | I5, plus the UI refusing to enable the button |
| The order cannot be steered by the organizer | commit–reveal: each member's 32-byte commitment with their first contribution, order computed in the validator when round 1 completes | I12, with fixed vectors on both sides |
| A member who stops paying cannot freeze the pot | `Cancelar` after the datum's deadline, gated on `validity_range`, returns each contributor's share and burns the token | Proven on preprod: two of three contributed, the round expired, cancel returned 22.5 ADA each |
| A forged state cannot drain the pot | I11: the whole datum shape is revalidated on **every** spend | The exploit was found by an independent review, reproduced, then closed with 14 witness tests |
| The organizer cannot take a fee it did not declare | `commission_bps ≤ 1000`, immutable after creation, commission paid as an exact separate output | I8, I9 |

## What is known to be missing

Nothing critical. The remaining findings in the audit are accepted decisions or
out of scope, and each one says why:

- **One signer per member.** A treasurer cannot register someone else's payment;
  the eUTxO model makes each contribution a signature. Accepted.
- **The commission is immutable.** That is the point: an organizer who could raise
  it has an incentive by design.
- **No migration between versions.** The script is immutable, so a new version is a
  new natillera; the state token carries the version in its asset name.
- **Late fees, loans and the December liquidation are bookkeeping.** The engine
  computes them, the contract does not enforce them, and the app says so on
  screen.

## How to report something

Open an issue in this repository. If the finding involves funds on a live
natillera, the correct first move is `Cancelar` after the deadline: it returns
each contributor's share and closes the club, and it needs nobody's permission.

## Trust boundaries, stated once

- The **chain** is the source of truth for money: members, contribution,
  commission, turn order, who paid and who collected.
- **This browser** is the source of truth for the rulebook, the roster and the
  action log. None of it is verified by anyone else, and the UI says so.
- The **demo signer** is a key kept in the page's configuration. It refuses
  mainnet and a production build refuses to compile with it present.
- A **`VITE_` value is public**. The read key belongs behind `just proxy`, or it
  must be a disposable one.
