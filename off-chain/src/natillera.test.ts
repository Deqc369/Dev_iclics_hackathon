import { describe, expect, it } from "vitest";

import { serializeData, deserializeDatum, type UTxO } from "@meshsdk/core";

import { bundledBlueprint, hasBundledBlueprint, type GiftCardProvider } from "./contract.js";
import type { SettingsDeployment } from "./settings.js";
import {
  aportarRedeemer,
  BASIS_POINTS,
  bondOf,
  burnStateTokenAction,
  bytesToHex,
  cancelarRedeemer,
  cerrarRedeemer,
  cobrarRedeemer,
  COMMITMENT_BYTES,
  commissionOf,
  commitmentsOf,
  computeOrder,
  deadlineOf,
  DEFAULT_ROUND_DURATION_MS,
  hexToBytes,
  MAX_COMMISSION_BPS,
  mintStateTokenAction,
  movedMembers,
  NATILLERA_FIELDS,
  NatilleraContract,
  type NatilleraState,
  natilleraFromPlutusData,
  natilleraToPlutusData,
  orderKey,
  payoutOf,
  randomCommitment,
  REDEEMER_INDEX,
  reordenarRedeemer,
  reorderSigners,
  resolveCreateParams,
  roundDurationOf,
  sha256,
  STATE_RENT_BUFFER,
  STATE_TOKEN_ACTION_INDEX,
  settingsReferencePart,
  STATE_TOKEN_NAME,
  STATE_TOKEN_NAME_HEX,
  validateCancel,
  validateClose,
  validateCollect,
  validateContribute,
  validateCreateParams,
  validateReorder,
} from "./natillera.js";

// Offline tests: no wallet, no network. They pin the encodings against the
// CIP-57 blueprint (the on-chain contract) and the rules that can be checked
// before a transaction is built. `hasBundledBlueprint()` is false only before
// the on-chain `just build` has written ../blueprint/plutus.json.
const bundled = hasBundledBlueprint();

const SEED = {
  txHash: "0000000000000000000000000000000000000000000000000000000000000000",
  outputIndex: 0,
};

const ORGANIZER = "01".repeat(28);
const ALICE = "02".repeat(28);
const BOB = "03".repeat(28);
const CAROL = "04".repeat(28);
const DAVE = "05".repeat(28);

// The commitments the on-chain tests use, byte for byte: `11`/`33`/`88` draw the
// roster order and `00`/`66`/`11` draw another one. See `c02` below.
const COMMIT_ALICE = "11".repeat(32);
const COMMIT_BOB = "33".repeat(32);
const COMMIT_CAROL = "88".repeat(32);
const COMMIT_ALT_ALICE = "00".repeat(32);
const COMMIT_ALT_BOB = "66".repeat(32);
const COMMIT_ALT_CAROL = "11".repeat(32);

const DEADLINE = 1_700_000_000_000n;
const ROUND_DURATION = 2_592_000_000n;
const BOND = 5_000_000n;

// Distinct values in every field, so a shifted or swapped field fails the
// round trip instead of matching by accident.
const STATE: NatilleraState = {
  organizer: ORGANIZER,
  members: [ALICE, BOB, CAROL],
  order: [CAROL, ALICE, BOB],
  contribution: 10_000_000n,
  commissionBps: 250n,
  round: 2n,
  collected: [CAROL],
  contributed: [ALICE, BOB],
  deadline: DEADLINE,
  roundDuration: ROUND_DURATION,
  commitments: [
    [ALICE, COMMIT_ALICE],
    [BOB, COMMIT_BOB],
    [CAROL, COMMIT_CAROL],
  ],
  bond: BOND,
};

type BlueprintSchema = {
  definitions?: Record<
    string,
    { anyOf?: { title?: string; index?: number; fields?: { title?: string }[] }[] }
  >;
};

function definition(name: string) {
  const definition = (bundledBlueprint as unknown as BlueprintSchema).definitions?.[name];
  if (definition === undefined) throw new Error(`Blueprint definition ${name} is missing`);
  return definition;
}

/** A provider whose only job is to answer with the UTxOs handed to it. */
function fakeProvider(utxos: UTxO[]): GiftCardProvider {
  return {
    fetchAddressUTxOs: async () => utxos,
    fetchUTxOs: async () => utxos,
  } as unknown as GiftCardProvider;
}

/**
 * A contract whose flows are refused before any build or wallet access.
 *
 * v3: it carries a Settings deployment, because the Settings script hash is a
 * validator parameter: without it the state address (and so the UTxO these
 * fixtures describe) would not exist. The "no Settings" case has its own test.
 */
const TEST_DEPLOYMENT: SettingsDeployment = {
  seedUtxo: { txHash: "ee".repeat(32), outputIndex: 0 },
  authKeyHash: ORGANIZER,
  applyDelay: 0,
};

function offlineContract(provider: GiftCardProvider = fakeProvider([])): NatilleraContract {
  return new NatilleraContract({
    provider,
    wallet: undefined as never,
    network: "preview",
    seed: SEED,
    settings: { deployment: TEST_DEPLOYMENT },
  });
}

/** The state UTxO a `create` would produce, as the indexer would report it. */
function stateUtxo(contract: NatilleraContract, state: NatilleraState, lovelace: bigint): UTxO {
  const { stateTokenUnit, stateAddress } = contract.getScripts();
  return {
    input: {
      txHash: "11".repeat(32),
      outputIndex: 0,
    },
    output: {
      address: stateAddress,
      amount: [
        { unit: "lovelace", quantity: lovelace.toString() },
        { unit: stateTokenUnit, quantity: "1" },
      ],
      plutusData: serializeData(natilleraToPlutusData(state), "JSON"),
    },
  };
}

