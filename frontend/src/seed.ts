// Where the app remembers which natillera it is looking at.
//
// A natillera's identity is its seed UTxO, and until now it only came from
// `VITE_NATILLERA_SEED`: create one in this browser and the page could not read
// what it had just made. The seed of a created natillera is therefore persisted
// here, keyed by network — a preview seed means nothing on preprod, and mixing
// them would address the wrong chain.
//
// One storage key holds a small JSON object (`{"preprod": "ab…#0"}`), not one
// key per network: a single document is easier to inspect, and an unreadable
// one degrades to "no stored seed" instead of a page that cannot open.

import type { NetworkName } from "./config";

/** The storage key the created natillera's seed is remembered under. */
export const SEED_STORAGE_KEY = "natillera.seed.v1";

/** The browser storage surface this module needs (tests pass a fake). */
export type SeedStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

function defaultStorage(): SeedStorage | null {
  const store = (globalThis as { localStorage?: SeedStorage }).localStorage;
  return store ?? null;
}

/** The stored document as a plain map, or an empty map when it is unusable. */
function readDocument(storage: SeedStorage | null): Record<string, unknown> {
  if (storage === null) return {};
  let raw: string | null = null;
  try {
    raw = storage.getItem(SEED_STORAGE_KEY);
  } catch {
    return {};
  }
  if (raw === null || raw.trim() === "") return {};
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) return {};
  return document as Record<string, unknown>;
}

/** The seed this browser remembers for that network (`""` when it has none). */
export function loadStoredSeed(
  network: NetworkName,
  storage: SeedStorage | null = defaultStorage(),
): string {
  const document = readDocument(storage);
  const value = document[network];
  return typeof value === "string" ? value.trim() : "";
}

/** Remember the seed of a natillera for that network; blank seeds are ignored. */
export function saveSeed(
  network: NetworkName,
  seed: string,
  storage: SeedStorage | null = defaultStorage(),
): void {
  const trimmed = seed.trim();
  if (trimmed === "") return;
  if (storage === null) return;
  const document = { ...readDocument(storage), [network]: trimmed };
  try {
    storage.setItem(SEED_STORAGE_KEY, JSON.stringify(document));
  } catch {
    // A browser that refuses storage keeps the seed in the field for this visit.
  }
}

/**
 * The seed the field opens with. Precedence, in order:
 *
 * 1. the natillera created in this browser for this network (it is the newest
 *    fact — the family just made it);
 * 2. `VITE_NATILLERA_SEED`, the configured fallback;
 * 3. nothing, and the field waits for a paste.
 */
export function initialSeedText(
  network: NetworkName,
  configured: string,
  storage: SeedStorage | null = defaultStorage(),
): string {
  const stored = loadStoredSeed(network, storage);
  return stored !== "" ? stored : configured.trim();
}
