// The banner rule, tested without a DOM: what the state panel warns about is a
// function of the datum and the clock, so it can be pinned exactly.

import { describe, expect, it } from "vitest";

import type { NatilleraState } from "@natillera/core";

import { roundAlert } from "./alerts";

const ANA = "aa".repeat(28);
const BETO = "bb".repeat(28);
const CARO = "cc".repeat(28);

const DAY_MS = 86_400_000;
const NOW = 1_704_067_200_000;

/** A v2 datum: three members, round 1 open, deadline offset from `NOW`. */
function estado(
  deadlineOffsetMs: number,
  overrides: Partial<NatilleraState> = {},
): NatilleraState {
  return {
    organizer: ANA,
    members: [ANA, BETO, CARO],
    order: [ANA, BETO, CARO],
    contribution: 50_000_000n,
    commissionBps: 0n,
    round: 1n,
    collected: [],
    contributed: [],
    deadline: BigInt(NOW + deadlineOffsetMs),
    roundDuration: 30n * BigInt(DAY_MS),
    commitments: [],
    bond: 50_000_000n,
    ...overrides,
  };
}

describe("the round banner", () => {
  it("says how many days are left while the deadline is in the future", () => {
    expect(roundAlert(estado(5 * DAY_MS), NOW)).toEqual({
      kind: "ahead",
      count: 5,
      unit: "dias",
    });
  });

  it("uses the singular for one day", () => {
    expect(roundAlert(estado(DAY_MS), NOW)).toEqual({
      kind: "ahead",
      count: 1,
      unit: "dia",
    });
  });

  it("falls back to hours inside the last day", () => {
    expect(roundAlert(estado(3 * 3_600_000), NOW)).toEqual({
      kind: "ahead",
      count: 3,
      unit: "horas",
    });
  });

  it("does not claim '0 horas' when less than an hour is left", () => {
    expect(roundAlert(estado(30 * 60_000), NOW)).toEqual({
      kind: "ahead",
      count: 0,
      unit: "menos",
    });
  });

  it("warns that the round expired once the deadline passed", () => {
    expect(roundAlert(estado(-2 * DAY_MS), NOW)).toEqual({
      kind: "expired",
      count: 2,
      unit: "dias",
    });
  });

  it("treats the deadline itself as expired: it is no longer in the future", () => {
    expect(roundAlert(estado(0), NOW).kind).toBe("expired");
  });

  it("says nothing when the round is complete: collect is the next step", () => {
    const completo = estado(-2 * DAY_MS, { contributed: [ANA, BETO, CARO] });
    expect(roundAlert(completo, NOW)).toEqual({ kind: "none" });
  });

  it("says nothing when the natillera is finished", () => {
    const terminada = estado(-2 * DAY_MS, { round: 4n, collected: [ANA, BETO, CARO] });
    expect(roundAlert(terminada, NOW)).toEqual({ kind: "none" });
  });

  it("says nothing about a v1 datum with no deadline", () => {
    expect(roundAlert(estado(0, { deadline: 0n }), NOW)).toEqual({ kind: "none" });
    expect(roundAlert(estado(0, { deadline: undefined }), NOW)).toEqual({ kind: "none" });
  });
});
