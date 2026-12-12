// The alert decision, tested without a chain, a wallet or a provider.
//
// `evaluarAlertas` is the whole judgement: given a datum, the lovelace at the
// script and "now", it says what needs attention. The CLI only prints it, so
// every rule below is pinned here — including the severity thresholds, which
// are the part a reader would otherwise have to guess.

import { describe, expect, it } from "vitest";

import {
  DAY_MS,
  DEADLINE_WARN_DAYS,
  HOUR_MS,
  type Alert,
  type AlertCode,
  evaluarAlertas,
  hayUrgente,
} from "./alertas.js";
import type { NatilleraState } from "./natillera.js";

const ANA = "aa".repeat(28);
const BETO = "bb".repeat(28);
const CARO = "cc".repeat(28);

/** 2024-01-01T00:00:00Z, so the arithmetic in a test reads as a calendar. */
const NOW = 1_704_067_200_000;

const TREINTA_DIAS = 30n * BigInt(DAY_MS);

/** A v2 datum: three members, 50 ADA each, deadline relative to `NOW`. */
function estado(overrides: Partial<NatilleraState> = {}): NatilleraState {
  return {
    organizer: ANA,
    members: [ANA, BETO, CARO],
    order: [ANA, BETO, CARO],
    contribution: 50_000_000n,
    commissionBps: 0n,
    round: 1n,
    collected: [],
    contributed: [],
    deadline: BigInt(NOW) + TREINTA_DIAS,
    roundDuration: TREINTA_DIAS,
    commitments: [],
    bond: 50_000_000n,
    ...overrides,
  };
}

function codes(alerts: readonly Alert[]): AlertCode[] {
  return alerts.map((alert) => alert.code);
}

function find(alerts: readonly Alert[], code: AlertCode): Alert {
  const alert = alerts.find((candidate) => candidate.code === code);
  if (alert === undefined) {
    throw new Error(`No alert with code "${code}"; got ${codes(alerts).join(", ")}`);
  }
  return alert;
}

/** A round that has just opened: nobody paid, the deadline is far away. */
describe("a fresh round", () => {
  const alerts = evaluarAlertas(estado(), 0n, NOW);

  it("reports the round, who paid, and how many are still missing", () => {
    expect(codes(alerts)).toEqual([
      "roundOpen",
      "roundIncomplete",
      "noContributions",
      "deadlineAhead",
    ]);
    expect(find(alerts, "roundOpen")).toMatchObject({ round: 1, members: 3, paid: 0 });
    expect(find(alerts, "roundIncomplete")).toMatchObject({ missing: 3 });
  });

  it("says what the pot will be, not what it is", () => {
    // 50 ADA × 3 members, even though the script holds nothing yet.
    expect(find(alerts, "roundIncomplete").pot).toBe(150_000_000n);
  });

  it("is a fresh round, not a stalled one: nothing is urgent", () => {
    expect(find(alerts, "noContributions").severity).toBe("info");
    expect(hayUrgente(alerts)).toBe(false);
  });
});

describe("a stalled round", () => {
  it("warns once half the round has gone by with no contributions", () => {
    const deadline = BigInt(NOW) + TREINTA_DIAS / 2n;
    const alerts = evaluarAlertas(estado({ deadline }), 0n, NOW);
    expect(find(alerts, "noContributions").severity).toBe("warn");
    expect(hayUrgente(alerts)).toBe(false);
  });

  it("is urgent once the deadline has passed", () => {
    const deadline = BigInt(NOW) - 2n * BigInt(DAY_MS);
    const alerts = evaluarAlertas(
      estado({ round: 2n, contributed: [ANA], deadline, collected: [ANA] }),
      50_000_000n,
      NOW,
    );
    expect(codes(alerts)).toEqual([
      "roundOpen",
      "roundIncomplete",
      "deadlineExpired",
    ]);
    expect(find(alerts, "deadlineExpired")).toMatchObject({
      severity: "urgent",
      daysLeft: -2,
    });
    expect(find(alerts, "roundIncomplete")).toMatchObject({ missing: 2 });
    expect(hayUrgente(alerts)).toBe(true);
  });

  it("warns when the deadline is about to pass but has not", () => {
    const deadline = BigInt(NOW) + BigInt(DEADLINE_WARN_DAYS) * BigInt(DAY_MS);
    const alerts = evaluarAlertas(estado({ deadline }), 0n, NOW);
    expect(find(alerts, "deadlineAhead")).toMatchObject({
      severity: "warn",
      daysLeft: DEADLINE_WARN_DAYS,
    });
    expect(hayUrgente(alerts)).toBe(false);
  });
});

describe("a deadline in the future", () => {
  it("counts whole days while there is at least one", () => {
    const deadline = BigInt(NOW) + 3n * BigInt(DAY_MS) + 5n * BigInt(HOUR_MS);
    const alert = find(evaluarAlertas(estado({ deadline }), 0n, NOW), "deadlineAhead");
    expect(alert).toMatchObject({ severity: "info", daysLeft: 3, hoursLeft: 77 });
  });

  it("falls back to hours inside the last day", () => {
    const deadline = BigInt(NOW) + 5n * BigInt(HOUR_MS);
    const alert = find(evaluarAlertas(estado({ deadline }), 0n, NOW), "deadlineAhead");
    expect(alert).toMatchObject({ daysLeft: 0, hoursLeft: 5 });
  });

  it("says nothing about a deadline the datum does not carry", () => {
    const alerts = evaluarAlertas(estado({ deadline: 0n }), 0n, NOW);
    expect(codes(alerts)).not.toContain("deadlineAhead");
    expect(codes(alerts)).not.toContain("deadlineExpired");
  });
});

describe("a complete round", () => {
  const alerts = evaluarAlertas(
    estado({ contributed: [ANA, BETO, CARO] }),
    150_000_000n,
    NOW,
  );

  it("has nothing to warn about: collect is the next step", () => {
    expect(codes(alerts)).toEqual(["roundOpen", "roundComplete"]);
    expect(alerts.every((alert) => alert.severity === "info")).toBe(true);
    expect(hayUrgente(alerts)).toBe(false);
  });

  it("drops the deadline line: a paid round cannot be cancelled", () => {
    expect(codes(alerts)).not.toContain("deadlineAhead");
    expect(codes(alerts)).not.toContain("deadlineExpired");
  });
});

describe("a finished natillera", () => {
  const alerts = evaluarAlertas(
    estado({ round: 4n, collected: [ANA, BETO, CARO], contributed: [] }),
    200_000_000n,
    NOW,
  );

  it("says it can be closed, and what is left at the script", () => {
    expect(codes(alerts)).toEqual(["natilleraComplete"]);
    expect(alerts[0]).toMatchObject({ severity: "info", held: 200_000_000n });
    expect(hayUrgente(alerts)).toBe(false);
  });
});

describe("a closed natillera", () => {
  it("is the one fact left when the state token is gone", () => {
    const alerts = evaluarAlertas(null, 0n, NOW);
    expect(codes(alerts)).toEqual(["natilleraClosed"]);
    expect(alerts[0]!.severity).toBe("info");
    expect(hayUrgente(alerts)).toBe(false);
  });
});
