// Human formatting for the numbers the protocol stores. Amounts are lovelace
// (bigint) everywhere inside the contract; they are only turned into ADA here,
// at the edge, so nothing in the UI can lose precision on the way.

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
export function parseAda(text: string): bigint {
  const cleaned = text.trim().replace(/,/g, "");
  if (cleaned === "") throw new Error("Enter the contribution in ADA, e.g. 10.");
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) {
    throw new Error(
      `"${text.trim()}" is not an ADA amount. Use digits with at most 6 decimals, e.g. 10 or 2.5.`,
    );
  }
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return BigInt(whole) * LOVELACE_PER_ADA + BigInt(fraction.padEnd(6, "0"));
}

/** Percentage text (`"2.5"`) → basis points, exactly. */
export function parsePercentToBps(text: string): bigint {
  const cleaned = text.trim();
  if (cleaned === "") return 0n;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
    throw new Error(
      `"${cleaned}" is not a percentage. Use digits with at most 2 decimals, e.g. 0 or 2.5.`,
    );
  }
  const [whole = "0", fraction = ""] = cleaned.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

const KEY_HASH = /^[0-9a-f]{56}$/;

/**
 * A comma/newline/space separated list of verification key hashes, normalized to
 * lowercase hex. Names the offending entry instead of dropping it.
 */
export function parseKeyList(text: string, what: string): string[] {
  const entries = text
    .split(/[\s,;]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => entry.toLowerCase());
  const invalid = entries.find((entry) => !KEY_HASH.test(entry));
  if (invalid !== undefined) {
    throw new Error(
      `${what}: "${invalid}" is not a verification key hash. ` +
        "Each one is 56 hex characters (28 bytes), without a prefix.",
    );
  }
  return entries;
}

/** A `txHash#index` text → the seed reference the contract is parameterised by. */
export function parseSeedText(text: string): { txHash: string; outputIndex: number } {
  const cleaned = text.trim().replace(/^#/, "");
  const match = /^([0-9a-fA-F]{64})(?:[#:\s]\s*(\d{1,6}))?$/.exec(cleaned);
  if (match === null) {
    throw new Error(
      `"${text.trim()}" is not a seed UTxO reference. Use the transaction hash and ` +
        "the output index as <64 hex characters>#<index>, e.g. 3f2a…c1#0.",
    );
  }
  const [, txHash = "", index] = match;
  const outputIndex = index === undefined ? 0 : Number(index);
  if (!Number.isSafeInteger(outputIndex) || outputIndex < 0) {
    throw new Error(`"${index}" is not a valid output index for the seed UTxO.`);
  }
  return { txHash: txHash.toLowerCase(), outputIndex };
}

/** A thrown value as the sentence to show a person. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return JSON.stringify(error);
}
