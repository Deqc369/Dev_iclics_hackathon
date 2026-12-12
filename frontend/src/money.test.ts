// The bridge between the unit the family thinks in (Colombian pesos) and the
// unit the chain stores (lovelace). The conversion rate is never a constant in
// this module: it is always an argument, because the rate moves and a hidden
// rate would be a number the user cannot see or correct.

import { describe, expect, it } from "vitest";

import {
  RATE_STORAGE_KEY,
  copToLovelace,
  formatCop,
  loadRate,
  lovelaceToCop,
  parseCop,
  parseRate,
  saveRate,
  type RateStorage,
} from "./money";

function memoryStorage(seed: Record<string, string> = {}): RateStorage & {
  data: Record<string, string>;
} {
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

describe("pesos as the family writes them", () => {
  it("shows thousands with dots, the Colombian way", () => {
    expect(formatCop(0n)).toBe("0");
    expect(formatCop(1n)).toBe("1");
    expect(formatCop(45000n)).toBe("45.000");
    expect(formatCop(1_234_567n)).toBe("1.234.567");
    expect(formatCop(-45000n)).toBe("-45.000");
  });

  it("reads back what it shows, and what a person types", () => {
    expect(parseCop("45.000")).toBe(45000n);
    expect(parseCop("1.234.567")).toBe(1_234_567n);
    expect(parseCop("45 000")).toBe(45000n);
    expect(parseCop("$ 45.000")).toBe(45000n);
    expect(parseCop(" 45000 ")).toBe(45000n);
    expect(parseCop("")).toBe(0n);
  });

  it("refuses cents instead of silently rounding them away", () => {
    expect(() => parseCop("45.000,50")).toThrow(/decimales/);
    expect(() => parseCop("45.000.50")).toThrow(/decimales/);
    expect(() => parseCop("cuarenta mil")).toThrow(/pesos/);
  });
});

describe("converting to lovelace", () => {
  it("uses the rate the caller passes, and nothing else", () => {
    // 4.500 pesos per ADA: 450.000 pesos is 100 ADA.
    expect(copToLovelace(450000n, 4500n)).toBe(100_000_000n);
    // 1 peso per ADA: 1 peso is 1 ADA worth of lovelace.
    expect(copToLovelace(1n, 1n)).toBe(1_000_000n);
    expect(copToLovelace(0n, 4500n)).toBe(0n);
  });

  it("rounds down, so it never promises more ADA than the pesos buy", () => {
    // 4.499 pesos at 4.500 pesos per ADA is 0,9997 ADA -> 999_777 lovelace.
    expect(copToLovelace(4499n, 4500n)).toBe(999_777n);
  });

  it("returns an integer number of lovelace for every rate", () => {
    for (const rate of [1n, 7n, 3999n, 4500n, 12_345n]) {
      const lovelace = copToLovelace(123_456n, rate);
      expect(Number.isInteger(Number(lovelace))).toBe(true);
    }
  });

  it("refuses to convert without a rate", () => {
    expect(() => copToLovelace(45000n, 0n)).toThrow(/tasa/i);
    expect(() => copToLovelace(45000n, -1n)).toThrow(/tasa/i);
  });

  it("converts back, so a stored value can be shown in pesos", () => {
    expect(lovelaceToCop(100_000_000n, 4500n)).toBe(450000n);
    expect(lovelaceToCop(0n, 4500n)).toBe(0n);
    expect(() => lovelaceToCop(1n, 0n)).toThrow(/tasa/i);
  });
});

describe("the rate itself", () => {
  it("is a positive whole number of pesos per ADA", () => {
    expect(parseRate("4.500")).toBe(4500n);
    expect(parseRate("4500")).toBe(4500n);
    expect(() => parseRate("")).toThrow(/tasa/i);
    expect(() => parseRate("0")).toThrow(/tasa/i);
    expect(() => parseRate("4.500,5")).toThrow(/tasa/i);
  });

  it("round trips through the browser", () => {
    const storage = memoryStorage();
    saveRate(4500n, storage);
    expect(loadRate(storage)).toBe(4500n);
    expect(storage.data[RATE_STORAGE_KEY]).toBe("4500");
  });

  it("does not invent a rate when none was saved", () => {
    expect(loadRate(memoryStorage())).toBeNull();
    expect(loadRate(memoryStorage({ [RATE_STORAGE_KEY]: "no-es-un-numero" }))).toBeNull();
    expect(loadRate(memoryStorage({ [RATE_STORAGE_KEY]: "0" }))).toBeNull();
  });

  it("forgets a rate that is cleared", () => {
    const storage = memoryStorage();
    saveRate(4500n, storage);
    saveRate(null, storage);
    expect(loadRate(storage)).toBeNull();
  });
});
