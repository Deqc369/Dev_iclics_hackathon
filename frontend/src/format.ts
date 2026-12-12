// Human formatting for the numbers the protocol stores. Amounts are lovelace
// (bigint) everywhere inside the contract; they are only turned into ADA here,
// at the edge, so nothing in the UI can lose precision on the way.
//
// Currency codes ("ADA") and hash literals are not translated; the sentences
// around them are, through the one dictionary (`i18n.ts`). Every function keeps
// Spanish as its default so the pure-module tests read exactly as before.

import { translate, type Lang } from "./i18n";

const LOVELACE_PER_ADA = 1_000_000n;

/** `12345678n` → `"12.35 ADA"`. Trims to at least two decimals. */
export function formatAda(lovelace: bigint): string {
  const negative = lovelace < 0n;
  const value = negative ? -lovelace : lovelace;
  const whole = value / LOVELACE_PER_ADA;
  const fraction = value % LOVELACE_PER_ADA;
  let decimals = fraction.toString().padStart(6, "0").replace(/0+$/, "");
  if (decimals.length < 2) decimals = decimals.padEnd(2, "0");
  const sign = negative ? "-" : "";
  return `${sign}${whole.toLocaleString("en-US")}.${decimals} ADA`;
}

/** `250n` basis points → `"2.50%"` (1 basis point is 0.01%). */
export function formatBps(basisPoints: bigint): string {
  const negative = basisPoints < 0n;
  const value = negative ? -basisPoints : basisPoints;
  const whole = value / 100n;
  const decimals = (value % 100n).toString().padStart(2, "0");
  return `${negative ? "-" : ""}${whole}.${decimals}%`;
}

/** `"abcd…123456"` — a key hash or address short enough for a table cell. */
export function shortKey(key: string, head = 8, tail = 6): string {
  if (key.length <= head + tail + 1) return key;
  return `${key.slice(0, head)}…${key.slice(-tail)}`;
}

/** ADA text (`"12.5"`) → lovelace, exactly. Rejects anything else. */
export function parseAda(text: string, lang: Lang = "es"): bigint {
  const cleaned = text.trim().replace(/,/g, "");
  if (cleaned === "") throw new Error(translate(lang, "format.ada.empty"));
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) {
    throw new Error(translate(lang, "format.ada.invalid", { text: text.trim() }));
  }
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return BigInt(whole) * LOVELACE_PER_ADA + BigInt(fraction.padEnd(6, "0"));
}

/** Percentage text (`"2.5"`) → basis points, exactly. */
export function parsePercentToBps(text: string, lang: Lang = "es"): bigint {
  const cleaned = text.trim();
  if (cleaned === "") return 0n;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(translate(lang, "format.percent.invalid", { text: cleaned }));
  }
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

const KEY_HASH = /^[0-9a-f]{56}$/;

/**
 * A comma/newline/space separated list of verification key hashes, normalized to
 * lowercase hex. Names the offending entry instead of dropping it.
 */
export function parseKeyList(text: string, what: string, lang: Lang = "es"): string[] {
  const entries = text
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => entry.toLowerCase());
  const invalid = entries.find((entry) => !KEY_HASH.test(entry));
  if (invalid !== undefined) {
    throw new Error(translate(lang, "format.keylist.invalid", { what, value: invalid }));
  }
  return entries;
}

/** A `txHash#index` text → the seed reference the contract is parameterised by. */
export function parseSeedText(
  text: string,
  lang: Lang = "es",
): { txHash: string; outputIndex: number } {
  const cleaned = text.trim().replace(/^#/, "");
  const match = /^([0-9a-fA-F]{64})(?:[#:\s]\s*(\d{1,6}))?$/.exec(cleaned);
  if (match === null) {
    throw new Error(translate(lang, "format.seed.invalid", { text: text.trim() }));
  }
  const [, txHash = "", index] = match;
  const outputIndex = index === undefined ? 0 : Number(index);
  if (!Number.isSafeInteger(outputIndex) || outputIndex < 0) {
    throw new Error(translate(lang, "format.seed.index", { index: index ?? "" }));
  }
  return { txHash: txHash.toLowerCase(), outputIndex };
}

/** A thrown value as the sentence to show a person. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return JSON.stringify(error);
}
