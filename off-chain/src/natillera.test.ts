import { describe, expect, it } from "vitest";

import { serializeData, deserializeDatum, type UTxO } from "@meshsdk/core";

import { bundledBlueprint, hasBundledBlueprint, type GiftCardProvider } from "./contract.js";
import {
  aportarRedeemer,
  BASIS_POINTS,
  burnStateTokenAction,
  cerrarRedeemer,
  cobrarRedeemer,
  commissionOf,
  MAX_COMMISSION_BPS,
  mintStateTokenAction,
  NATILLERA_FIELDS,
  NatilleraContract,
  type NatilleraState,
  natilleraFromPlutusData,
  natilleraToPlutusData,
  payoutOf,
  REDEEMER_INDEX,
  reordenarRedeemer,
  reorderSigners,
  STATE_TOKEN_ACTION_INDEX,
  STATE_TOKEN_NAME_HEX,
  validateCollect,
  validateContribute,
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

/** A contract whose flows are refused before any build or wallet access. */
function offlineContract(provider: GiftCardProvider = fakeProvider([])): NatilleraContract {
  return new NatilleraContract({
    provider,
    wallet: undefined as never,
    network: "preview",
    seed: SEED,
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
    ]);
  });

  it("encodes a Constr 0 with every field in place", () => {
    const data = natilleraToPlutusData(STATE);
    expect(data.constructor).toBe(0);
    expect(data.fields.length).toBe(8);
    expect(data.fields).toEqual([
      { bytes: ORGANIZER },
      { list: [{ bytes: ALICE }, { bytes: BOB }, { bytes: CAROL }] },
      { list: [{ bytes: CAROL }, { bytes: ALICE }, { bytes: BOB }] },
      { int: 10_000_000n },
      { int: 250n },
      { int: 2n },
      { list: [{ bytes: CAROL }] },
      { list: [{ bytes: ALICE }, { bytes: BOB }] },
    ]);
  });

  it("round trips through toPlutusData and fromPlutusData unchanged", () => {
    expect(natilleraFromPlutusData(natilleraToPlutusData(STATE))).toEqual(STATE);
  });

  it("round trips through CBOR, as the chain stores it", () => {
    const cbor = serializeData(natilleraToPlutusData(STATE), "JSON");
    expect(natilleraFromPlutusData(deserializeDatum(cbor))).toEqual(STATE);
  });

  it("round trips an empty history and an empty order", () => {
    const fresh: NatilleraState = {
      organizer: ORGANIZER,
      members: [ALICE, BOB, CAROL],
      order: [],
      contribution: 1n,
      commissionBps: 0n,
      round: 1n,
      collected: [],
      contributed: [],
    };
    expect(natilleraFromPlutusData(natilleraToPlutusData(fresh))).toEqual(fresh);
  });

  it("names the field that does not fit instead of guessing", () => {
    expect(() =>
      natilleraFromPlutusData({ constructor: 0, fields: [{ int: 1 }] }),
    ).toThrow('Natillera datum field "organizer" must be a byte string');
    expect(() => natilleraFromPlutusData({ constructor: 1, fields: [] })).toThrow(
      "The natillera datum is not a Natillera record (expected constructor 0).",
    );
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

    // The `Reordenar` payload is one field: the new order.
    expect(variants.find((v) => v.title === "Reordenar")?.fields?.map((f) => f.title)).toEqual([
      "order",
    ]);
  });

  it.runIf(bundled)("matches the blueprint's state-token Action indices", () => {
    const variants = definition("state_token/Action").anyOf ?? [];
    expect(variants.find((v) => v.title === "Mint")?.index).toBe(STATE_TOKEN_ACTION_INDEX.mint);
    expect(variants.find((v) => v.title === "Burn")?.index).toBe(STATE_TOKEN_ACTION_INDEX.burn);
  });

  it("builds the four spend redeemers", () => {
    expect(aportarRedeemer()).toEqual({ constructor: 0, fields: [] });
    expect(cobrarRedeemer()).toEqual({ constructor: 1, fields: [] });
    expect(reordenarRedeemer([BOB, ALICE, CAROL])).toEqual({
      constructor: 2,
      fields: [{ list: [{ bytes: BOB }, { bytes: ALICE }, { bytes: CAROL }] }],
    });
    expect(cerrarRedeemer()).toEqual({ constructor: 3, fields: [] });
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
        order: [ALICE, BOB, "05".repeat(28)],
        contribution: 10_000_000n,
        commissionBps: 0n,
      }),
    ).rejects.toThrow(
      `Order must be a permutation of the members; "${"05".repeat(28)}" is not a member.`,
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
});

describe("natillera contribute validation", () => {
  it("refuses a signer who is not a member", () => {
    expect(() => validateContribute(STATE, "06".repeat(28))).toThrow(
      `Only a member can contribute; "${"06".repeat(28)}" is not in the roster. ` +
        "Sign with a member key.",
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
});

describe("natillera collect validation", () => {
  // The preprod round-2 `Cobrar` datum: one turn already collected, a fully
  // contributed round, and the pot at `contribution * n + STATE_RENT_BUFFER`.
  const state: NatilleraState = {
    organizer: ORGANIZER,
    members: [ALICE, BOB, CAROL],
    order: [ALICE, BOB, CAROL],
    contribution: 10_000_000n,
    commissionBps: 0n,
    round: 2n,
    collected: [ALICE],
    contributed: [ALICE, BOB, CAROL],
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
  const state: NatilleraState = {
    organizer: ORGANIZER,
    members: [ALICE, BOB, CAROL],
    order: [ALICE, BOB, CAROL],
    contribution: 10_000_000n,
    commissionBps: 0n,
    round: 1n,
    collected: [],
    contributed: [],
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
      contract.reorder([ALICE, BOB, "07".repeat(28)], [ALICE, BOB]),
    ).rejects.toThrow(
      `Order must be a permutation of the members; "${"07".repeat(28)}" is not a member.`,
    );
  });

  it("refuses to move a turn that was already collected", () => {
    const paid = {
      ...state,
      round: 3n,
      collected: [ALICE, BOB],
      contributed: [],
    };
    expect(() => validateReorder(paid, [BOB, ALICE, CAROL], [ORGANIZER, ALICE, BOB])).toThrow(
      `Reorder cannot change a turn already collected: position 1 is "${ALICE}" but ` +
        `the new order has "${BOB}".`,
    );
  });

  it("returns the new order when the signatures are enough", () => {
    const next = validateReorder(state, [BOB, ALICE, CAROL], [ORGANIZER, ALICE, BOB]);
    expect(next.order).toEqual([BOB, ALICE, CAROL]);
    expect(next.members).toEqual(state.members);
    expect(next.round).toBe(state.round);
  });

  it("refuses when the organizer is missing from the signers", () => {
    expect(() => validateReorder(state, [BOB, ALICE, CAROL], [ALICE, BOB])).toThrow(
      `The organizer must sign a reorder; "${ORGANIZER}" is missing from the signer list.`,
    );
  });
});

describe("natillera state token unit", () => {
  it.runIf(bundled)("derives one unit from the seed that parameterises the policy", () => {
    const scripts = offlineContract().getScripts();
    expect(scripts.policyId).toMatch(/^[0-9a-f]{56}$/);
    expect(STATE_TOKEN_NAME_HEX).toBe("6e6174696c6c657261");
    expect(scripts.stateTokenUnit).toBe(scripts.policyId + "6e6174696c6c657261");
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
