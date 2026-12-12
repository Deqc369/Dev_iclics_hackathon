// An append-only local log of what this browser did.
//
// The chain proves what happened to the money, but it does not say who clicked,
// for which reason, or with which roster. This module keeps that half: one entry
// per action, added at the end and never rewritten. It is a book, not a chain —
// the UI says so — because only this browser holds it and nothing verifies it.
//
// Append-only is enforced by construction: `appendAudit` reads the existing
// document, adds one entry and writes it back. There is no update or delete
// function, and no caller writes the storage key directly.

/** The actions worth an entry. Stable ids; the UI owns the words. */
export type AuditAction =
  | "rulebookSave"
  | "seedLoad"
  | "create"
  | "contribute"
  | "collect"
  | "reorder"
  | "close"
  | "share";

/** One line of the book: who, what, when and why. */
export type AuditEntry = {
  /** Unique per entry, so two actions in the same second are still two rows. */
  readonly id: string;
  /** ISO-8601 timestamp, the moment the action was decided. */
  readonly at: string;
  /** The payment key hash that acted, short or full; `""` when none was connected. */
  readonly actor: string;
  readonly action: AuditAction;
  /** What it was about: the seed, the round, the roster size. */
  readonly detail: string;
  /** Why it happened, or what the outcome was. Never empty. */
  readonly reason: string;
};

/** What a caller supplies; the id and the timestamp are added here. */
export type AuditInput = Omit<AuditEntry, "id" | "at">;

export const AUDIT_STORAGE_KEY = "natillera.audit.v1";

const FORMAT = "natillera-audit";
const FORMAT_VERSION = 1;

/** The browser storage surface this module needs (tests pass a fake). */
export type AuditStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function defaultStorage(): AuditStorage | null {
  const store = (globalThis as { localStorage?: AuditStorage }).localStorage;
  return store ?? null;
}

function isEntry(value: unknown): value is AuditEntry {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    typeof entry.at === "string" &&
    typeof entry.actor === "string" &&
    typeof entry.action === "string" &&
    typeof entry.detail === "string" &&
    typeof entry.reason === "string"
  );
}

/** The log, in the order it was written. A corrupt document is an empty log. */
export function loadAudit(storage: AuditStorage | null = defaultStorage()): AuditEntry[] {
  if (storage === null) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(AUDIT_STORAGE_KEY);
  } catch {
    return [];
  }
  if (raw === null || raw.trim() === "") return [];
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof document !== "object" || document === null) return [];
  const entries = (document as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) return [];
  return entries.filter(isEntry);
}

/** A process-local counter so two entries made in one millisecond stay distinct. */
let sequence = 0;

function nextId(): string {
  sequence += 1;
  const random = (globalThis as { crypto?: Crypto }).crypto;
  const suffix =
    random !== undefined && typeof random.randomUUID === "function"
      ? random.randomUUID()
      : `${String(Date.now())}-${String(sequence)}`;
  return `${String(Date.now())}-${suffix}`;
}

/**
 * Add one entry at the end and return the whole log. A browser with no storage
 * returns just the new entry: the action still happened this visit.
 */
export function appendAudit(
  input: AuditInput,
  storage: AuditStorage | null = defaultStorage(),
  now: () => Date = () => new Date(),
): AuditEntry[] {
  const entry: AuditEntry = {
    id: nextId(),
    at: now().toISOString(),
    actor: input.actor,
    action: input.action,
    detail: input.detail,
    reason: input.reason,
  };
  const existing = loadAudit(storage);
  const next = [...existing, entry];
  if (storage !== null) {
    try {
      storage.setItem(
        AUDIT_STORAGE_KEY,
        JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, entries: next }, null, 2),
      );
    } catch {
      // Storage refused: the entry lives for this visit only.
    }
  }
  return next;
}

/** The log as a portable JSON document, in the order it was written. */
export function serializeAudit(entries: readonly AuditEntry[]): string {
  return JSON.stringify(
    { format: FORMAT, version: FORMAT_VERSION, entries },
    null,
    2,
  );
}