/** The initial state a v2 `create` writes: no order, no commitments. */
const FRESH: NatilleraState = {
  organizer: ORGANIZER,
  members: [ALICE, BOB, CAROL],
  order: [],
  contribution: 10_000_000n,
  commissionBps: 0n,
  round: 1n,
  collected: [],
  contributed: [],
  deadline: DEADLINE,
  roundDuration: ROUND_DURATION,
  commitments: [],
  bond: BOND,
};

describe("natillera datum encoding", () => {
  it.runIf(bundled)("keeps the blueprint's field order", () => {
    const record = definition("natillera/Natillera").anyOf?.[0];
    expect(record?.index).toBe(0);
    expect(record?.fields?.map((field) => field.title)).toEqual([...NATILLERA_FIELDS]);
    expect(NATILLERA_FIELDS).toEqual([
      "organizer",
      "members",
      "order",
      "contribution",
      "commission_bps",
      "round",
      "collected",
      "contributed",
      "deadline",
      "round_duration",
      "commitments",
      "bond",
    ]);
  });

  it("encodes a Constr 0 with every field in place", () => {
    const data = natilleraToPlutusData(STATE);
    expect(data.constructor).toBe(0);
    expect(data.fields.length).toBe(12);
    expect(data.fields).toEqual([
      { bytes: ORGANIZER },
      { list: [{ bytes: ALICE }, { bytes: BOB }, { bytes: CAROL }] },
      { list: [{ bytes: CAROL }, { bytes: ALICE }, { bytes: BOB }] },
      { int: 10_000_000n },
      { int: 250n },
      { int: 2n },
      { list: [{ bytes: CAROL }] },
      { list: [{ bytes: ALICE }, { bytes: BOB }] },
      { int: DEADLINE },
      { int: ROUND_DURATION },
      {
        // Aiken tuples: two-element list data, as the blueprint's `Tuple` says.
        list: [
          { list: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }] },
          { list: [{ bytes: BOB }, { bytes: COMMIT_BOB }] },
          { list: [{ bytes: CAROL }, { bytes: COMMIT_CAROL }] },
        ],
      },
      { int: BOND },
    ]);
  });

  it("round trips through toPlutusData and fromPlutusData unchanged", () => {
    expect(natilleraFromPlutusData(natilleraToPlutusData(STATE))).toEqual(STATE);
  });

  it("round trips through CBOR, as the chain stores it", () => {
    const cbor = serializeData(natilleraToPlutusData(STATE), "JSON");
    expect(natilleraFromPlutusData(deserializeDatum(cbor))).toEqual(STATE);
  });

  it("round trips a fresh natillera: no order, no commitments, round 1", () => {
    expect(natilleraFromPlutusData(natilleraToPlutusData(FRESH))).toEqual(FRESH);
  });

  it("reads a v1-shaped literal as zero deadline, duration and bond", () => {
    // The v1 ABI had eight fields. Encoding one is still possible (the callers
    // that build such a literal keep compiling), and the validator rejects it on
    // every redeemer because `deadline` and `round_duration` must be positive.
    const legacy = { ...FRESH } as Partial<NatilleraState>;
    delete legacy.deadline;
    delete legacy.roundDuration;
    delete legacy.commitments;
    delete legacy.bond;
    const encoded = natilleraToPlutusData(legacy as NatilleraState);
    expect(encoded.fields[8]).toEqual({ int: 0n });
    expect(encoded.fields[9]).toEqual({ int: 0n });
    expect(encoded.fields[10]).toEqual({ list: [] });
    expect(encoded.fields[11]).toEqual({ int: 0n });
    expect(deadlineOf(legacy as NatilleraState)).toBe(0n);
    expect(roundDurationOf(legacy as NatilleraState)).toBe(0n);
    expect(commitmentsOf(legacy as NatilleraState)).toEqual([]);
    expect(bondOf(legacy as NatilleraState)).toBe(0n);
  });

  it("encodes the commitments as Aiken tuples, the shape Mesh and the blueprint accept", () => {
    // The failure this pins: an Aiken tuple is Plutus *list* data with two
    // elements (`{ "dataType": "list", "items": [...] }` in the blueprint), not
    // a `Constr 0` pair. Both encodings are valid Plutus data, so Mesh accepts
    // either one and a decoder that mirrors the encoder round-trips happily —
    // only the validator's decode of `List<(VerificationKeyHash, ByteArray)>`
    // distinguishes them. Here the oracle is the blueprint plus Mesh's own
    // encoder, never `natilleraFromPlutusData`.
    const tupleDefinition = (bundledBlueprint as unknown as BlueprintSchema).definitions?.[
      "Tuple<<aiken/crypto/VerificationKeyHash,ByteArray>>"
    ] as { dataType?: string } | undefined;
    expect(tupleDefinition?.dataType).toBe("list");

    // What Mesh itself produces for a pair written the blueprint's way.
    const pairAsList = serializeData(
      { list: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }] },
      "JSON",
    );
    // CBOR for a two-element indefinite-length list.
    expect(pairAsList.startsWith("9f")).toBe(true);

    const data = natilleraToPlutusData(STATE);
    const commitments = data.fields[10] as { list?: unknown[] };
    expect(commitments.list).toEqual([
      { list: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }] },
      { list: [{ bytes: BOB }, { bytes: COMMIT_BOB }] },
      { list: [{ bytes: CAROL }, { bytes: COMMIT_CAROL }] },
    ]);

    // The whole datum must be byte-identical to the blueprint-shaped literal
    // written by hand here, and Mesh must encode both without complaint.
    const byHand = {
      constructor: 0,
      fields: [
        { bytes: ORGANIZER },
        { list: [{ bytes: ALICE }, { bytes: BOB }, { bytes: CAROL }] },
        { list: [{ bytes: CAROL }, { bytes: ALICE }, { bytes: BOB }] },
        { int: 10_000_000n },
        { int: 250n },
        { int: 2n },
        { list: [{ bytes: CAROL }] },
        { list: [{ bytes: ALICE }, { bytes: BOB }] },
        { int: DEADLINE },
        { int: ROUND_DURATION },
        {
          list: [
            { list: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }] },
            { list: [{ bytes: BOB }, { bytes: COMMIT_BOB }] },
            { list: [{ bytes: CAROL }, { bytes: COMMIT_CAROL }] },
          ],
        },
        { int: BOND },
      ],
    };
    const cbor = serializeData(data, "JSON");
    expect(cbor).toBe(serializeData(byHand, "JSON"));

    // ... and Mesh's decoder reads the pairs back as two-element lists, which is
    // what the Aiken tuple decodes from.
    const decoded = deserializeDatum(cbor) as { fields: { list?: unknown[] }[] };
    expect(decoded.fields[10]?.list).toEqual([
      { list: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }] },
      { list: [{ bytes: BOB }, { bytes: COMMIT_BOB }] },
      { list: [{ bytes: CAROL }, { bytes: COMMIT_CAROL }] },
    ]);
  });

  it("encodes a fresh create's datum (empty commitments) so Mesh accepts it", () => {
    // The create path in production: an empty commitments list and a future
    // deadline. `serializeData` is the same Mesh entry point the transaction
    // builder runs (`toPlutusData` -> `encodePlutusData`), so this is the exact
    // call that threw `INVALID_DATA`.
    const cbor = serializeData(natilleraToPlutusData(FRESH), "JSON");
    expect(cbor.length).toBeGreaterThan(0);
    const decoded = deserializeDatum(cbor) as { fields: { list?: unknown[] }[] };
    expect(decoded.fields[10]?.list).toEqual([]);
    expect(decoded.fields[8]).toEqual({ int: DEADLINE });
  });

  it("names the field that does not fit instead of guessing", () => {
    expect(() =>
      natilleraFromPlutusData({ constructor: 0, fields: [{ int: 1 }] }),
    ).toThrow('Natillera datum field "organizer" must be a byte string');
    expect(() => natilleraFromPlutusData({ constructor: 1, fields: [] })).toThrow(
      "The natillera datum is not a Natillera record (expected constructor 0).",
    );
    expect(() =>
      natilleraFromPlutusData({
        ...natilleraToPlutusData(STATE),
        fields: [
          ...natilleraToPlutusData(STATE).fields.slice(0, 10),
          { list: [{ list: [{ bytes: ALICE }] }] },
          { int: 1 },
        ],
      }),
    ).toThrow(
      'Natillera datum field "commitments[0]" must be a member/commitment pair ' +
        "encoded as a two-element list",
    );
    // The exact bug this v2 shipped with: a `Constr 0` pair. It is valid Plutus
    // data, so Mesh encodes it without complaint, and only the validator's tuple
    // decode can tell the difference — the decoder now refuses it by name.
    expect(() =>
      natilleraFromPlutusData({
        ...natilleraToPlutusData(STATE),
        fields: [
          ...natilleraToPlutusData(STATE).fields.slice(0, 10),
          {
            list: [
              {
                constructor: 0,
                fields: [{ bytes: ALICE }, { bytes: COMMIT_ALICE }],
              },
            ],
          },
          { int: 1 },
        ],
      }),
    ).toThrow('Natillera datum field "commitments[0]" must be a member/commitment pair');
  });
});

