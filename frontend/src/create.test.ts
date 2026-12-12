// The create decision: a notice and a stored seed only when the transaction was
// signed, the submit returned a hash, and the natillera is readable at the seed
// that was used. Every other ending must fail loudly and leave the seed alone.

import { describe, expect, it } from "vitest";

import type { ReadOutcome, SeedRef } from "./chain";
import { CREATE_MESSAGES, createNatillera, type CreateTx } from "./create";
import { errorMessage } from "./format";

const SEED_TEXT = `${"a".repeat(64)}#1`;
const SEED: SeedRef = { txHash: "a".repeat(64), outputIndex: 1 };
const TX_HASH = "b".repeat(64);
const KEY_HASH = "c".repeat(56);

const MISSING = { kind: "missing" as const, message: "No hay ninguna natillera con ese seed UTxO." };

const LOADED: ReadOutcome = {
  kind: "loaded",
  loaded: {
    state: {
      organizer: KEY_HASH,
      members: [KEY_HASH],
      order: [KEY_HASH],
      contribution: 10_000_000n,
      commissionBps: 0n,
      round: 1n,
      collected: [],
      contributed: [],
    },
    lovelace: 5_000_000n,
  },
};

/** The sentence a failing create throws, so a test can name it. */
async function failure(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return errorMessage(error);
  }
  throw new Error("the create was expected to fail, and it reported success");
}

type Recorded = {
  signed: number;
  submitted: number;
  builtSeeds: SeedRef[];
  remembered: string[];
};

/** A stub transaction: the four things the flow reads, and nothing else. */
function stubTx(
  recorded: Recorded,
  overrides: {
    txHash?: string;
    signedTx?: string | undefined;
    sign?: () => Promise<unknown>;
    submit?: () => Promise<unknown>;
  } = {},
): CreateTx {
  return {
    txHash: overrides.txHash ?? TX_HASH,
    signedTx: "signedTx" in overrides ? overrides.signedTx : "signed-cbor",
    sign: async () => {
      recorded.signed += 1;
      return overrides.sign === undefined ? undefined : overrides.sign();
    },
    submit: async () => {
      recorded.submitted += 1;
      return overrides.submit === undefined ? undefined : overrides.submit();
    },
  };
}

function flow(
  recorded: Recorded,
  overrides: {
    seedText?: string;
    keyHash?: string | null;
    holdsSeed?: boolean;
    tx?: CreateTx;
    readBack?: ReadOutcome;
  } = {},
) {
  return {
    seedText: overrides.seedText ?? SEED_TEXT,
    keyHash: overrides.keyHash === undefined ? KEY_HASH : overrides.keyHash,
    seedIsInWallet: async (seed: SeedRef): Promise<boolean> => {
      // The flow must ask about the seed it parsed, not the field text.
      if (seed.txHash !== SEED.txHash || seed.outputIndex !== SEED.outputIndex) return false;
      return overrides.holdsSeed ?? true;
    },
    build: async (seed: SeedRef): Promise<CreateTx> => {
      recorded.builtSeeds.push(seed);
      return overrides.tx ?? stubTx(recorded);
    },
    readBack: async (): Promise<ReadOutcome> => overrides.readBack ?? LOADED,
    rememberSeed: (seedText: string): void => {
      recorded.remembered.push(seedText);
    },
  };
}

function fresh(): Recorded {
  return { signed: 0, submitted: 0, builtSeeds: [], remembered: [] };
}

describe("the create flow reports a natillera only when there is one", () => {
  it("avisa y guarda el seed cuando el envío devuelve un hash y el estado se lee", async () => {
    const recorded = fresh();
    const notice = await createNatillera(flow(recorded));

    expect(recorded.signed).toBe(1);
    expect(recorded.submitted).toBe(1);
    expect(recorded.builtSeeds).toEqual([SEED]);
    // The seed saved is the one the transaction was built from.
    expect(recorded.remembered).toEqual([SEED_TEXT]);
    expect(notice).toBe(CREATE_MESSAGES.created(TX_HASH));
    expect(notice).toContain(TX_HASH);
  });

  it("no avisa nada ni guarda el seed cuando el envío es rechazado", async () => {
    const recorded = fresh();
    const message = await failure(() =>
      createNatillera(
        flow(recorded, {
          tx: stubTx(recorded, {
            submit: async () => {
              throw new Error("the ledger refused the transaction");
            },
          }),
        }),
      ),
    );

    expect(message).toContain("the ledger refused the transaction");
    expect(recorded.remembered).toEqual([]);
    expect(recorded.builtSeeds).toHaveLength(1);
  });

  it("no avisa nada cuando el envío no devuelve el hash de la transacción", async () => {
    const recorded = fresh();
    const message = await failure(() =>
      createNatillera(flow(recorded, { tx: stubTx(recorded, { txHash: "" }) })),
    );

    expect(message).toBe(CREATE_MESSAGES.noHash);
    expect(recorded.remembered).toEqual([]);
    expect(recorded.submitted).toBe(1);
  });

  it("no avisa nada cuando la transacción quedó sin firmar, y no la envía", async () => {
    const recorded = fresh();
    const message = await failure(() =>
      createNatillera(flow(recorded, { tx: stubTx(recorded, { signedTx: undefined }) })),
    );

    expect(message).toBe(CREATE_MESSAGES.unsigned);
    expect(recorded.submitted).toBe(0);
    expect(recorded.remembered).toEqual([]);
  });

  it("no avisa nada cuando la natillera no se puede leer después del envío", async () => {
    const recorded = fresh();
    const message = await failure(() =>
      createNatillera(
        flow(recorded, { readBack: MISSING }),
      ),
    );

    expect(message).toContain(TX_HASH);
    expect(message).toContain(SEED_TEXT);
    expect(message).toContain(MISSING.message);
    expect(recorded.remembered).toEqual([]);
  });

  it("no avisa nada cuando el proveedor falla al leer el estado", async () => {
    const recorded = fresh();
    const providerError = "No pudimos leer la cadena, así que no sabemos cómo va esta natillera.";
    const message = await failure(() =>
      createNatillera(flow(recorded, { readBack: { kind: "failed", message: providerError } })),
    );

    expect(message).toContain(providerError);
    expect(recorded.remembered).toEqual([]);
  });

  it("se niega antes de armar nada cuando el campo del seed está vacío", async () => {
    const recorded = fresh();
    const message = await failure(() => createNatillera(flow(recorded, { seedText: "   " })));

    expect(message).toBe(CREATE_MESSAGES.noSeed);
    expect(recorded.builtSeeds).toEqual([]);
    expect(recorded.signed).toBe(0);
  });

  it("se niega antes de armar nada cuando el seed no está en la billetera conectada", async () => {
    const recorded = fresh();
    const message = await failure(() => createNatillera(flow(recorded, { holdsSeed: false })));

    expect(message).toBe(CREATE_MESSAGES.foreignSeed(SEED_TEXT));
    expect(recorded.builtSeeds).toEqual([]);
  });

  it("se niega antes de armar nada cuando no hay billetera conectada", async () => {
    const recorded = fresh();
    const message = await failure(() => createNatillera(flow(recorded, { keyHash: null })));

    expect(message).toBe(CREATE_MESSAGES.noWallet);
    expect(recorded.builtSeeds).toEqual([]);
  });
});
