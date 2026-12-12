// The seed the page opens with: what was created in this browser wins over the
// configured fallback, and the stored document is one per network.

import { describe, expect, it } from "vitest";

import {
  SEED_STORAGE_KEY,
  initialSeedText,
  loadStoredSeed,
  saveSeed,
  type SeedStorage,
} from "./seed";

function memoryStorage(seed: Record<string, string> = {}): SeedStorage & {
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

const PREPROD_SEED = `${"a".repeat(64)}#0`;
const PREVIEW_SEED = `${"b".repeat(64)}#1`;

describe("the seed this browser remembers", () => {
  it("prefiere la natillera creada aquí al seed configurado", () => {
    const storage = memoryStorage();
    saveSeed("preprod", PREPROD_SEED, storage);
    expect(initialSeedText("preprod", PREVIEW_SEED, storage)).toBe(PREPROD_SEED);
  });

  it("cae al seed configurado cuando no hay ninguno guardado", () => {
    const storage = memoryStorage();
    expect(initialSeedText("preprod", PREVIEW_SEED, storage)).toBe(PREVIEW_SEED);
  });

  it("queda vacío cuando no hay seed guardado ni configurado", () => {
    expect(initialSeedText("preprod", "", memoryStorage())).toBe("");
  });

  it("guarda un seed por red", () => {
    const storage = memoryStorage();
    saveSeed("preprod", PREPROD_SEED, storage);
    expect(loadStoredSeed("preprod", storage)).toBe(PREPROD_SEED);
    expect(loadStoredSeed("preview", storage)).toBe("");
  });

  it("no borra el seed de la otra red al guardar", () => {
    const storage = memoryStorage();
    saveSeed("preprod", PREPROD_SEED, storage);
    saveSeed("preview", PREVIEW_SEED, storage);
    expect(loadStoredSeed("preprod", storage)).toBe(PREPROD_SEED);
    expect(loadStoredSeed("preview", storage)).toBe(PREVIEW_SEED);
  });

  it("ignora un documento corrupto y usa el respaldo", () => {
    const storage = memoryStorage({ [SEED_STORAGE_KEY]: "{no json" });
    expect(loadStoredSeed("preprod", storage)).toBe("");
    expect(initialSeedText("preprod", PREVIEW_SEED, storage)).toBe(PREVIEW_SEED);
  });

  it("ignora un seed vacío en vez de borrar el guardado", () => {
    const storage = memoryStorage();
    saveSeed("preprod", PREPROD_SEED, storage);
    saveSeed("preprod", "   ", storage);
    expect(loadStoredSeed("preprod", storage)).toBe(PREPROD_SEED);
  });
});
