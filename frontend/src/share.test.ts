// The share link: one family sends its rulebook and roster to another by
// WhatsApp. Loading validates exactly like the JSON importer.

import { describe, expect, it } from "vitest";

import { defaultReglamento, type Reglamento } from "./reglamento";
import { SHARE_PREFIX, parseShare, serializeShare, shareUrl } from "./share";

const KEY = "a".repeat(56);
const MEMBERS = [
  { name: "Ana Gómez", cedula: "12345678", phone: "3001234567", keyHash: KEY },
  { name: "Beto Ruiz", cedula: "", phone: "", keyHash: "" },
];

function withCuota(cuota: number): Reglamento {
  return { ...defaultReglamento(), cuota, socios: 8 };
}

describe("the share link", () => {
  it("serializes into a URL fragment, not a query string", () => {
    const fragment = serializeShare(withCuota(5_000_000), MEMBERS);
    expect(fragment.startsWith(SHARE_PREFIX)).toBe(true);
    expect(fragment).not.toContain("?");
    const url = shareUrl("https://example.org/app?x=1#old", withCuota(5_000_000), MEMBERS);
    expect(url.startsWith("https://example.org/app?x=1#natillera=")).toBe(true);
  });

  it("round trips the rulebook and the roster", () => {
    const fragment = serializeShare(withCuota(5_000_000), MEMBERS);
    const loaded = parseShare(fragment);
    expect(loaded.reglamento.cuota).toBe(5_000_000);
    expect(loaded.reglamento.socios).toBe(8);
    // A member with no key is stored without the field, not with an empty one.
    expect(loaded.members).toEqual([
      MEMBERS[0],
      { name: "Beto Ruiz", cedula: "", phone: "" },
    ]);
    expect(loaded.rejectedFields).toEqual([]);
    expect(loaded.rejectedRows).toEqual([]);
  });

  it("accepts a full URL, a bare fragment and the bare payload", () => {
    const fragment = serializeShare(withCuota(1_000_000), MEMBERS);
    const payload = fragment.slice(SHARE_PREFIX.length);
    for (const text of [`https://x.test/#natillera=${payload}`, fragment, payload]) {
      expect(parseShare(text).reglamento.cuota).toBe(1_000_000);
    }
  });

  it("reports every rulebook value it rejected instead of dropping it silently", () => {
    const fragment = serializeShare(
      { ...defaultReglamento(), cuota: -5, frecuencia: "cada_luna" as never },
      MEMBERS,
    );
    const loaded = parseShare(fragment);
    const ids = loaded.rejectedFields.map((entry) => entry.fieldId);
    expect(ids).toContain("cuota");
    expect(ids).toContain("frecuencia");
    // The rejected values fall back to the schema default, never to nothing.
    expect(loaded.reglamento.cuota).toBe(defaultReglamento().cuota);
  });

  it("reports a roster row it cannot accept, with its line", () => {
    const fragment = serializeShare(withCuota(1_000_000), [
      MEMBERS[0] as (typeof MEMBERS)[number],
      { name: "Mala", cedula: "abc", phone: "", keyHash: "" },
    ]);
    const loaded = parseShare(fragment);
    expect(loaded.members).toHaveLength(1);
    expect(loaded.rejectedRows).toHaveLength(1);
    expect(loaded.rejectedRows[0]?.line).toBe(2);
    expect(loaded.rejectedRows[0]?.reason).toContain("Mala");
  });

  it("refuses text that is not one of our links", () => {
    expect(() => parseShare("hola")).toThrow(/enlace|link/);
    expect(() => parseShare("")).toThrow(/enlace|link/);
  });

  it("speaks the active language", () => {
    expect(() => parseShare("hola", "en")).toThrow(/link/);
  });
});
