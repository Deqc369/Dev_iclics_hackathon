// The one banner the state panel shows above the facts.
//
// The app's copy of the alert that matters: an open round is cancellable once its
// deadline passes (C1), and nothing in the page said so. The rule is a pure
// function of the datum and "now" — no chain call, no DOM — so it is pinned by
// `alerts.test.ts` instead of by reading the rendered page.
//
// The decision mirrors `off-chain/src/alertas.ts` (`deadlineExpired` /
// `deadlineAhead`), which is the same judgement the CLI report makes. The two
// constants below are the only thing repeated: the app imports the contract
// library from its source through a Vite alias for `@natillera/core` only, and
// two millisecond constants are cheaper than a second module graph entry.

import { deadlineOf, type NatilleraState } from "@natillera/core";

/** Milliseconds in a day. */
const DAY_MS = 86_400_000;

/** Milliseconds in an hour: the unit used inside the last day. */
const HOUR_MS = 3_600_000;

/**
 * The time unit the banner should name. `menos` is a duration under an hour:
 * the sentence reads "en menos de una hora", because "en 0 horas" is not true.
 */
export type AlertUnit = "dia" | "dias" | "hora" | "horas" | "menos";

/** What the open round's deadline calls for, if anything. */
export type RoundAlert =
  | { readonly kind: "none" }
  | { readonly kind: "ahead"; readonly count: number; readonly unit: AlertUnit }
  | { readonly kind: "expired"; readonly count: number; readonly unit: AlertUnit };

/** Whole days and hours between two instants, always positive, plus the unit. */
function distancia(ms: number): { count: number; unit: AlertUnit } {
  const abs = Math.abs(ms);
  const days = Math.floor(abs / DAY_MS);
  if (days >= 1) return { count: days, unit: days === 1 ? "dia" : "dias" };
  const hours = Math.floor(abs / HOUR_MS);
  if (hours >= 1) return { count: hours, unit: hours === 1 ? "hora" : "horas" };
  return { count: 0, unit: "menos" };
}

/**
 * The banner for `state` at `now`:
 *
 *  • `none` — nothing to say. The natillera is finished (its token is about to be
 *    burned), the round is complete (collect is the next step), or the datum has
 *    no deadline (a v1 datum: it cannot be cancelled, so no deadline to report).
 *  • `ahead` — the round is incomplete and the deadline is still in the future.
 *  • `expired` — the deadline passed with the round incomplete: any member who
 *    paid can cancel and recover their contribution.
 */
export function roundAlert(state: NatilleraState, now: number = Date.now()): RoundAlert {
  const members = state.members.length;
  if (state.round > BigInt(members)) return { kind: "none" };
  if (state.contributed.length >= members) return { kind: "none" };
  const deadline = deadlineOf(state);
  if (deadline <= 0n) return { kind: "none" };
  const cantidad = distancia(Number(deadline) - now);
  if (deadline <= BigInt(now)) return { kind: "expired", ...cantidad };
  return { kind: "ahead", ...cantidad };
}
