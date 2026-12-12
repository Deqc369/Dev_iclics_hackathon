// Bulk capture of the roster. The family already has the list in WhatsApp or in
// Excel, so this parser takes their paste, reports a problem per line and never
// drops a person silently.

import { describe, expect, it } from "vitest";

import {
  acceptedMembers,
  applyDrawnOrder,
  drawTurnOrder,
  loadMembers,
  memberKeyHash,
  membersStorageKey,
  membersWithKeys,
  parseMembers,
  saveMembers,
  validateMember,
  type Member,
  type MemberStorage,
} from "./members";

/** Two different 56-hex payment key hashes, as a paste would carry them. */
const KEY_ANA = "a".repeat(56);
const KEY_BETO = "b".repeat(56);
const KEY_CARO = "c".repeat(56);

describe("the key hash column", () => {
  it("accepts a 56-hex key as the fourth column", () => {
    const rows = parseMembers(`Ana, 12345678, 3001234567, ${KEY_ANA}`);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.problem).toBeNull();
    expect(rows[0]?.keyHash).toBe(KEY_ANA);
    expect(acceptedMembers(rows)[0]).toEqual({
      name: "Ana",
      cedula: "12345678",
      phone: "3001234567",
      keyHash: KEY_ANA,
    });
  });

  it("reports a fourth column that is not a key hash, and saves nothing", () => {
    const rows = parseMembers("Ana, 12345678, 3001234567, ana@correo.com");
    expect(rows[0]?.problem).toContain("llave");
    expect(rows[0]?.problem).toContain("56");
    expect(acceptedMembers(rows)).toHaveLength(0);
  });

  it("keeps a row with a name and no key as a socio del libro", () => {
    const rows = parseMembers("Ana, 12345678, 3001234567");
    expect(rows[0]?.problem).toBeNull();
    expect(rows[0]?.keyHash === undefined).toBe(true);
    expect(memberKeyHash(rows[0] ?? {})).toBe("");
    expect(acceptedMembers(rows)).toEqual([
      { name: "Ana", cedula: "12345678", phone: "3001234567" },
    ]);
  });

  it("counts only the members that can go on chain", () => {
    const members = [
      { name: "Ana", cedula: "", phone: "", keyHash: KEY_ANA },
      { name: "Beto", cedula: "", phone: "" },
      { name: "Caro", cedula: "", phone: "", keyHash: KEY_CARO },
    ];
    expect(membersWithKeys(members).map((member) => member.name)).toEqual(["Ana", "Caro"]);
    expect(memberKeyHash(members[0] ?? {})).toBe(KEY_ANA);
  });

  it("round trips the key through the stored roster", () => {
    const storage = memoryStorage();
    const members = [
      { name: "Ana", cedula: "", phone: "", keyHash: KEY_ANA },
      { name: "Beto", cedula: "", phone: "" },
    ];
    saveMembers("seed#0", members, storage);
    expect(loadMembers("seed#0", storage)).toEqual(members);
  });
});

describe("the turn draw", () => {
  const roster = (): Member[] => [
    { name: "Ana", cedula: "", phone: "", keyHash: KEY_ANA },
    { name: "Beto", cedula: "", phone: "" },
    { name: "Caro", cedula: "", phone: "", keyHash: KEY_CARO },
    { name: "Dani", cedula: "", phone: "", keyHash: KEY_BETO },
  ];

  it("draws a permutation of exactly the members with keys", () => {
    const drawn = drawTurnOrder(roster(), () => 0);
    expect(drawn).toHaveLength(3);
    expect(drawn.map((member) => member.name).sort()).toEqual(["Ana", "Caro", "Dani"]);
    expect(drawn.some((member) => member.name === "Beto")).toBe(false);
    expect(drawn.every((member) => memberKeyHash(member) !== "")).toBe(true);
  });

  it("stores the drawn order in the roster and leaves the keyless last", () => {
    const people = roster();
    const drawn = drawTurnOrder(people, () => 0);
    const stored = applyDrawnOrder(people, drawn);
    expect(stored).toHaveLength(4);
    expect(stored.slice(0, 3).map((member) => member.name)).toEqual(
      drawn.map((member) => member.name),
    );
    expect(stored[3]?.name).toBe("Beto");
    // The draw is a copy: the roster passed in is untouched.
    expect(people.map((member) => member.name)).toEqual(["Ana", "Beto", "Caro", "Dani"]);
  });

  it("is deterministic when the source of randomness is pinned", () => {
    const first = drawTurnOrder(roster(), () => 1);
    const second = drawTurnOrder(roster(), () => 1);
    expect(first.map((member) => member.name)).toEqual(second.map((member) => member.name));
    expect(first.map((member) => member.name).sort()).toEqual(["Ana", "Caro", "Dani"]);
  });
});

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
    // The fourth column is the key hash now, so "surplus" starts at the fifth.
    const rows = parseMembers(`Ana;12345678;3001234567;${KEY_ANA};ana@correo.com`);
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
