// The dictionary is the contract that stops the app drifting back into half
// translation: both languages have exactly the same keys and no empty value.

import { describe, expect, it } from "vitest";

import {
  DEFAULT_LANG,
  DICTIONARY,
  LANGS,
  LANG_STORAGE_KEY,
  contractText,
  loadLang,
  saveLang,
  translate,
} from "./i18n";
import { REGLAMENTO_FIELDS, type FieldSpec } from "./reglamento";

describe("the dictionary", () => {
  it("has exactly the same keys in both languages", () => {
    const es = Object.keys(DICTIONARY.es).sort();
    const en = Object.keys(DICTIONARY.en).sort();
    expect(en).toEqual(es);
    expect(es.length).toBeGreaterThan(200);
  });

  it("has no empty value in either language", () => {
    for (const lang of LANGS) {
      for (const value of Object.values(DICTIONARY[lang])) {
        expect(value.trim()).not.toBe("");
      }
    }
  });

  it("defaults to Spanish", () => {
    expect(DEFAULT_LANG).toBe("es");
    expect(LANGS[0]).toBe("es");
    expect(translate("es", "app.title")).toBe("Natillera");
    expect(translate("en", "wallet.connect")).toBe("Connect wallet");
  });

  it("names a dictionary key for every rulebook label, help, unit and option", () => {
    const keys = new Set(Object.keys(DICTIONARY.es));
    for (const field of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
      expect(keys.has(field.label)).toBe(true);
      expect(keys.has(field.help)).toBe(true);
      if (field.unit !== undefined) expect(keys.has(field.unit)).toBe(true);
      for (const option of field.options ?? []) {
        expect(keys.has(option.label)).toBe(true);
      }
    }
  });

  it("interpolates named parameters and leaves unknown ones visible", () => {
    expect(translate("es", "actions.contribute", { amount: "10.00 ADA" })).toBe(
      "Aportar 10.00 ADA",
    );
    expect(translate("es", "app.title", { unused: "x" })).toBe("Natillera");
  });

  it("labels a contract sentence instead of translating it", () => {
    const library = "It is not this member's turn.";
    expect(contractText("es", library)).toContain("Del contrato:");
    expect(contractText("en", library)).toContain("From the contract:");
    // The library sentence itself is untouched: the contract speaks English.
    expect(contractText("es", library)).toContain(library);
    expect(contractText("en", library)).toContain(library);
  });
});

describe("the stored language", () => {
  function memory(initial: Record<string, string> = {}) {
    const data = { ...initial };
    return {
      data,
      getItem: (key: string) => data[key] ?? null,
      setItem: (key: string, value: string) => {
        data[key] = value;
      },
    };
  }

  it("remembers the choice under one key", () => {
    const storage = memory();
    saveLang("en", storage);
    expect(storage.data[LANG_STORAGE_KEY]).toBe("en");
    expect(loadLang(storage)).toBe("en");
  });

  it("falls back to Spanish for an unknown or unreadable value", () => {
    expect(loadLang(memory({ [LANG_STORAGE_KEY]: "fr" }))).toBe("es");
    expect(loadLang(null)).toBe("es");
  });
});
