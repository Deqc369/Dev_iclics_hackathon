// The action log is append-only: entries are added, never rewritten.

import { describe, expect, it } from "vitest";

import {
  AUDIT_STORAGE_KEY,
  appendAudit,
  loadAudit,
  serializeAudit,
  type AuditStorage,
} from "./audit";

function memory(): AuditStorage & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
  };
}

const WHEN = new Date("2026-12-12T10:00:00.000Z");

describe("the audit log", () => {
  it("adds entries at the end, in the order they happened", () => {
    const storage = memory();
    appendAudit(
      { actor: "a".repeat(56), action: "create", detail: "seed a#0", reason: "created" },
      storage,
      () => WHEN,
    );
    const after = appendAudit(
      { actor: "", action: "contribute", detail: "round 1", reason: "" },
      storage,
      () => WHEN,
    );
    expect(after).toHaveLength(2);
    expect(after[0]?.action).toBe("create");
    expect(after[1]?.action).toBe("contribute");
    expect(after[0]?.at).toBe(WHEN.toISOString());
    expect(after[0]?.actor).toBe("a".repeat(56));
    // Two entries made at the same instant are still two distinct rows.
    expect(after[0]?.id).not.toBe(after[1]?.id);
  });

  it("keeps what was already written when a new entry is added", () => {
    const storage = memory();
    appendAudit({ actor: "", action: "seedLoad", detail: "seed a#0", reason: "" }, storage, () => WHEN);
    const first = loadAudit(storage);
    appendAudit({ actor: "", action: "close", detail: "round 4", reason: "" }, storage, () => WHEN);
    const second = loadAudit(storage);
    expect(second.slice(0, first.length)).toEqual(first);
    expect(second).toHaveLength(first.length + 1);
  });

  it("round trips through the exported JSON", () => {
    const storage = memory();
    appendAudit({ actor: "", action: "reorder", detail: "order", reason: "approved" }, storage, () => WHEN);
    const entries = loadAudit(storage);
    const parsed = JSON.parse(serializeAudit(entries)) as { entries: unknown[] };
    expect(parsed.entries).toEqual(entries);
  });

  it("survives a corrupt document by returning nothing", () => {
    const storage = memory();
    storage.setItem(AUDIT_STORAGE_KEY, "{not json");
    expect(loadAudit(storage)).toEqual([]);
  });

  it("returns the new entry even when the browser has no storage", () => {
    const entries = appendAudit(
      { actor: "", action: "share", detail: "3 members", reason: "" },
      null,
      () => WHEN,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.action).toBe("share");
  });
});