describe("natillera redeemer encoding", () => {
  it.runIf(bundled)("matches the blueprint's Redeemer constructor indices", () => {
    const variants = definition("natillera/Redeemer").anyOf ?? [];
    const index = (title: string) => variants.find((v) => v.title === title)?.index;

    expect(index("Aportar")).toBe(REDEEMER_INDEX.aportar);
    expect(index("Cobrar")).toBe(REDEEMER_INDEX.cobrar);
    expect(index("Reordenar")).toBe(REDEEMER_INDEX.reordenar);
    expect(index("Cerrar")).toBe(REDEEMER_INDEX.cerrar);
    expect(index("Cancelar")).toBe(REDEEMER_INDEX.cancelar);

    // The `Reordenar` payload is one field: the new order. The `Aportar`
    // payload is one field: the commitment (C2).
    expect(variants.find((v) => v.title === "Reordenar")?.fields?.map((f) => f.title)).toEqual([
      "order",
    ]);
    expect(variants.find((v) => v.title === "Aportar")?.fields?.map((f) => f.title)).toEqual([
      "commitment",
    ]);
  });

  it.runIf(bundled)("matches the blueprint's state-token Action indices", () => {
    const variants = definition("state_token/Action").anyOf ?? [];
    expect(variants.find((v) => v.title === "Mint")?.index).toBe(STATE_TOKEN_ACTION_INDEX.mint);
    expect(variants.find((v) => v.title === "Burn")?.index).toBe(STATE_TOKEN_ACTION_INDEX.burn);
  });

  it("builds the five spend redeemers", () => {
    expect(aportarRedeemer()).toEqual({ constructor: 0, fields: [{ bytes: "" }] });
    expect(aportarRedeemer(COMMIT_ALICE)).toEqual({
      constructor: 0,
      fields: [{ bytes: COMMIT_ALICE }],
    });
    expect(cobrarRedeemer()).toEqual({ constructor: 1, fields: [] });
    expect(reordenarRedeemer([BOB, ALICE, CAROL])).toEqual({
      constructor: 2,
      fields: [{ list: [{ bytes: BOB }, { bytes: ALICE }, { bytes: CAROL }] }],
    });
    expect(cerrarRedeemer()).toEqual({ constructor: 3, fields: [] });
    expect(cancelarRedeemer()).toEqual({ constructor: 4, fields: [] });
  });

  it("builds the two mint actions", () => {
    expect(mintStateTokenAction()).toEqual({ constructor: 0, fields: [] });
    expect(burnStateTokenAction()).toEqual({ constructor: 1, fields: [] });
  });
});

