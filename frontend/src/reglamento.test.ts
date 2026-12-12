// The rulebook as runtime configuration. These tests are the contract of
// `reglamento.ts`: the schema is data, defaults are clean, `error` means
// "impossible" (contract or arithmetic), and everything prudential is a
// warning that never blocks saving.

import { describe, expect, it } from "vitest";

import {
  GROUP_LABELS,
  REGLAMENTO_FIELDS,
  defaultReglamento,
  formatFieldInput,
  formatFieldValue,
  isSaveable,
  loadReglamento,
  parseReglamento,
  saveReglamento,
  serializeReglamento,
  storageKey,
  validateReglamento,
  type Reglamento,
  type StorageLike,
} from "./reglamento";

/** A clean copy of the defaults, to mutate one field at a time. */
function base(): Reglamento {
  return defaultReglamento();
}

function errorsFor(values: Reglamento, id: string): number {
  return validateReglamento(values).errors.filter((issue) => issue.fieldId === id).length;
}

function warningsFor(values: Reglamento, id: string): number {
  return validateReglamento(values).warnings.filter((issue) => issue.fieldId === id).length;
}

function memoryStorage(seed: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

describe("the schema", () => {
  it("has unique field ids", () => {
    const ids = REGLAMENTO_FIELDS.map((field) => field.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("puts every field in one of the five labelled groups", () => {
    for (const field of REGLAMENTO_FIELDS) {
      expect(Object.keys(GROUP_LABELS)).toContain(field.group);
      expect(field.label.trim()).not.toBe("");
      expect(field.help.trim()).not.toBe("");
    }
    expect(Object.keys(GROUP_LABELS)).toHaveLength(5);
  });

  it("gives every field a default that validates without errors", () => {
    for (const field of REGLAMENTO_FIELDS) {
      expect(field.defaultValue).toBeDefined();
      const values = base();
      expect(errorsFor(values, field.id)).toBe(0);
    }
  });
});

describe("defaults", () => {
  it("validate clean: no errors and no warnings", () => {
    const result = validateReglamento(base());
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(isSaveable(result)).toBe(true);
  });

  it("cover every field of the schema", () => {
    const values = base();
    expect(Object.keys(values).sort()).toEqual(REGLAMENTO_FIELDS.map((field) => field.id).sort());
  });
});

describe("errors: impossible values only", () => {
  it("rejects a contribution that is not a positive integer", () => {
    const zero = base();
    zero.cuota = 0;
    expect(errorsFor(zero, "cuota")).toBe(1);

    const fractional = base();
    fractional.cuota = 10.5;
    expect(errorsFor(fractional, "cuota")).toBe(1);
  });

  it("rejects a commission outside 0..1000 basis points", () => {
    const tooHigh = base();
    tooHigh.comisionBps = 1001;
    expect(errorsFor(tooHigh, "comisionBps")).toBe(1);

    const negative = base();
    negative.comisionBps = -1;
    expect(errorsFor(negative, "comisionBps")).toBe(1);
  });

  it("rejects fewer than three members", () => {
    const values = base();
    values.socios = 2;
    expect(errorsFor(values, "socios")).toBe(1);
  });

  it("rejects a date that does not parse", () => {
    const values = base();
    values.fechaInicio = "31/02/2026";
    expect(errorsFor(values, "fechaInicio")).toBe(1);

    values.fechaInicio = "2026-02-31";
    expect(errorsFor(values, "fechaInicio")).toBe(1);
  });

  it("rejects a percentage outside 0..100", () => {
    const values = base();
    values.tasaInteresMensual = 10_001;
    expect(errorsFor(values, "tasaInteresMensual")).toBe(1);
  });

  it("rejects a missing field, an unknown option and a non-boolean", () => {
    const missing = base() as Record<string, unknown>;
    delete missing.diasDeGracia;
    expect(errorsFor(missing as Reglamento, "diasDeGracia")).toBe(1);

    const option = base();
    // The schema says which options exist; a stored value outside them is not
    // renderable, so it is an error rather than a silently ignored key.
    (option as Record<string, unknown>).frecuencia = "diaria";
    expect(errorsFor(option, "frecuencia")).toBe(1);

    const boolean = base();
    (boolean as Record<string, unknown>).prestamosHabilitados = "sí";
    expect(errorsFor(boolean, "prestamosHabilitados")).toBe(1);
  });

  it("makes an error un-saveable", () => {
    const values = base();
    values.socios = 1;
    expect(isSaveable(validateReglamento(values))).toBe(false);
  });
});

describe("warnings: legal or prudential, never blocking", () => {
  it("warns about more than 20 members (mass fundraising)", () => {
    const values = base();
    values.socios = 25;
    const result = validateReglamento(values);
    expect(result.errors).toEqual([]);
    expect(warningsFor(values, "socios")).toBe(1);
    expect(result.warnings[0]?.message.toLowerCase()).toContain("captación");
    expect(isSaveable(result)).toBe(true);
  });

  it("warns when the interest rate is above the user-declared usury rate", () => {
    const values = base();
    values.prestamosHabilitados = true;
    values.tasaInteresMensual = 300; // 3.00%
    values.tasaUsuraReferencia = 200; // 2.00%
    const result = validateReglamento(values);
    expect(result.errors).toEqual([]);
    expect(warningsFor(values, "tasaInteresMensual")).toBe(1);
    expect(result.warnings[0]?.message.toLowerCase()).toContain("usura");
    expect(isSaveable(result)).toBe(true);
  });

  it("asks for the usury rate instead of inventing it", () => {
    const values = base();
    values.prestamosHabilitados = true;
    values.tasaInteresMensual = 200;
    values.tasaUsuraReferencia = 0;
    const result = validateReglamento(values);
    expect(result.errors).toEqual([]);
    expect(warningsFor(values, "tasaUsuraReferencia")).toBe(1);
  });

  it("warns when the late fine is larger than the contribution", () => {
    const values = base();
    values.multaPorDia = Number(values.cuota) + 1;
    const result = validateReglamento(values);
    expect(result.errors).toEqual([]);
    expect(warningsFor(values, "multaPorDia")).toBe(1);
    expect(isSaveable(result)).toBe(true);
  });

  it("warns when a fixed fine and a percentage fine are both set", () => {
    const values = base();
    values.multaPorDia = 100_000;
    values.multaPorcentajeCuota = 500;
    expect(validateReglamento(values).errors).toEqual([]);
    expect(warningsFor(values, "multaPorcentajeCuota")).toBe(1);
  });

  it("warns when the liquidation date is before the start", () => {
    const values = base();
    values.fechaCierre = "2025-01-01";
    const result = validateReglamento(values);
    expect(result.errors).toEqual([]);
    expect(warningsFor(values, "fechaCierre")).toBe(1);
    expect(isSaveable(result)).toBe(true);
  });

  it("warns that the savings modality is not on the contract", () => {
    const values = base();
    values.modalidad = "ahorro_devolucion";
    expect(validateReglamento(values).errors).toEqual([]);
    expect(warningsFor(values, "modalidad")).toBe(1);
  });

  it("warns that a public raffle may need a Coljuegos permit", () => {
    const values = base();
    values.recaudoExtraPublico = true;
    expect(validateReglamento(values).errors).toEqual([]);
    expect(warningsFor(values, "recaudoExtraPublico")).toBe(1);
    expect(validateReglamento(values).warnings[0]?.message).toContain("Coljuegos");
  });

  it("warns about more than a month of grace days", () => {
    const values = base();
    values.diasDeGracia = 45;
    expect(validateReglamento(values).errors).toEqual([]);
    expect(warningsFor(values, "diasDeGracia")).toBe(1);
  });

  it("does not warn about usury on a rulebook with no interest at all", () => {
    const values = base();
    values.prestamosHabilitados = true;
    values.tasaInteresMensual = 0;
    values.tasaUsuraReferencia = 0;
    expect(validateReglamento(values).warnings).toEqual([]);
  });
});

describe("persistence", () => {
  it("keys the rulebook by the seed, and by a single key without one", () => {
    expect(storageKey("abc#0")).not.toBe(storageKey(null));
    expect(storageKey("")).toBe(storageKey(null));
  });

  it("round trips through localStorage per seed", () => {
    const storage = memoryStorage();
    const values = base();
    values.socios = 12;
    saveReglamento("seed#0", values, storage);
    const loaded = loadReglamento("seed#0", storage);
    expect(loaded.reglamento).toEqual(values);
    expect(loaded.problem).toBeNull();
    // A different seed does not see it.
    expect(loadReglamento("other#1", storage).reglamento).toEqual(defaultReglamento());
  });

  it("falls back to the single key when no seed is set", () => {
    const storage = memoryStorage();
    const values = base();
    values.socios = 9;
    saveReglamento(null, values, storage);
    expect(loadReglamento(null, storage).reglamento).toEqual(values);
  });

  it("returns defaults plus a readable problem for a corrupt stored value", () => {
    const storage = memoryStorage({ [storageKey("seed#0")]: "{not json" });
    const loaded = loadReglamento("seed#0", storage);
    expect(loaded.reglamento).toEqual(defaultReglamento());
    expect(loaded.problem).toContain("JSON");
  });
});

describe("export and import", () => {
  it("round trips every field through JSON", () => {
    const values = base();
    values.socios = 7;
    values.cuota = 25_000_000;
    values.frecuencia = "semanal";
    values.modalidad = "ahorro_devolucion";
    values.comisionBps = 500;
    values.permiteAportesExtraordinarios = true;
    values.recaudoExtraPublico = true;
    values.multaPorDia = 1_000_000;
    values.multaPorcentajeCuota = 250;
    values.diasDeGracia = 5;
    values.prestamosHabilitados = true;
    values.limitePrestamo = "doble_ahorro";
    values.limiteFijo = 5_000_000;
    values.tasaInteresMensual = 150;
    values.tasaUsuraReferencia = 300;
    values.prestamosAExternosConFiador = true;
    values.plazoMeses = 12;
    values.fechaInicio = "2026-03-01";
    values.fechaCierre = "2026-11-30";
    values.repartoUtilidades = "proporcional_ahorro";
    values.permiteRetiroAnticipado = false;
    values.quienApruebaPrestamos = "asamblea";
    values.revisorActivo = true;

    const parsed = parseReglamento(serializeReglamento(values));
    expect(parsed.rejected).toEqual([]);
    expect(parsed.reglamento).toEqual(values);
  });

  it("rejects malformed JSON with a readable message", () => {
    expect(() => parseReglamento("{not json")).toThrow(/JSON/i);
    expect(() => parseReglamento("[]")).toThrow(/reglamento/i);
    expect(() => parseReglamento('{"format":"otra-cosa","version":1}')).toThrow(/formato/i);
  });

  it("reports every field it rejected instead of dropping it silently", () => {
    const values = base();
    values.socios = 8;
    const document = JSON.parse(serializeReglamento(values)) as Record<string, unknown>;
    const body = document.reglamento as Record<string, unknown>;
    body.cuota = -5;
    body.inventado = 42;
    body.frecuencia = "diaria";

    const parsed = parseReglamento(JSON.stringify(document));
    const rejectedIds = parsed.rejected.map((entry) => entry.fieldId).sort();
    expect(rejectedIds).toEqual(["cuota", "frecuencia", "inventado"]);
    for (const entry of parsed.rejected) expect(entry.reason.trim()).not.toBe("");
    // Accepted values survive; rejected ones fall back to their default.
    expect(parsed.reglamento.socios).toBe(8);
    expect(parsed.reglamento.cuota).toBe(defaultReglamento().cuota);
    expect(parsed.reglamento.frecuencia).toBe(defaultReglamento().frecuencia);
  });

  it("fills absent fields with defaults and says so", () => {
    const document = {
      format: "natillera-reglamento",
      version: 1,
      reglamento: { socios: 6 },
    };
    const parsed = parseReglamento(JSON.stringify(document));
    expect(parsed.reglamento.socios).toBe(6);
    expect(parsed.reglamento.cuota).toBe(defaultReglamento().cuota);
    expect(parsed.rejected).toEqual([]);
    expect(parsed.missing.length).toBe(REGLAMENTO_FIELDS.length - 1);
  });
});

describe("display", () => {
  it("formats amounts in ADA, rates as percentages and flags as words", () => {
    const values = base();
    expect(formatFieldValue("cuota", values.cuota)).toBe("10.00 ADA");
    expect(formatFieldValue("comisionBps", 250)).toBe("2.50%");
    expect(formatFieldValue("prestamosHabilitados", true)).toBe("Sí");
    expect(formatFieldValue("prestamosHabilitados", false)).toBe("No");
    expect(formatFieldValue("frecuencia", "quincenal")).toBe("Quincenal");
  });

  it("gives an editable form without the unit, for the inputs", () => {
    expect(formatFieldInput("cuota", 25_000_000)).toBe("25.00");
    expect(formatFieldInput("comisionBps", 250)).toBe("2.50");
    expect(formatFieldInput("comisionBps", 200)).toBe("2");
  });
});
