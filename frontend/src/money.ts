// Pesos in, lovelace out.
//
// A Colombian family budgets in pesos; the contract stores lovelace. This module
// is the only place that converts, and it never owns a rate: the rate is always
// an argument, because the rate moves every week and a rate baked in here would
// be a number the user cannot see, check or correct. The panel asks for it as an
// explicit input and stores it next to the draft.
//
// All the arithmetic is bigint. No float ever touches money.

import { formatAda } from "./format";

/** Lovelace in one ADA. The chain's own fixed unit, not a rate. */
export const LOVELACE_PER_ADA = 1_000_000n;

/** `1234567n` → `"1.234.567"`, the grouping a Colombian reads without thinking. */
export function formatCop(value: bigint): string {
  const negative = value < 0n;
  const digits = (negative ? -value : value).toString();
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return negative ? `-${grouped}` : grouped;
}

/**
 * The text a person typed, as a whole number of pesos.
 *
 * Accepts the three ways a peso amount arrives here: `45000`, `45.000` and
 * `45 000`, plus a leading `$`. An empty field is 0. Cents are refused with a
 * sentence instead of being rounded off behind the user's back.
 */
export function parseCop(text: string): bigint {
  const cleaned = text.replace(/\$/g, "").replace(/\s/g, "").trim();
  if (cleaned === "") return 0n;
  if (/^\d+$/.test(cleaned)) return BigInt(cleaned);
  if (/^\d{1,3}(\.\d{3})+$/.test(cleaned)) {
    return BigInt(cleaned.replace(/\./g, ""));
  }
  if (/[.,]/.test(cleaned)) {
    throw new Error(
      `"${text.trim()}" no sirve como monto en pesos: escriba pesos completos, sin decimales ` +
        "(por ejemplo 45.000).",
    );
  }
  throw new Error(
    `"${text.trim()}" no es un monto en pesos: escriba solo números, por ejemplo 45.000.`,
  );
}

/**
 * The rate a person typed: pesos per 1 ADA. It is deliberately *required* — 0
 * and an empty field are errors, because the app refuses to invent one.
 */
export function parseRate(text: string): bigint {
  let rate: bigint;
  try {
    rate = parseCop(text);
  } catch {
    throw new Error(
      "La tasa de cambio es cuántos pesos vale 1 ADA (por ejemplo 4.500). " +
        "Escríbala como un número entero de pesos.",
    );
  }
  if (rate <= 0n) {
    throw new Error(
      "La tasa de cambio es cuántos pesos vale 1 ADA (por ejemplo 4.500). " +
        "Escríbala: la app no la inventa.",
    );
  }
  return rate;
}

/** Pesos → lovelace, rounded **down**: never promises more ADA than the pesos buy. */
export function copToLovelace(cop: bigint, copPerAda: bigint): bigint {
  if (copPerAda <= 0n) {
    throw new Error(
      "No hay tasa de cambio: son los pesos por 1 ADA, y hace falta para pasar la cuota a ADA.",
    );
  }
  if (cop < 0n) throw new Error("Un monto en pesos no puede ser negativo.");
  return (cop * LOVELACE_PER_ADA) / copPerAda;
}

/** Lovelace → pesos, so a stored value can be shown in the unit they think in. */
export function lovelaceToCop(lovelace: bigint, copPerAda: bigint): bigint {
  if (copPerAda <= 0n) {
    throw new Error(
      "No hay tasa de cambio: son los pesos por 1 ADA, y hace falta para mostrar los montos en pesos.",
    );
  }
  return (lovelace * copPerAda) / LOVELACE_PER_ADA;
}

/** `450000n` at 4.500 pesos per ADA → `"450.000 pesos = 100.00 ADA"`. */
export function copWithAda(cop: bigint, copPerAda: bigint): string {
  const ada = formatAda(copToLovelace(cop, copPerAda));
  return `${formatCop(cop)} pesos = ${ada}`;
}

// --- Persistence ---------------------------------------------------------

/** Where the agreed rate lives. Not part of the rulebook: it changes monthly. */
export const RATE_STORAGE_KEY = "natillera.tasa-cambio.v1";

/** The browser storage surface this module needs (tests pass a fake). */
export type RateStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function defaultStorage(): RateStorage | null {
  const store = (globalThis as { localStorage?: RateStorage }).localStorage;
  return store ?? null;
}

/** The stored rate, or `null` when the family has not written one yet. */
export function loadRate(storage: RateStorage | null = defaultStorage()): bigint | null {
  if (storage === null) return null;
  let raw: string | null = null;
  try {
    raw = storage.getItem(RATE_STORAGE_KEY);
  } catch {
    return null;
  }
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const rate = BigInt(raw.trim());
  return rate > 0n ? rate : null;
}

/** Store the rate; `null` forgets it. Never throws into the page. */
export function saveRate(rate: bigint | null, storage: RateStorage | null = defaultStorage()): void {
  if (storage === null) return;
  try {
    if (rate === null) storage.removeItem(RATE_STORAGE_KEY);
    else storage.setItem(RATE_STORAGE_KEY, rate.toString());
  } catch {
    // A browser with storage disabled keeps the rate for this visit only.
  }
}