describe("natillera commission and payout arithmetic", () => {
  it("pays the whole pot at 0 basis points", () => {
    expect(commissionOf(10_000_000n, 3, 0n)).toBe(0n);
    expect(payoutOf(10_000_000n, 3, 0n)).toBe(30_000_000n);
  });

  it("takes exactly 10% at the 1000 bps cap", () => {
    expect(MAX_COMMISSION_BPS).toBe(1_000n);
    expect(commissionOf(10_000_000n, 3, 1_000n)).toBe(3_000_000n);
    expect(payoutOf(10_000_000n, 3, 1_000n)).toBe(27_000_000n);
  });

  it("truncates a commission that does not divide evenly", () => {
    // 3333 * 3 * 1000 / 10000 = 999.9, truncated to 999 lovelace.
    expect(commissionOf(3_333n, 3, 1_000n)).toBe(999n);
    expect(payoutOf(3_333n, 3, 1_000n)).toBe(9_000n);
    // The commission plus the payout is always the round pot.
    expect(commissionOf(3_333n, 3, 1_000n) + payoutOf(3_333n, 3, 1_000n)).toBe(3_333n * 3n);
  });

  it("rounds a sub-lovelace commission down to zero", () => {
    // 1 lovelace per member at 10% of 3 lovelace = 0.3 lovelace.
    expect(commissionOf(1n, 3, 1_000n)).toBe(0n);
    expect(payoutOf(1n, 3, 1_000n)).toBe(3n);
  });

  it("uses 10000 basis points as 100%", () => {
    expect(BASIS_POINTS).toBe(10_000n);
    expect(commissionOf(100n, 3, BASIS_POINTS)).toBe(300n);
  });
});

