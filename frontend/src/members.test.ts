// Bulk capture of the roster. The family already has the list in WhatsApp or in
// Excel, so this parser takes their paste, reports a problem per line and never
// drops a person silently.

import { describe, expect, it } from "vitest";

import {
  acceptedMembers,
  loadMembers,
  membersStorageKey,
  parseMembers,
  saveMembers,
  validateMember,
  type MemberStorage,
} from "./members";

function memoryStorage(seed: Record<string, string> = {}): MemberStorage & {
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

describe("a pasted list", () => {
  it("accepts one name per line", () => {
    const rows = parseMembers("Ana\nBeto\n\n  Caro  \n");
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.name)).toEqual(["Ana", "Beto", "Caro"]);
    expect(rows.every((row) => row.problem === null)).toBe(true);
  });

  it("accepts the three columns separated by comma, semicolon or tab", () => {
    const rows = parseMembers(
      "Ana, 12345678, 3001234567\nBeto; 87654321; 3109876543\nCaro\t11223344\t3201112233",
    );
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      line: 1,
      raw: "Ana, 12345678, 3001234567",
      name: "Ana",
      cedula: "12345678",
      phone: "3001234567",
      problem: null,
    });
    expect(rows[1]?.cedula).toBe("87654321");
    expect(rows[2]?.phone).toBe("3201112233");
  });

  it("skips a header row pasted from a spreadsheet", () => {
    const rows = parseMembers("Nombre;Cédula;Teléfono\nAna;12345678;3001234567");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.name).toBe("Ana");
  });

  it("keeps the source line number so the problem points at their paste", () => {
    const rows = parseMembers("\n\nAna\n\nBeto\n");
    expect(rows.map((row) => row.line)).toEqual([3, 5]);
  });

  it("strips quotes and the $ of a copied amount-free list", () => {
    expect(parseMembers('"Ana";"12345678"')[0]?.name).toBe("Ana");
  });
});

describe("a line it cannot accept", () => {
  it("names the person and the fix, instead of dropping the row", () => {
    const rows = parseMembers("Ana;12;3001234567");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.problem).toContain("Ana");
    expect(rows[0]?.problem).toContain("cédula");
    expect(rows[0]?.problem).toContain("5");
  });

  it("reports an empty name", () => {
    const rows = parseMembers(";12345678;3001234567");
    expect(rows[0]?.problem).toContain("nombre");
  });

  it("reports a phone that is not a phone", () => {
    const rows = parseMembers("Ana;12345678;tel");
    expect(rows[0]?.problem).toContain("teléfono");
  });

  it("reports a repeated person once, on the second line", () => {
    const rows = parseMembers("Ana\nAna\nANA");
    expect(rows[0]?.problem).toBeNull();
    expect(rows[1]?.problem).toContain("repetido");
    expect(rows[2]?.problem).toContain("repetido");
  });

  it("reports extra columns rather than dropping the data", () => {
    const rows = parseMembers("Ana;12345678;3001234567;ana@correo.com");
    expect(rows[0]?.problem).toContain("columnas");
  });

  it("reports a name that is too long to be a name", () => {
    const rows = parseMembers("A".repeat(81));
    expect(rows[0]?.problem).toContain("80");
  });

  it("lets a row be re-checked after the user edits it", () => {
    expect(validateMember({ name: "Ana", cedula: "", phone: "" }, [])).toBeNull();
    expect(
      validateMember({ name: "Ana", cedula: "12345678", phone: "" }, []),
    ).toBeNull();
    expect(validateMember({ name: "Ana", cedula: "", phone: "" }, [{ name: "ana" }])).toContain(
      "repetido",
    );
  });
});

describe("what gets saved", () => {
  it("keeps only the rows without a problem", () => {
    const rows = parseMembers("Ana\nBeto;12;1\nCaro");
    const saved = acceptedMembers(rows);
    expect(saved.map((member) => member.name)).toEqual(["Ana", "Caro"]);
  });

  it("round trips per natillera seed", () => {
    const storage = memoryStorage();
    const members = [
      { name: "Ana", cedula: "12345678", phone: "3001234567" },
      { name: "Beto", cedula: "", phone: "" },
    ];
    saveMembers("seed#0", members, storage);
    expect(loadMembers("seed#0", storage)).toEqual(members);
    expect(loadMembers("other#1", storage)).toEqual([]);
    expect(membersStorageKey("seed#0")).not.toBe(membersStorageKey(null));
  });

  it("survives a corrupt document by returning an empty roster", () => {
    const storage = memoryStorage({ [membersStorageKey(null)]: "{not json" });
    expect(loadMembers(null, storage)).toEqual([]);
  });

  it("reads what an older hand-written roster looks like", () => {
    const storage = memoryStorage({
      [membersStorageKey(null)]: JSON.stringify(["Ana", "Beto"]),
    });
    expect(loadMembers(null, storage).map((member) => member.name)).toEqual(["Ana", "Beto"]);
  });
});
