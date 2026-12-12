// The report's Spanish, tested without a chain: every line the CLI can print is
// produced here, so the words are pinned even though the CLI itself needs a
// provider and a wallet.

import { describe, expect, it } from "vitest";

import { type Alert, DAY_MS, evaluarAlertas, hayUrgente } from "./alertas.js";
import { duracion, formatearAlertas, linea, resumen } from "./alertas-report.js";
import type { NatilleraState } from "./natillera.js";

const ANA = "aa".repeat(28);
const BETO = "bb".repeat(28);
const CARO = "cc".repeat(28);
const NOW = 1_704_067_200_000;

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
    deadline: BigInt(NOW) + 30n * BigInt(DAY_MS),
    roundDuration: 30n * BigInt(DAY_MS),
    commitments: [],
    bond: 50_000_000n,
    ...overrides,
  };
}

describe("a duration in plain Spanish", () => {
  it("names days, with the singular for one", () => {
    expect(duracion(2, 48)).toBe("2 días");
    expect(duracion(1, 24)).toBe("1 día");
  });

  it("falls back to hours inside the last day", () => {
    expect(duracion(0, 5)).toBe("5 horas");
    expect(duracion(0, 1)).toBe("1 hora");
  });

  it("does not claim zero hours when less than one is left", () => {
    expect(duracion(0, 0)).toBe("menos de 1 hora");
  });

  it("ignores the sign: the sentence carries it", () => {
    expect(duracion(-2, -48)).toBe("2 días");
  });
});

describe("the report of an expired round", () => {
  const alerts = evaluarAlertas(
    estado({ round: 2n, contributed: [ANA], deadline: BigInt(NOW) - 2n * BigInt(DAY_MS) }),
    50_000_000n,
    NOW,
  );
  const lines = formatearAlertas(alerts);

  it("says what is missing and what the pot will be", () => {
    expect(lines).toContain("ronda 2 de 3 · aportaron 1/3");
    expect(lines).toContain(
      "faltan 2 aportes; el pozo de esta ronda será de 150000000 lovelace",
    );
  });

  it("marks the passed deadline as urgent", () => {
    expect(lines).toContain("urgente: el plazo de esta ronda venció hace 2 días");
  });

  it("closes by saying there is something urgent, which is exit code 1", () => {
    expect(hayUrgente(alerts)).toBe(true);
    expect(resumen(alerts)).toBe("hay algo urgente: revise el plazo de la ronda abierta.");
  });
});

describe("the report of a healthy round", () => {
  const alerts = evaluarAlertas(estado(), 0n, NOW);
  const lines = formatearAlertas(alerts);

  it("says nobody has paid yet and how long is left", () => {
    expect(lines).toContain("nadie aportó todavía");
    expect(lines).toContain("el plazo de esta ronda vence en 30 días");
  });

  it("closes with no urgent alert, which is exit code 0", () => {
    expect(hayUrgente(alerts)).toBe(false);
    expect(resumen(alerts)).toBe("sin alertas urgentes.");
  });

  it("warns about a deadline inside the last three days", () => {
    const cerca = evaluarAlertas(estado({ deadline: BigInt(NOW) + 2n * BigInt(DAY_MS) }), 0n, NOW);
    expect(formatearAlertas(cerca)).toContain("aviso: el plazo de esta ronda vence en 2 días");
    // A warning is not urgency: the exit code stays 0.
    expect(hayUrgente(cerca)).toBe(false);
  });
});

describe("the other two endings", () => {
  it("says a full round can be collected", () => {
    const alerts = evaluarAlertas(estado({ contributed: [ANA, BETO, CARO] }), 150_000_000n, NOW);
    expect(formatearAlertas(alerts)).toContain("la ronda está completa: se puede cobrar");
  });

  it("says a finished natillera can be closed, and what is left", () => {
    const alerts = evaluarAlertas(estado({ round: 4n, collected: [ANA, BETO, CARO] }), 200_000_000n, NOW);
    expect(formatearAlertas(alerts)).toEqual([
      "la natillera está completa: se puede cerrar (200000000 lovelace en el validador)",
    ]);
  });

  it("says a natillera is closed when the state token is gone", () => {
    expect(formatearAlertas(evaluarAlertas(null, 0n, NOW))).toEqual(["la natillera está cerrada"]);
  });

  it("prefixes a warning but not an informational line", () => {
    const warn: Alert = { code: "noContributions", severity: "warn" };
    const info: Alert = { code: "noContributions", severity: "info" };
    expect(linea(warn)).toBe("aviso: nadie aportó todavía");
    expect(linea(info)).toBe("nadie aportó todavía");
  });
});