describe("c02: the draw", () => {
  // SHA-256 is implemented in this module so it works in a browser with no
  // dependency. Pin it against a known vector and against Web Crypto.
  it("hashes like SHA-256 does", async () => {
    expect(bytesToHex(sha256(new Uint8Array()))).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(bytesToHex(sha256(hexToBytes("616263")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    // A length that crosses the 64-byte block boundary and needs two blocks.
    const long = new TextEncoder().encode("x".repeat(200));
    const reference = new Uint8Array(
      await globalThis.crypto.subtle.digest("SHA-256", long),
    );
    expect(bytesToHex(sha256(long))).toBe(bytesToHex(reference));
  });

  it("draws the order the validator draws", () => {
    // These are the on-chain `c02_the_order_function_is_pinned` vectors: same
    // members, same seed (all-zero tx hash, index 0), same commitments.
    const drawn = computeOrder(
      [
        [ALICE, COMMIT_ALICE],
        [BOB, COMMIT_BOB],
        [CAROL, COMMIT_CAROL],
      ],
      SEED,
      [ALICE, BOB, CAROL],
    );
    expect(drawn).toEqual([ALICE, BOB, CAROL]);

    const other = computeOrder(
      [
        [ALICE, COMMIT_ALT_ALICE],
        [BOB, COMMIT_ALT_BOB],
        [CAROL, COMMIT_ALT_CAROL],
      ],
      SEED,
      [ALICE, BOB, CAROL],
    );
    expect(other).toEqual([ALICE, CAROL, BOB]);
  });

  it("does not depend on the order of the commitments", () => {
    const a = computeOrder(
      [
        [ALICE, COMMIT_ALICE],
        [BOB, COMMIT_BOB],
        [CAROL, COMMIT_CAROL],
      ],
      SEED,
      [ALICE, BOB, CAROL],
    );
    const b = computeOrder(
      [
        [CAROL, COMMIT_CAROL],
        [BOB, COMMIT_BOB],
        [ALICE, COMMIT_ALICE],
      ],
      SEED,
      [ALICE, BOB, CAROL],
    );
    expect(a).toEqual(b);
  });

  it("mixes the seed into every key", () => {
    expect(orderKey(COMMIT_ALICE, SEED, ALICE)).toBe(
      "8cf7ff44f4c933d66840185f3465fc46a4575b8359909dffaa7d0e0b1d7b9d4f",
    );
    expect(orderKey(COMMIT_ALICE, { ...SEED, outputIndex: 7 }, ALICE)).not.toBe(
      orderKey(COMMIT_ALICE, SEED, ALICE),
    );
    expect(orderKey(COMMIT_ALICE, SEED, ALICE)).not.toBe(orderKey(COMMIT_BOB, SEED, ALICE));
  });

  it("refuses to draw when a member has no commitment", () => {
    expect(() => computeOrder([[ALICE, COMMIT_ALICE]], SEED, [ALICE, BOB, CAROL])).toThrow(
      `No commitment for member "${BOB}"; the draw needs one per member.`,
    );
  });

  it("generates 32-byte commitments with the platform's CSPRNG", () => {
    const commitment = randomCommitment();
    expect(commitment).toMatch(/^[0-9a-f]{64}$/);
    expect(commitment.length).toBe(COMMITMENT_BYTES * 2);
    expect(randomCommitment()).not.toBe(commitment);
  });
});

describe("natillera create validation", () => {
  it.runIf(bundled)("rejects a roster under 3", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB],
        order: [ALICE, BOB],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      "A natillera needs at least 3 members; got 2. Add member key hashes (each 28 bytes, hex).",
    );
  });

  it.runIf(bundled)("rejects a duplicated member", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, ALICE],
        order: [ALICE, BOB, ALICE],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      `Members must be unique; "${ALICE}" appears more than once. Remove the duplicate.`,
    );
  });

  it.runIf(bundled)("rejects an order that is not a permutation of the members", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, BOB],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      `Order must be a permutation of the members; "${BOB}" appears more than once.`,
    );

    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      "Order must be a permutation of the members; got 2 entries for 3 members.",
    );

    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, DAVE],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      `Order must be a permutation of the members; "${DAVE}" is not a member.`,
    );
  });

  it.runIf(bundled)("rejects a commission above 1000 bps", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: 1_001n,
      }),
    ).rejects.toThrow(
      "Commission must be between 0 and 1000 basis points (0%–10%); got 1001.",
    );

    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: -1n,
      }),
    ).rejects.toThrow(
      "Commission must be between 0 and 1000 basis points (0%–10%); got -1.",
    );
  });

  it.runIf(bundled)("rejects a non-positive contribution", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 0n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      "Contribution must be greater than 0 lovelace; got 0. Every member pays that amount every round.",
    );

    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: -5n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow("Contribution must be greater than 0 lovelace; got -5.");
  });

  it.runIf(bundled)("refuses an address where a member key hash belongs", async () => {
    // The preprod reproduction passed `wallet.getChangeAddress()` (a bech32
    // address) as a member. It blew up inside Mesh as
    // `INVALID_DATA: Malformed bytes field in Plutus data, expected hex of whole
    // bytes`, naming neither the field nor the fix; the datum field is a
    // VerificationKeyHash, so the module now refuses it first.
    const address = "addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw";
    await expect(
      offlineContract().create({
        members: [address, BOB, CAROL],
        order: [address, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      `Member #1 must be a 28-byte verification key hash (56 hex characters); got ` +
        `"${address}". If you have an address, pass its payment key hash ` +
        "(deserializeAddress(address).pubKeyHash), not the address itself.",
    );
  });

  it.runIf(bundled)("refuses a member that is hex but not 28 bytes", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, "05".repeat(29)],
        order: [ALICE, BOB, "05".repeat(29)],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow("Member #3 must be a 28-byte verification key hash");
  });

  it.runIf(bundled)("rejects a seed that is not the contract's seed", async () => {
    await expect(
      offlineContract().create({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: 0n,
        seed: { txHash: "22".repeat(32), outputIndex: 1 },
      }),
    ).rejects.toThrow(
      `The seed UTxO ${"22".repeat(32)}#1 is not the one this contract was built for ` +
        `(${SEED.txHash}#0). Create it with the seed the other commands will use.`,
    );
  });

  it("rejects a round duration that is not positive (C1)", () => {
    expect(() =>
      validateCreateParams({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: 0n,
        roundDuration: 0n,
      }),
    ).toThrow("Round duration must be greater than 0 milliseconds; got 0.");
  });

  it("rejects a negative bond (A3)", () => {
    expect(() =>
      validateCreateParams({
        members: [ALICE, BOB, CAROL],
        order: [ALICE, BOB, CAROL],
        contribution: 10_000_000n,
        commissionBps: 0n,
        bond: -1n,
      }),
    ).toThrow("Bond must be zero or more lovelace; got -1.");
  });

  it("derives the v2 defaults from the v1 arguments", () => {
    // A caller that only knows the v1 four arguments still creates a v2
    // natillera: a 30-day round duration, one contribution of bond, and a
    // deadline one round away.
    expect(resolveCreateParams({ contribution: 10_000_000n, now: 1_000n })).toEqual({
      roundDuration: DEFAULT_ROUND_DURATION_MS,
      bond: 10_000_000n,
      deadline: 1_000n + DEFAULT_ROUND_DURATION_MS,
    });
    expect(
      resolveCreateParams({
        contribution: 10_000_000n,
        roundDuration: 60_000n,
        bond: 0n,
        now: 1_000n,
      }),
    ).toEqual({ roundDuration: 60_000n, bond: 0n, deadline: 61_000n });
    expect(
      resolveCreateParams({ contribution: 10_000_000n, deadline: 5n, now: 1_000n }).deadline,
    ).toBe(5n);
  });
});

