// What needs attention in a natillera, decided from the datum alone.
//
// The chain already carries the one fact nobody watches: `deadline` (C1). A
// round whose deadline has passed is a round that can be cancelled, and that is
// exactly the case a family club notices too late. This module turns the datum
// into a short list of alerts, each with a severity, so a job (the CLI in
// `alertas-cli.ts`) or a page can speak about it without reading the datum
// again.
//
// Two deliberate choices:
//
//  * Nothing here touches the chain, the wallet or the clock on its own. `now`
//    is an argument, so every rule below is deterministic and testable.
//  * An alert carries the numbers, not the sentence. The words live where the
//    reader is (the CLI's Spanish report, the dictionary in the app), so the
//    same decision can speak both languages without a second copy of the rules.
//
// Severity is a judgement, not a chain fact, and it is stated here so it cannot
// drift silently:
//
//  * `urgent` — the open round's deadline has passed and the round is still
//    incomplete. Any member can cancel it; the club stops until one does.
//  * `warn`   — the deadline is within `DEADLINE_WARN_DAYS`, or a round has gone
//    half of its duration with no contribution at all (a stalled round is not
//    urgent yet, but it is the shape of one).
//  * `info`   — everything else: the round's arithmetic, who is missing, a
//    finished natillera waiting to be closed.

import {
  deadlineOf,
  roundDurationOf,
  roundPotOf,
  type NatilleraState,
} from "./natillera.js";

/** Milliseconds in a day, so the thresholds below read as time. */
export const DAY_MS = 86_400_000;

/** Milliseconds in an hour: the unit a deadline inside the last day uses. */
export const HOUR_MS = 3_600_000;

/** Days before the deadline at which an open round is worth a warning. */
export const DEADLINE_WARN_DAYS = 3;

/**
 * Share of the round duration after which a round with no contributions is
 * called stalled. Half is the point where "they are about to pay" stops being
 * the likely explanation.
 */
export const STALLED_SHARE = 0.5;

/** How much a fact matters. Only `urgent` asks for an action. */
export type AlertSeverity = "info" | "warn" | "urgent";

/**
 * The stable identity of a fact. It is what a caller switches on; the sentence
 * is built from it by whoever renders.
 */
export type AlertCode =
  | "roundOpen"
  | "roundIncomplete"
  | "noContributions"
  | "deadlineAhead"
  | "deadlineExpired"
  | "roundComplete"
  | "natilleraComplete"
  | "natilleraClosed";

/**
 * One fact about the natillera. Only the fields its `code` needs are present,
 * so a formatter reads `missing` on `roundIncomplete` and never has to guess
 * whether a zero means "none" or "not applicable".
 */
export type Alert = {
  readonly code: AlertCode;
  readonly severity: AlertSeverity;
  /** The open round (1-based), on the round codes. */
  readonly round?: number;
  /** Members on the roster, on the round codes. */
  readonly members?: number;
  /** Members who already paid this round. */
  readonly paid?: number;
  /** Members who have not paid yet: `members - paid`. */
  readonly missing?: number;
  /** What the round pot will be once everyone pays: `contribution × members`. */
  readonly pot?: bigint;
  /** Whole days to the deadline; negative once it passed, 0 inside the last day. */
  readonly daysLeft?: number;
  /** Whole hours to the deadline, same sign; the unit inside the last day. */
  readonly hoursLeft?: number;
  /** Lovelace at the validator, on the "can be closed" fact. */
  readonly held?: bigint;
};

/** Days and hours between `now` and `deadline`, both with the deadline's sign. */
function distancia(deadline: bigint, now: number): { days: number; hours: number } {
  const left = Number(deadline) - now;
  const sign = left < 0 ? -1 : 1;
  const abs = Math.abs(left);
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor(abs / HOUR_MS);
  // `-0` would print as "-0 días" through some formatters; normalize it once.
  return { days: sign * days === 0 ? 0 : sign * days, hours: sign * hours === 0 ? 0 : sign * hours };
}

/** A round with no contributions yet, past the halfway point of its duration. */
function isStalled(state: NatilleraState, deadline: bigint, now: number): boolean {
  const duration = roundDurationOf(state);
  if (duration <= 0n || deadline <= 0n) return false;
  const elapsed = Number(duration) - (Number(deadline) - now);
  return elapsed >= Number(duration) * STALLED_SHARE;
}

/**
 * Every fact worth telling about `state`, in reading order.
 *
 * `state` is `null` when the state UTxO is gone: a natillera whose token was
 * burned is closed, and that is the only thing left to say. `lovelace` is what
 * the state UTxO holds; it is only used by the "can be closed" fact, because
 * every other fact is about people, not about the vault.
 */
export function evaluarAlertas(
  state: NatilleraState | null,
  lovelace: bigint,
  now: number,
): Alert[] {
  if (state === null) {
    return [{ code: "natilleraClosed", severity: "info" }];
  }

  const members = state.members.length;
  const round = Number(state.round);

  // Every turn has been paid: the only move left is `Cerrar`, which burns the
  // token and returns the remainder. Nothing here is urgent.
  if (state.round > BigInt(members)) {
    return [{ code: "natilleraComplete", severity: "info", held: lovelace }];
  }

  const paid = state.contributed.length;
  const missing = members - paid;
  const alerts: Alert[] = [
    { code: "roundOpen", severity: "info", round, members, paid },
  ];

  if (missing > 0) {
    alerts.push({
      code: "roundIncomplete",
      severity: "info",
      round,
      members,
      paid,
      missing,
      pot: roundPotOf(state),
    });
  }

  const deadline = deadlineOf(state);
  const { days, hours } = deadline > 0n ? distancia(deadline, now) : { days: 0, hours: 0 };

  if (missing === 0) {
    // A paid round cannot be cancelled, so its deadline says nothing.
    alerts.push({ code: "roundComplete", severity: "info", round, members, paid });
    return alerts;
  }

  if (deadline <= 0n) return alerts;

  if (deadline <= BigInt(now)) {
    // The fact that matters: this round may now be cancelled by any member.
    alerts.push({ code: "deadlineExpired", severity: "urgent", daysLeft: days, hoursLeft: hours });
    return alerts;
  }

  if (paid === 0) {
    alerts.push({
      code: "noContributions",
      severity: isStalled(state, deadline, now) ? "warn" : "info",
    });
  }

  const left = Number(deadline) - now;
  const soon = left <= DEADLINE_WARN_DAYS * DAY_MS;
  alerts.push({
    code: "deadlineAhead",
    severity: soon ? "warn" : "info",
    daysLeft: days,
    hoursLeft: hours,
  });

  return alerts;
}

/** True when at least one alert is `urgent` (the CLI's exit-code rule). */
export function hayUrgente(alerts: readonly Alert[]): boolean {
  return alerts.some((alert) => alert.severity === "urgent");
}