describe("natillera contribute validation", () => {
  it("refuses a signer who is not a member", () => {
    expect(() => validateContribute(STATE, DAVE)).toThrow(
      `Only a member can contribute; "${DAVE}" is not in the roster. Sign with a member key.`,
    );
  });

  it("refuses a member who already paid this round", () => {
    expect(() => validateContribute(STATE, ALICE)).toThrow(
      `Member "${ALICE}" already contributed in round 2; each member pays once per round.`,
    );
  });

  it("adds the signer once and changes nothing else", () => {
    const next = validateContribute(STATE, CAROL);
    expect(next).toEqual({ ...STATE, contributed: [ALICE, BOB, CAROL] });
  });

  it("requires a 32-byte commitment in round 1 (C2)", () => {
    expect(() => validateContribute(FRESH, ALICE)).toThrow(
      `A round-1 contribution needs a ${COMMITMENT_BYTES}-byte commitment (hex); got "".`,
    );
    expect(() => validateContribute(FRESH, ALICE, "aa")).toThrow(
      "A round-1 contribution needs a 32-byte commitment (hex)",
    );
  });

  it("records the commitment, the contribution and the bond", () => {
    const next = validateContribute(FRESH, BOB, COMMIT_BOB);
    expect(next.contributed).toEqual([BOB]);
    expect(next.commitments).toEqual([[BOB, COMMIT_BOB]]);
    expect(next.order).toEqual([]);
  });

  it("appends, the order the validator accepts as a set", () => {
    // This builder appends (`[...contributed, signer]`) while the validator
    // writes its own datum with `list.push`, which prepends. Both are accepted
    // because `contributed` and `commitments` are sets on chain (v1's rule, kept
    // in v2); the preprod failure that made this explicit was the second member
    // of a round: the first contribution is order-agnostic, the second is not.
    const one = validateContribute(FRESH, ALICE, COMMIT_ALICE);
    const two = validateContribute(one, BOB, COMMIT_BOB);
    expect(two.contributed).toEqual([ALICE, BOB]);
    expect(two.commitments).toEqual([
      [ALICE, COMMIT_ALICE],
      [BOB, COMMIT_BOB],
    ]);
    // ... and the drawn order does not depend on that list's order.
    const three = validateContribute(two, CAROL, COMMIT_CAROL, SEED);
    expect(three.order).toEqual([ALICE, BOB, CAROL]);
    const shuffled = validateContribute(
      { ...two, commitments: [[BOB, COMMIT_BOB], [ALICE, COMMIT_ALICE]] },
      CAROL,
      COMMIT_CAROL,
      SEED,
    );
    expect(shuffled.order).toEqual(three.order);
  });

  it("draws the order in the contribution that completes round 1", () => {
    const two = {
      ...FRESH,
      contributed: [BOB, ALICE],
      commitments: [
        [BOB, COMMIT_BOB],
        [ALICE, COMMIT_ALICE],
      ] as NatilleraState["commitments"],
    };
    expect(() => validateContribute(two, CAROL, COMMIT_CAROL)).toThrow(
      "This contribution completes round 1, so the turn order must be drawn: " +
        "pass the seed UTxO that parameterises the natillera.",
    );
    const done = validateContribute(two, CAROL, COMMIT_CAROL, SEED);
    expect(done.order).toEqual([ALICE, BOB, CAROL]);
    expect(done.contributed).toEqual([BOB, ALICE, CAROL]);
  });

  it("refuses a commitment after round 1 (C2)", () => {
    expect(() => validateContribute(STATE, CAROL, COMMIT_CAROL)).toThrow(
      "Only a round-1 contribution carries a commitment; the draw is already done.",
    );
  });
});

describe("natillera collect validation", () => {
  // The round-2 `Cobrar` datum: one turn already collected, a fully contributed
  // round, the pot at `contribution * n` plus the bonds and the rent buffer.
  const state: NatilleraState = {
    ...FRESH,
    order: [ALICE, BOB, CAROL],
    round: 2n,
    collected: [ALICE],
    contributed: [ALICE, BOB, CAROL],
    commitments: [
      [ALICE, COMMIT_ALICE],
      [BOB, COMMIT_BOB],
      [CAROL, COMMIT_CAROL],
    ],
  };

  it("writes collected newest-first, the order the deployed validator requires", () => {
    // `collect` compares the whole next datum against the deployed validator's
    // own `list.push(collected, payee)`. In Aiken's stdlib `push` *prepends*
    // (`[elem, ..self]`), so the accepted order is newest-first. Appending
    // happens to match in round 1, where `collected` is empty -- which is why
    // the preprod round-1 collect passed and the round-2 collect was rejected
    // by the ledger. The script is already on chain, so this side must match it.
    const roundOne = validateCollect({ ...state, round: 1n, collected: [] });
    expect(roundOne.payee).toBe(ALICE);
    expect(roundOne.next.collected).toEqual([ALICE]);
    expect(roundOne.next.round).toBe(2n);

    const roundTwo = validateCollect(state);
    expect(roundTwo.payee).toBe(BOB);
    expect(roundTwo.payout).toBe(30_000_000n);
    expect(roundTwo.commission).toBe(0n);
    expect(roundTwo.pot).toBe(30_000_000n);
    expect(roundTwo.next.collected).toEqual([BOB, ALICE]);
    expect(roundTwo.next.round).toBe(3n);
    expect(roundTwo.next.contributed).toEqual([]);
    expect(roundTwo.next.members).toEqual(state.members);
    expect(roundTwo.next.order).toEqual(state.order);
  });

  it("advances the deadline by one round duration (C1)", () => {
    expect(validateCollect(state).next.deadline).toBe(DEADLINE + ROUND_DURATION);
    expect(roundDurationOf(validateCollect(state).next)).toBe(ROUND_DURATION);
  });

  it("round-trips a newest-first history through the datum encoding", () => {
    // The order survives the Plutus encoding, so what the builder writes is
    // exactly what the validator compares.
    const next = validateCollect(state).next;
    expect(natilleraFromPlutusData(natilleraToPlutusData(next))).toEqual(next);
    expect(natilleraFromPlutusData(natilleraToPlutusData(next)).collected).toEqual([
      BOB,
      ALICE,
    ]);
  });
});

describe("natillera reorder validation", () => {
  // The only window a reorder exists in: round 1 complete (so the draw
  // happened), nothing collected yet.
  const state: NatilleraState = {
    ...FRESH,
    order: [ALICE, BOB, CAROL],
    contributed: [CAROL, BOB, ALICE],
    commitments: [
      [CAROL, COMMIT_CAROL],
      [BOB, COMMIT_BOB],
      [ALICE, COMMIT_ALICE],
    ],
  };

  it.runIf(bundled)("refuses to build without a strict member majority", async () => {
    const utxos: UTxO[] = [];
    const contract = offlineContract(fakeProvider(utxos));
    utxos.push(stateUtxo(contract, state, 5_000_000n));

    await expect(contract.reorder([BOB, ALICE, CAROL], [ALICE])).rejects.toThrow(
      "A reorder needs a strict majority of members to sign: 1 of 3 member signatures is not more than half.",
    );
  });

  it("counts the organizer's own signature when the organizer is a member", () => {
    // The validator counts every member in `extra_signatories`, and the
    // organizer is always one of them: when it is also a member, its own
    // signature is part of the strict majority.
    const organizerMember = { ...state, organizer: ALICE };
    const next = validateReorder(
      organizerMember,
      [BOB, ALICE, CAROL],
      reorderSigners(organizerMember, [BOB]),
    );
    expect(next.order).toEqual([BOB, ALICE, CAROL]);
  });

  it.runIf(bundled)("refuses a new order that is not a permutation", async () => {
    const utxos: UTxO[] = [];
    const contract = offlineContract(fakeProvider(utxos));
    utxos.push(stateUtxo(contract, state, 5_000_000n));

    await expect(
      contract.reorder([ALICE, BOB, DAVE], [ALICE, BOB, CAROL]),
    ).rejects.toThrow(`Order must be a permutation of the members; "${DAVE}" is not a member.`);
  });

  it("refuses a reorder once a round has been collected (A1)", () => {
    const paid = {
      ...state,
      round: 3n,
      collected: [BOB, ALICE],
      contributed: [],
    };
    expect(() =>
      validateReorder(paid, [BOB, ALICE, CAROL], [ORGANIZER, ALICE, BOB, CAROL]),
    ).toThrow(
      "A reorder is only possible before the first collect: round 3 with 2 collected turn(s) " +
        "is already running.",
    );
  });

  it("refuses a reorder before the draw (A1/C2)", () => {
    expect(() =>
      validateReorder(FRESH, [ALICE, BOB, CAROL], [ORGANIZER, ALICE, BOB, CAROL]),
    ).toThrow(
      "The order does not exist yet: it is drawn from the commitments when every member " +
        "has made its round-1 contribution.",
    );
  });

  it("refuses to move a member who does not sign (A1)", () => {
    // ALICE and BOB swap; only ALICE signs. A majority that moves a third
    // party's turn without that party's consent is the audit's A1.
    expect(() =>
      validateReorder(state, [BOB, ALICE, CAROL], [ORGANIZER, ALICE, CAROL]),
    ).toThrow(
      `A member whose turn moves must sign: "${BOB}" moves from position 2 to 1 and is ` +
        "not in the signer list.",
    );
    expect(movedMembers(state.order, [BOB, ALICE, CAROL], state.members)).toEqual([
      ALICE,
      BOB,
    ]);
  });

  it("returns the new order when the signatures are enough", () => {
    const next = validateReorder(state, [BOB, ALICE, CAROL], [ORGANIZER, ALICE, BOB]);
    expect(next.order).toEqual([BOB, ALICE, CAROL]);
    expect(next.members).toEqual(state.members);
    expect(next.round).toBe(state.round);
  });

  it("refuses when the organizer is missing from the signers", () => {
    expect(() =>
      validateReorder(state, [BOB, ALICE, CAROL], [ALICE, BOB]),
    ).toThrow(
      `The organizer must sign a reorder; "${ORGANIZER}" is missing from the signer list.`,
    );
  });
});

describe("natillera close and cancel plans", () => {
  const finished: NatilleraState = {
    ...FRESH,
    order: [ALICE, BOB, CAROL],
    round: 4n,
    collected: [CAROL, BOB, ALICE],
    contributed: [],
    commitments: [
      [ALICE, COMMIT_ALICE],
      [BOB, COMMIT_BOB],
      [CAROL, COMMIT_CAROL],
    ],
  };

  it("returns every bond at close and the rest to the organizer (A3)", () => {
    // The pot left after every round is the seed (STATE_RENT_BUFFER) plus the
    // three bonds.
    expect(validateClose(finished, STATE_RENT_BUFFER + 3n * BOND)).toEqual({
      bond: BOND,
      bondTotal: 3n * BOND,
      remainder: STATE_RENT_BUFFER,
    });
  });

  it("refuses a close that cannot pay the bonds", () => {
    expect(() => validateClose(finished, BOND)).toThrow(
      "The state UTxO holds 5000000 lovelace, less than the 15000000 lovelace of bonds " +
        "it owes the members. Refusing to build a close.",
    );
  });

  it("refuses a close while a round is open", () => {
    expect(() => validateClose({ ...finished, round: 3n }, 30_000_000n)).toThrow(
      "The natillera can only be closed after every round is paid: round 3 of 3.",
    );
  });

  it("splits the open round among its contributors at cancel (C1)", () => {
    // Round 2 with 2 of 3 paid: 3 bonds + 2 contributions + the seed = 40 ADA.
    const open: NatilleraState = {
      ...finished,
      round: 2n,
      collected: [ALICE],
      contributed: [BOB, ALICE],
    };
    expect(validateCancel(open, 40_000_000n)).toEqual({
      payees: [BOB, ALICE],
      share: 20_000_000n,
      remainder: 0n,
      deadline: DEADLINE,
    });
  });

  it("gives the division remainder to the first payee (C1)", () => {
    // No contributions yet: 20 ADA split three ways leaves 2 lovelace.
    const open: NatilleraState = {
      ...finished,
      round: 2n,
      collected: [ALICE],
      contributed: [],
    };
    expect(validateCancel(open, 20_000_000n)).toEqual({
      payees: [ALICE, BOB, CAROL],
      share: 6_666_666n,
      remainder: 2n,
      deadline: DEADLINE,
    });
  });

  it("refuses to cancel a fully paid round (C1)", () => {
    expect(() =>
      validateCancel(
        {
          ...finished,
          round: 1n,
          collected: [],
          contributed: [ALICE, BOB, CAROL],
        },
        50_000_000n,
      ),
    ).toThrow(
      "Round 1 is fully paid: collect it instead of cancelling it.",
    );
  });

  it("refuses to cancel a datum without a deadline (C1)", () => {
    const open: NatilleraState = {
      ...finished,
      round: 2n,
      collected: [ALICE],
      contributed: [BOB],
      deadline: 0n,
    };
    expect(() => validateCancel(open, 30_000_000n)).toThrow(
      "The datum has no deadline: this natillera cannot be cancelled.",
    );
  });
});

describe("natillera state token unit", () => {
  it.runIf(bundled)("derives one unit from the seed that parameterises the policy", () => {
    const scripts = offlineContract().getScripts();
    expect(scripts.policyId).toMatch(/^[0-9a-f]{56}$/);
    // M6: the v3 asset name carries the version, so a v3 natillera is never
    // confused with a v2 one.
    expect(STATE_TOKEN_NAME).toBe("natillera3");
    expect(STATE_TOKEN_NAME_HEX).toBe("6e6174696c6c65726133");
    expect(scripts.stateTokenUnit).toBe(scripts.policyId + "6e6174696c6c65726133");
    expect(scripts.stateAddress.startsWith("addr_test")).toBe(true);
  });

  it.runIf(bundled)("derives a different natillera from a different seed", () => {
    const a = offlineContract().getScripts();
    const b = new NatilleraContract({
      provider: fakeProvider([]),
      wallet: undefined as never,
      network: "preview",
      seed: { ...SEED, outputIndex: 1 },
    }).getScripts();
    expect(b.policyId).not.toBe(a.policyId);
    expect(b.stateAddress).not.toBe(a.stateAddress);
  });
});

// v3: the natillera consumes the contracts-library Settings protocol. The
// Settings script hash is a *validator parameter* (exactly as it is for the
// generated gift card), so a different Settings instance is a different
// natillera script, hence a different state address.
describe("contracts-library Settings gate (v3)", () => {
  const AUTH = "01".repeat(28);
  const DEPLOYMENT = {
    seedUtxo: { txHash: "aa".repeat(32), outputIndex: 0 },
    authKeyHash: AUTH,
    applyDelay: 0,
  };
  const OTHER_DEPLOYMENT = {
    seedUtxo: { txHash: "bb".repeat(32), outputIndex: 3 },
    authKeyHash: AUTH,
    applyDelay: 0,
  };

  function withSettings(utxos: UTxO[] = [], deployment = DEPLOYMENT): NatilleraContract {
    return new NatilleraContract({
      provider: fakeProvider(utxos),
      wallet: undefined as never,
      network: "preview",
      seed: SEED,
      settings: { deployment },
    });
  }

  it.runIf(bundled)("refuses to collect without a Settings reference", async () => {
    // Fail closed: without the instance there is no `pause_protocol` to read, so
    // the transaction the validator would reject is never built. This is the
    // sentence the CLI prints.
    const noSettings = new NatilleraContract({
      provider: fakeProvider([]),
      wallet: undefined as never,
      network: "preview",
      seed: SEED,
    });
    await expect(noSettings.collect()).rejects.toThrow(
      "This natillera needs the contracts-library Settings reference: pass `settings`",
    );
  });

  it.runIf(bundled)("refuses to collect when the Settings UTxO cannot be found", async () => {
    await expect(withSettings([]).collect()).rejects.toThrow("Settings UTxO");
  });

  it.runIf(bundled)("parameterises the state address with the Settings script hash", () => {
    const a = withSettings().getScripts();
    const b = withSettings([], OTHER_DEPLOYMENT).getScripts();
    expect(a.settingsPolicyId).toMatch(/^[0-9a-f]{56}$/);
    expect(b.settingsPolicyId).not.toBe(a.settingsPolicyId);
    expect(b.stateAddress).not.toBe(a.stateAddress);
  });

  it("builds the Settings UTxO as a reference input, never as a spend", () => {
    // The validator reads the Settings datum from `reference_inputs`; a part of
    // any other kind would either spend the instance or leave the read empty
    // (and `Cobrar` fails closed on an empty read).
    const utxo: UTxO = {
      input: { txHash: "cc".repeat(32), outputIndex: 2 },
      output: {
        address: "addr_test1vzpwq95z3xyum8vqndgdd9mdnmafh3djcxnc6jemlgdmswcve6tkw",
        amount: [
          { unit: "lovelace", quantity: "2000000" },
          { unit: "dd".repeat(28) + "73657474696e6773", quantity: "1" },
        ],
        plutusData: "d8799f80d8799fd8799f80ffffffff",
      },
    };
    const part = settingsReferencePart(utxo) as unknown as {
      kind?: string;
      utxo?: { txHash: string; outputIndex: number };
    };
    expect(part.kind).toBe("referenceInput");
    expect(part.utxo?.txHash).toBe("cc".repeat(32));
    expect(part.utxo?.outputIndex).toBe(2);
  });
});
