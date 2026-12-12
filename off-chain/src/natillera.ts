import {
  applyParamsToScript,
  type BuiltTx,
  deserializeAddress,
  deserializeDatum,
  guard,
  mint,
  type NetworkInput,
  networkConfig,
  output,
  outputReference,
  pubKeyAddress,
  referenceInput,
  resolveScriptHash,
  serializeAddressObj,
  spend,
  stringToHex,
  TxBuilder,
  type TxWallet,
  type UTxO,
  validity,
} from "@meshsdk/core";
import { SETTINGS_TOKEN_NAME } from "@contracts-library/meshjs";

import {
  type Blueprint,
  bundledBlueprint,
  findSettingsUtxo,
  findValidator,
  type GiftCardProvider,
  LANGUAGE_VERSION,
  type SettingsRef,
} from "./contract.js";
import { type SettingsDeployment, settingsRefFor } from "./settings.js";

// Core, framework-agnostic bindings for the natillera protocol (see
// ../spec/natillera.md). This module has no Node-only dependencies (no `fs`),
// so it is safe to import in a browser frontend as well as a backend.
//
// Two on-chain validators make a natillera one object on chain:
//
//   • `state_token` (mint)  — parameterised by the seed UTxO. It mints the one
//     state token when that UTxO is spent (I2: one-shot), and burns it in
//     `Cerrar` (I1).
//   • `natillera` (spend)   — parameterised by that policy id, the seed, and the
//     contracts-library Settings script hash. Its datum is the whole club
//     (roster, order, round, who paid, who collected); its redeemer is what a
//     spend may do: Aportar | Cobrar | Reordenar | Cerrar | Cancelar, and
//     `Cobrar` also reads `pause_protocol` from a Settings reference input (v3)
//     and refuses to pay the pot while it is `True`.
//
// The datum and redeemer encodings below are the CIP-57 blueprint's: the field
// order of `natillera/Natillera` and the constructor indices of
// `natillera/Redeemer` and `state_token/Action`. `natillera.test.ts` pins both
// against the bundled blueprint, so this file cannot drift from the validators.
//
// Money rules: every check that the validator would make *before* the value
// moves is also made here, and a transaction is refused rather than built with
// a silently clamped or guessed amount. The on-chain rules stay authoritative;
// this is fail-closed duplication, not a replacement.

/** Plutus language version the natillera validators are compiled to. */
export const NATILLERA_LANGUAGE_VERSION = LANGUAGE_VERSION;

/** Asset name of the state token (fixed on chain in `natillera_helpers`). */
export const STATE_TOKEN_NAME = "natillera3";

/** `state_token_name` as the hex asset name Mesh uses in a unit. */
export const STATE_TOKEN_NAME_HEX = stringToHex(STATE_TOKEN_NAME);

/** C2: every commitment is exactly this many bytes. */
export const COMMITMENT_BYTES = 32;

/**
 * C1: how long a round lasts when the caller does not say, in milliseconds
 * (30 days). It is stored in the datum as `round_duration` and every collect
 * adds it to `deadline`.
 */
export const DEFAULT_ROUND_DURATION_MS = 30n * 24n * 60n * 60n * 1000n;

/** I8: commission is in basis points of the round pot (100% = 10000). */
export const BASIS_POINTS = 10_000n;

/** I8: the commission can never exceed 10% of the pot. */
export const MAX_COMMISSION_BPS = 1_000n;

/**
 * The field order of the on-chain `Natillera` datum, exactly as the blueprint
 * lists it (`natillera/Natillera`). Changing this order silently changes what
 * the validator reads, so tests assert it against the blueprint.
 *
 * The first eight fields are the v1 ABI; the last four are the v2 additions
 * (C1: `deadline`/`round_duration`, C2: `commitments`/`order` drawn, A3: `bond`).
 */
export const NATILLERA_FIELDS = [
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
] as const;

/** Constructor indices of `natillera/Redeemer`, as the blueprint states them. */
export const REDEEMER_INDEX = {
  aportar: 0,
  cobrar: 1,
  reordenar: 2,
  cerrar: 3,
  cancelar: 4,
} as const;

/** Constructor indices of `state_token/Action`, as the blueprint states them. */
export const STATE_TOKEN_ACTION_INDEX = { mint: 0, burn: 1 } as const;

/** A reference to the seed UTxO that parameterises a natillera. */
export type SeedUtxo = { txHash: string; outputIndex: number };

/**
 * One member's commitment: the member's key hash and the 32-byte value it sent
 * with its first contribution (C2). On chain this is `(VerificationKeyHash,
 * ByteArray)`, encoded as a Plutus tuple.
 */
export type Commitment = readonly [member: string, commitment: string];

/** The whole natillera state, as the on-chain `Natillera` datum holds it. */
export type NatilleraState = {
  /** The key hash that keeps the notebook (may change the order). */
  organizer: string;
  /** The roster, fixed at creation. */
  members: string[];
  /**
   * The turn order: a permutation of `members`. Empty until round 1 is fully
   * contributed, because v2 draws it from the commitments (C2).
   */
  order: string[];
  /** Lovelace per member per round. */
  contribution: bigint;
  /** 0..1000 basis points of the round pot. */
  commissionBps: bigint;
  /** 1..length(members) while open, length(members) + 1 once finished. */
  round: bigint;
  /**
   * Who already took the pot, as the validator writes it.
   *
   * The order is **newest first**. `collect` compares the whole next datum
   * against the validator's own `list.push(collected, payee)`, and in Aiken's
   * stdlib `push` prepends (`[elem, ..self]`), so newest-first is the accepted
   * order. It is part of the on-chain ABI: changing it changes the script hash
   * and therefore the state address, stranding every running natillera. Read it
   * as a set; see `validateReorder` and `spec/natillera.md`.
   */
  collected: string[];
  /** Who paid in the current round. */
  contributed: string[];
  /**
   * C1: POSIX time in milliseconds at which the open round may be cancelled,
   * plus `roundDuration` on every collect. Optional in this type only so the
   * v1- shaped literals in callers keep compiling: a datum read from chain
   * always has it, and a missing value encodes as `0`, which the validator
   * rejects on every redeemer.
   */
  deadline?: bigint;
  /** C1: how much each collect advances `deadline` (milliseconds). */
  roundDuration?: bigint;
  /** C2: each member's commitment, one per member once round 1 is complete. */
  commitments?: Commitment[];
  /** A3: per-member bond, paid together with the round-1 contribution. */
  bond?: bigint;
};

/** The parameterised scripts and derived identifiers of one natillera. */
export type NatilleraScripts = {
  /** Compiled code of `state_token` with the seed UTxO applied. */
  stateTokenScript: string;
  /** The policy id of the state token (also the parameter of the spend script). */
  policyId: string;
  /** The full asset unit of the state token (policy id + hex name). */
  stateTokenUnit: string;
  /** Compiled code of the `natillera` spend validator, parameterised by the policy id. */
  natilleraScript: string;
  /** The address of the single state UTxO. */
  stateAddress: string;
  /**
   * v3: the contracts-library Settings script hash this natillera is bound to.
   * It is the second parameter of the spend validator (after the state-token
   * policy id), so a different Settings instance is a different state address.
   */
  settingsPolicyId: string;
};

/**
 * The Settings NFT policy the validator is parameterised with when no instance
 * is configured. It is 28 zero bytes: no token can ever exist under it, so a
 * natillera built on it would be uncollectable -- which is why every flow
 * refuses instead (see `requireSettings`).
 */
export const NO_SETTINGS_POLICY_ID = "00".repeat(28);

/**
 * v3: the contracts-library Settings instance this natillera reads
 * `pause_protocol` from. Either the deployment saved by `settings-init` (from
 * ./settings.ts, the same shape the gift card uses) or the bare script hash and
 * UTxO of an instance.
 */
export type NatilleraSettingsInput = {
  /** The deployment from `settings.json`; its script hash is a script parameter. */
  deployment?: SettingsDeployment;
  /** The Settings NFT policy id, when the deployment is not at hand. */
  policyId?: string;
  /** The Settings NFT asset name (hex). Defaults to the library's `settings`. */
  tokenName?: string;
  /** The Settings script address, when the deployment is not at hand. */
  address?: string;
  /** The Settings UTxO to read. Looked up on chain when omitted. */
  utxo?: UTxO;
};

/** What a resolved Settings input gives the builder. */
export type ResolvedSettings = {
  ref: SettingsRef;
  utxo?: UTxO;
};

/**
 * Resolve `NatilleraSettingsInput` to the reference the script is parameterised
 * by and the UTxO `Cobrar` reads. `null` when nothing is configured: the
 * contract then describes no usable natillera and every flow refuses.
 */
export function resolveSettings(
  input: NatilleraSettingsInput | undefined,
  networkId: 0 | 1,
): ResolvedSettings | null {
  if (input === undefined) return null;
  if (input.deployment !== undefined) {
    return { ref: settingsRefFor(input.deployment, networkId), utxo: input.utxo };
  }
  const policyId = input.policyId;
  if (policyId === undefined || !/^[0-9a-fA-F]{56}$/.test(policyId)) {
    throw new Error(
      "`settings` needs either a `deployment` (from settings.json) or a 56-hex-character " +
        "`policyId`; got " +
        (policyId === undefined ? "neither" : `policyId "${policyId}"`) +
        ".",
    );
  }
  const tokenName = input.tokenName ?? SETTINGS_TOKEN_NAME;
  const address = input.address;
  if (address === undefined && input.utxo === undefined) {
    throw new Error(
      "`settings` needs an `address` or a `utxo`: without one there is nowhere to look " +
        "for the Settings UTxO that `Cobrar` reads pause_protocol from.",
    );
  }
  return {
    ref: { policyId: policyId.toLowerCase(), tokenName, address: address ?? "" },
    utxo: input.utxo,
  };
}

/**
 * The Settings UTxO as a **reference input**: read without spending it. The
 * validator resolves it with `protocol_settings.read`, which only looks at
 * `reference_inputs`, so any other part kind would leave the read empty and
 * `Cobrar` would fail closed.
 */
export function settingsReferencePart(utxo: UTxO) {
  return referenceInput({ utxo, label: "settings" });
}

// ------------------------------ ENCODING -------------------------------------
// The "JSON" Plutus-data form (the detailed schema): constructors are
// `{ constructor, fields }`, byte strings `{ bytes }`, integers `{ int }`, lists
// `{ list }`. It is exactly what `deserializeDatum` returns, so a datum round
// trips through `natilleraToPlutusData` / `natilleraFromPlutusData` unchanged,
// and it is accepted by the builder as `{ type: "JSON", content }`.

type PlutusValue =
  | { bytes: string }
  | { int: number | bigint }
  | { list: PlutusValue[] }
  | PlutusConstr;

type PlutusConstr = { constructor: number | bigint; fields: PlutusValue[] };

/** A constructor index, or null for any other value (as in ./settings.ts). */
function constrIndex(value: PlutusValue | undefined): number | null {
  const index = (value as { constructor?: unknown } | undefined)?.constructor;
  return typeof index === "number" || typeof index === "bigint" ? Number(index) : null;
}

function bytesValue(value: PlutusValue | undefined, what: string): string {
  const bytes = (value as { bytes?: unknown } | undefined)?.bytes;
  if (typeof bytes !== "string" || !/^[0-9a-f]*$/.test(bytes)) {
    throw new Error(`Natillera datum field "${what}" must be a byte string`);
  }
  return bytes;
}

function intValue(value: PlutusValue | undefined, what: string): bigint {
  const int = (value as { int?: unknown } | undefined)?.int;
  if (typeof int !== "number" && typeof int !== "bigint") {
    throw new Error(`Natillera datum field "${what}" must be an integer`);
  }
  return BigInt(int);
}

function listValue(value: PlutusValue | undefined, what: string): string[] {
  const list = (value as { list?: unknown } | undefined)?.list;
  if (!Array.isArray(list)) {
    throw new Error(`Natillera datum field "${what}" must be a list`);
  }
  return list.map((item, index) => bytesValue(item, `${what}[${index}]`));
}

/**
 * A `List<(VerificationKeyHash, ByteArray)>`: each entry is an Aiken **tuple**,
 * which the CIP-57 blueprint describes as `{ "dataType": "list", "items": [..] }`
 * — i.e. Plutus *list* data with two elements, **not** a `Constr 0` pair. Getting
 * this wrong is invisible to a decoder that mirrors the encoder and only shows up
 * when the validator tries to decode the datum, so `natillera.test.ts` pins the
 * shape against the blueprint and against Mesh's own encoder.
 */
function commitmentsValue(
  value: PlutusValue | undefined,
  what: string,
): Commitment[] {
  const list = (value as { list?: unknown } | undefined)?.list;
  if (!Array.isArray(list)) {
    throw new Error(`Natillera datum field "${what}" must be a list`);
  }
  return list.map((item, index) => {
    const pair = (item as { list?: unknown } | undefined)?.list;
    if (!Array.isArray(pair) || pair.length !== 2) {
      throw new Error(
        `Natillera datum field "${what}[${index}]" must be a member/commitment pair ` +
          "encoded as a two-element list",
      );
    }
    return [
      bytesValue(pair[0], `${what}[${index}].0`),
      bytesValue(pair[1], `${what}[${index}].1`),
    ] as const;
  });
}

/** C1: the deadline of a datum (0 when a v1-shaped literal left it out). */
export function deadlineOf(state: NatilleraState): bigint {
  return state.deadline ?? 0n;
}

/** C1: the round duration of a datum (0 when a v1-shaped literal left it out). */
export function roundDurationOf(state: NatilleraState): bigint {
  return state.roundDuration ?? 0n;
}

/** C2: the commitments of a datum (none when a v1-shaped literal left them out). */
export function commitmentsOf(state: NatilleraState): Commitment[] {
  return state.commitments ?? [];
}

/** A3: the bond of a datum (0 when a v1-shaped literal left it out). */
export function bondOf(state: NatilleraState): bigint {
  return state.bond ?? 0n;
}

/**
 * `Natillera` as Plutus data: `Constr 0` with the blueprint's twelve fields.
 *
 * The four v2 fields fall back to `0`/`[]` when the caller built a v1-shaped
 * literal; such a datum never reaches the chain, because the validator requires
 * `deadline > 0` and `round_duration > 0` on every redeemer.
 */
export function natilleraToPlutusData(state: NatilleraState): PlutusConstr {
  return {
    constructor: 0,
    fields: [
      { bytes: state.organizer },
      { list: state.members.map((key) => ({ bytes: key })) },
      { list: state.order.map((key) => ({ bytes: key })) },
      { int: state.contribution },
      { int: state.commissionBps },
      { int: state.round },
      { list: state.collected.map((key) => ({ bytes: key })) },
      { list: state.contributed.map((key) => ({ bytes: key })) },
      { int: deadlineOf(state) },
      { int: roundDurationOf(state) },
      {
        // Aiken tuple: two-element list data (see the blueprint's `Tuple`), not
        // a Constr. The validator decodes this field as `List<(VKH, ByteArray)>`.
        list: commitmentsOf(state).map(([member, commitment]) => ({
          list: [{ bytes: member }, { bytes: commitment }],
        })),
      },
      { int: bondOf(state) },
    ],
  };
}

/** Decode the `Natillera` datum; throws naming the field that does not fit. */
export function natilleraFromPlutusData(value: unknown): NatilleraState {
  const datum = value as PlutusConstr | undefined;
  if (constrIndex(datum) !== 0) {
    throw new Error(
      "The natillera datum is not a Natillera record (expected constructor 0).",
    );
  }
  const [
    organizer,
    members,
    order,
    contribution,
    commissionBps,
    round,
    collected,
    contributed,
    deadline,
    roundDuration,
    commitments,
    bond,
  ] = datum?.fields ?? [];
  return {
    organizer: bytesValue(organizer, "organizer"),
    members: listValue(members, "members"),
    order: listValue(order, "order"),
    contribution: intValue(contribution, "contribution"),
    commissionBps: intValue(commissionBps, "commission_bps"),
    round: intValue(round, "round"),
    collected: listValue(collected, "collected"),
    contributed: listValue(contributed, "contributed"),
    deadline: intValue(deadline, "deadline"),
    roundDuration: intValue(roundDuration, "round_duration"),
    commitments: commitmentsValue(commitments, "commitments"),
    bond: intValue(bond, "bond"),
  };
}

function redeemer(index: number, fields: PlutusValue[] = []): PlutusConstr {
  return { constructor: index, fields };
}

/**
 * `Aportar` (0): a member pays its contribution. In round 1 it carries the
 * member's 32-byte commitment (C2); from round 2 on the field is empty.
 */
export function aportarRedeemer(commitment = ""): PlutusConstr {
  return redeemer(REDEEMER_INDEX.aportar, [{ bytes: commitment }]);
}

/** `Cobrar` (1): the current turn is paid the pot. */
export function cobrarRedeemer(): PlutusConstr {
  return redeemer(REDEEMER_INDEX.cobrar);
}

/** `Reordenar { order }` (2): the future turn order is replaced. */
export function reordenarRedeemer(order: string[]): PlutusConstr {
  return redeemer(REDEEMER_INDEX.reordenar, [
    { list: order.map((key) => ({ bytes: key })) },
  ]);
}

/** `Cerrar` (3): the state token is burned and the remainder returned. */
export function cerrarRedeemer(): PlutusConstr {
  return redeemer(REDEEMER_INDEX.cerrar);
}

/** `Cancelar` (4): the open round is refunded after the deadline (C1). */
export function cancelarRedeemer(): PlutusConstr {
  return redeemer(REDEEMER_INDEX.cancelar);
}

/** `state_token/Action::Mint` (0). */
export function mintStateTokenAction(): PlutusConstr {
  return redeemer(STATE_TOKEN_ACTION_INDEX.mint);
}

/** `state_token/Action::Burn` (1). */
export function burnStateTokenAction(): PlutusConstr {
  return redeemer(STATE_TOKEN_ACTION_INDEX.burn);
}

/** Wrap detailed Plutus data as the builder's `JSON` input. */
function jsonData(data: PlutusConstr): { type: "JSON"; content: object } {
  return { type: "JSON", content: data };
}

// ------------------------------ THE DRAW (C2) --------------------------------
// The turn order is a pure function of the commitments and the seed UTxO, so
// anyone can recompute it and check that the transaction that completed round 1
// wrote the only order it could have written:
//
//   key(m) = sha2_256( commitment(m) || seed.txHash || uint64be(seed.index) || m )
//   order  = members sorted by key(m) ascending, ties broken by m ascending
//
// SHA-256 is implemented here (and in the validator) instead of pulled from a
// library so this module stays dependency-free and works in a browser: the
// implementation is pinned against Web Crypto in `natillera.test.ts`.

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** SHA-256 of `bytes`, as 32 bytes. */
export function sha256(bytes: Uint8Array): Uint8Array {
  const h = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  const padded = new Uint8Array(
    Math.ceil((bytes.length + 9) / 64) * 64,
  );
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const bitLength = bytes.length * 8;
  for (let index = 0; index < 8; index += 1) {
    padded[padded.length - 1 - index] = (bitLength / 2 ** (8 * index)) & 0xff;
  }

  const w = new Uint32Array(64);
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const at = offset + index * 4;
      w[index] =
        ((padded[at]! << 24) |
          (padded[at + 1]! << 16) |
          (padded[at + 2]! << 8) |
          padded[at + 3]!) >>>
        0;
    }
    for (let index = 16; index < 64; index += 1) {
      const s0 =
        rotr(w[index - 15]!, 7) ^ rotr(w[index - 15]!, 18) ^ (w[index - 15]! >>> 3);
      const s1 =
        rotr(w[index - 2]!, 17) ^ rotr(w[index - 2]!, 19) ^ (w[index - 2]! >>> 10);
      w[index] = (w[index - 16]! + s0 + w[index - 7]! + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, hh] = h as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    for (let index = 0; index < 64; index += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[index]! + w[index]!) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0]! + a) >>> 0;
    h[1] = (h[1]! + b) >>> 0;
    h[2] = (h[2]! + c) >>> 0;
    h[3] = (h[3]! + d) >>> 0;
    h[4] = (h[4]! + e) >>> 0;
    h[5] = (h[5]! + f) >>> 0;
    h[6] = (h[6]! + g) >>> 0;
    h[7] = (h[7]! + hh) >>> 0;
  }

  const out = new Uint8Array(32);
  h.forEach((word, index) => {
    out[index * 4] = (word >>> 24) & 0xff;
    out[index * 4 + 1] = (word >>> 16) & 0xff;
    out[index * 4 + 2] = (word >>> 8) & 0xff;
    out[index * 4 + 3] = word & 0xff;
  });
  return out;
}

/** Hex helper: bytes as lowercase hex. */
export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Hex helper: lowercase hex as bytes; throws on anything else. */
export function hexToBytes(hex: string): Uint8Array {
  if (!/^([0-9a-fA-F]{2})*$/.test(hex)) {
    throw new Error(`Expected a hex byte string, got "${hex}".`);
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  }
  return bytes;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** The seed's output index as 8 big-endian bytes, as the validator writes it. */
function uint64be(value: number): Uint8Array {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`A seed output index must be a non-negative integer; got ${value}.`);
  }
  const bytes = new Uint8Array(8);
  let remaining = value;
  for (let index = 7; index >= 0; index -= 1) {
    bytes[index] = remaining & 0xff;
    remaining = Math.floor(remaining / 256);
  }
  return bytes;
}

/** C2: one member's sort key, exactly as `order_key` computes it on chain. */
export function orderKey(
  commitment: string,
  seed: SeedUtxo,
  member: string,
): string {
  return bytesToHex(
    sha256(
      concatBytes(
        hexToBytes(commitment),
        hexToBytes(seed.txHash),
        uint64be(seed.outputIndex),
        hexToBytes(member),
      ),
    ),
  );
}

/**
 * C2: the turn order the commitments imply for this seed. Pure and total: every
 * member must have exactly one commitment, otherwise it throws (the validator
 * only ever calls its own version when round 1 is complete).
 */
export function computeOrder(
  commitments: Commitment[],
  seed: SeedUtxo,
  members: string[],
): string[] {
  const byKey = new Map(commitments.map(([member, value]) => [member, value]));
  const keys = new Map(
    members.map((member) => {
      const commitment = byKey.get(member);
      if (commitment === undefined) {
        throw new Error(
          `No commitment for member "${member}"; the draw needs one per member.`,
        );
      }
      return [member, orderKey(commitment, seed, member)] as const;
    }),
  );
  return [...members].sort((left, right) => {
    const leftKey = keys.get(left)!;
    const rightKey = keys.get(right)!;
    if (leftKey !== rightKey) return leftKey < rightKey ? -1 : 1;
    if (left === right) return 0;
    return left < right ? -1 : 1;
  });
}

/** C2: a fresh 32-byte commitment, from the platform's CSPRNG. */
export function randomCommitment(): string {
  const bytes = new Uint8Array(COMMITMENT_BYTES);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

// ------------------------------ ARITHMETIC -----------------------------------
// I8, in the validator's own formula:
//   commission = contribution * member_count * commission_bps / 10000
//   payout     = contribution * member_count - commission
// Integer division truncates toward zero, which is what Aiken's `/` does and
// what `bigint` division does.


/**
 * Lovelace parked in the state UTxO on top of the minimum coin, returned to the
 * organizer at `Cerrar`.
 *
 * Why it has to exist: `Cobrar` must leave the exact change, `pot - payout -
 * fee`, at the script. Every collect also grows the datum by one key hash, so
 * the minimum coin that output needs goes up by roughly 140 000 lovelace each
 * round. With a minimal state UTxO the change falls below the new minimum and
 * the ledger rejects the collect with `less than the N it needs` — found on
 * preprod, not by any test. A buffer above the largest round's minimum keeps
 * every round payable, and `Cerrar` gives the remainder back.
 */
export const STATE_RENT_BUFFER = 5_000_000n;

/** I8: the organizer's fee for one round, in lovelace (truncating division). */
export function commissionOf(
  contribution: bigint,
  memberCount: number | bigint,
  commissionBps: bigint,
): bigint {
  return (contribution * BigInt(memberCount) * commissionBps) / BASIS_POINTS;
}

/** I8: what the turn's member receives, in lovelace. */
export function payoutOf(
  contribution: bigint,
  memberCount: number | bigint,
  commissionBps: bigint,
): bigint {
  return contribution * BigInt(memberCount) - commissionOf(contribution, memberCount, commissionBps);
}

/** The round pot: every member's contribution. */
export function roundPotOf(state: NatilleraState): bigint {
  return state.contribution * BigInt(state.members.length);
}

// ------------------------------ VALIDATION -----------------------------------

function unique(list: string[]): string[] {
  return [...new Set(list)];
}

function duplicateOf(list: string[]): string | null {
  const seen = new Set<string>();
  for (const item of list) {
    if (seen.has(item)) return item;
    seen.add(item);
  }
  return null;
}

/** A verification key hash is 28 bytes, i.e. 56 hex characters. */
const KEY_HASH = /^[0-9a-fA-F]{56}$/;

/**
 * Fail closed on anything that is not a key hash. The datum field is
 * `VerificationKeyHash` and the validator reads 28 bytes out of it, so an
 * address, a bech32 string or a 29-byte key would either be refused deep inside
 * Mesh's encoder (`INVALID_DATA: Malformed bytes field in Plutus data`) or — for
 * a hex string of the wrong length — produce a datum no member can sign for.
 * Naming the field and the fix here is the difference between a build error and
 * a mystery.
 */
function validateKeyHash(what: string, value: string): void {
  if (!KEY_HASH.test(value)) {
    throw new Error(
      `${what} must be a 28-byte verification key hash (56 hex characters); got ` +
        `"${value}". If you have an address, pass its payment key hash ` +
        "(deserializeAddress(address).pubKeyHash), not the address itself.",
    );
  }
}

/**
 * The v2 fields of a create, with the documented defaults filled in. The
 * defaults are derived from the v1 arguments so a caller that only passes the
 * four original ones keeps working (and gets a v2 natillera):
 *
 *   • `roundDuration` — 30 days (`DEFAULT_ROUND_DURATION_MS`).
 *   • `bond`          — one contribution per member (A3).
 *   • `deadline`      — now + `roundDuration` (C1).
 */
export function resolveCreateParams(params: {
  contribution: bigint;
  roundDuration?: bigint;
  bond?: bigint;
  deadline?: bigint;
  now?: bigint;
}): { roundDuration: bigint; bond: bigint; deadline: bigint } {
  const roundDuration = params.roundDuration ?? DEFAULT_ROUND_DURATION_MS;
  const bond = params.bond ?? params.contribution;
  const now = params.now ?? BigInt(Date.now());
  const deadline = params.deadline ?? now + roundDuration;
  return { roundDuration, bond, deadline };
}

/**
 * The Create rules of `spec/natillera.md`: at least three unique members, a
 * positive contribution, a commission within the cap, an order that is a
 * permutation of the roster, a positive round duration and deadline, and a
 * non-negative bond.
 *
 * `order` is still checked but no longer written: since v2 the on-chain order is
 * drawn from the commitments (C2), so a natillera is created with an empty
 * `order`. The parameter stays in the signature (and is validated) so the v1
 * call signature keeps working.
 */
export function validateCreateParams(params: {
  members: string[];
  order: string[];
  contribution: bigint;
  commissionBps: bigint;
  roundDuration?: bigint;
  bond?: bigint;
  deadline?: bigint;
  now?: bigint;
}): void {
  const { members, order, contribution, commissionBps } = params;
  const { roundDuration, bond, deadline } = resolveCreateParams(params);
  if (members.length < 3) {
    throw new Error(
      `A natillera needs at least 3 members; got ${members.length}. ` +
        "Add member key hashes (each 28 bytes, hex).",
    );
  }
  const duplicate = duplicateOf(members);
  if (duplicate !== null) {
    throw new Error(
      `Members must be unique; "${duplicate}" appears more than once. Remove the duplicate.`,
    );
  }
  // A member is a key hash, not an address: the datum field is a
  // VerificationKeyHash and `Aportar` requires that member's signature.
  members.forEach((member, index) => {
    validateKeyHash(`Member #${index + 1}`, member);
  });
  if (contribution <= 0n) {
    throw new Error(
      `Contribution must be greater than 0 lovelace; got ${contribution}. ` +
        "Every member pays that amount every round.",
    );
  }
  if (commissionBps < 0n || commissionBps > MAX_COMMISSION_BPS) {
    throw new Error(
      `Commission must be between 0 and ${MAX_COMMISSION_BPS} basis points (0%–10%); ` +
        `got ${commissionBps}.`,
    );
  }
  validateOrder(order, members);
  if (roundDuration <= 0n) {
    throw new Error(
      `Round duration must be greater than 0 milliseconds; got ${roundDuration}.`,
    );
  }
  if (deadline <= 0n) {
    throw new Error(
      `Deadline must be a positive POSIX time in milliseconds; got ${deadline}.`,
    );
  }
  if (bond < 0n) {
    throw new Error(`Bond must be zero or more lovelace; got ${bond}.`);
  }
}

/** I10: `order` holds every member exactly once (a permutation of `members`). */
export function validateOrder(order: string[], members: string[]): void {
  if (order.length !== members.length) {
    throw new Error(
      `Order must be a permutation of the members; got ${order.length} entries ` +
        `for ${members.length} members.`,
    );
  }
  const duplicate = duplicateOf(order);
  if (duplicate !== null) {
    throw new Error(
      `Order must be a permutation of the members; "${duplicate}" appears more than once.`,
    );
  }
  for (const key of order) {
    if (!members.includes(key)) {
      throw new Error(
        `Order must be a permutation of the members; "${key}" is not a member.`,
      );
    }
  }
  for (const key of members) {
    if (!order.includes(key)) {
      throw new Error(
        `Order must be a permutation of the members; "${key}" is missing from the order.`,
      );
    }
  }
}

/**
 * I3/I4/C2/A3: the signing member may pay once, in an open round. Returns the
 * next datum.
 *
 * In round 1 the member must bring a 32-byte `commitment` (C2) and pays the bond
 * along with the contribution (A3). From round 2 the commitment must be empty
 * and only the contribution is added. `seed` is needed to draw the order in the
 * transaction that completes round 1.
 */
export function validateContribute(
  state: NatilleraState,
  signer: string,
  commitment = "",
  seed?: SeedUtxo,
): NatilleraState {
  const memberCount = state.members.length;
  const firstRound = state.round === 1n;
  if (!state.members.includes(signer)) {
    throw new Error(
      `Only a member can contribute; "${signer}" is not in the roster. ` +
        "Sign with a member key.",
    );
  }
  if (state.round < 1n || state.round > BigInt(memberCount)) {
    throw new Error(
      `Round ${state.round} is not open; valid rounds are 1..${memberCount}.`,
    );
  }
  if (state.contribution <= 0n) {
    throw new Error(
      `The datum states a contribution of ${state.contribution} lovelace; ` +
        "a contribution must be greater than 0.",
    );
  }
  if (state.contributed.includes(signer)) {
    throw new Error(
      `Member "${signer}" already contributed in round ${state.round}; ` +
        "each member pays once per round.",
    );
  }
  if (firstRound) {
    if (!/^([0-9a-fA-F]{2})*$/.test(commitment) || commitment.length !== COMMITMENT_BYTES * 2) {
      throw new Error(
        `A round-1 contribution needs a ${COMMITMENT_BYTES}-byte commitment ` +
          `(hex); got "${commitment}".`,
      );
    }
  } else if (commitment !== "") {
    throw new Error(
      "Only a round-1 contribution carries a commitment; the draw is already done.",
    );
  }

  // Append, as v1 did. `contributed` and `commitments` are *sets* on chain: the
  // validator accepts any order, precisely so an appending builder (this one)
  // and a prepending one (Aiken's `list.push`) both work. Only `collected` has
  // an order that is part of the ABI.
  const commitments = firstRound
    ? [...commitmentsOf(state), [signer, commitment] as const]
    : commitmentsOf(state);
  const completedRoundOne = firstRound && commitments.length === memberCount;
  let order = state.order;
  if (completedRoundOne) {
    if (seed === undefined) {
      throw new Error(
        "This contribution completes round 1, so the turn order must be drawn: " +
          "pass the seed UTxO that parameterises the natillera.",
      );
    }
    order = computeOrder(commitments, seed, state.members);
  }
  return {
    ...state,
    order,
    contributed: [...state.contributed, signer],
    commitments,
    deadline: deadlineOf(state),
    roundDuration: roundDurationOf(state),
    bond: bondOf(state),
  };
}

/** I5/I6: the round is complete and its turn has not collected. Returns the plan. */
export function validateCollect(state: NatilleraState): {
  payee: string;
  commission: bigint;
  payout: bigint;
  pot: bigint;
  next: NatilleraState;
} {
  const memberCount = state.members.length;
  if (state.round < 1n || state.round > BigInt(memberCount)) {
    throw new Error(
      `Round ${state.round} is not open; valid rounds are 1..${memberCount}.`,
    );
  }
  const payee = state.order[Number(state.round - 1n)];
  if (payee === undefined || !state.members.includes(payee)) {
    throw new Error(
      `Round ${state.round} has no member at position ${state.round} in the order.`,
    );
  }
  if (state.contributed.length !== memberCount) {
    const paid = state.members.filter((m) => state.contributed.includes(m)).length;
    throw new Error(
      `Round ${state.round} is not fully paid: ${paid} of ${memberCount} members ` +
        "contributed. Collect after every member has paid.",
    );
  }
  const missing = state.members.filter((m) => !state.contributed.includes(m));
  if (missing.length > 0) {
    throw new Error(
      `Round ${state.round} is not fully paid: "${missing[0]}" has not contributed.`,
    );
  }
  if (state.collected.includes(payee)) {
    throw new Error(
      `Member "${payee}" already collected the pot; each member collects exactly once.`,
    );
  }
  const commission = commissionOf(state.contribution, memberCount, state.commissionBps);
  const payout = payoutOf(state.contribution, memberCount, state.commissionBps);
  if (payout < 0n || commission < 0n) {
    throw new Error(
      `The commission (${commission} lovelace) exceeds the round pot ` +
        `(${roundPotOf(state)} lovelace); check the datum's commission_bps.`,
    );
  }
  return {
    payee,
    commission,
    payout,
    pot: roundPotOf(state),
    next: {
      ...state,
      round: state.round + 1n,
      // Newest first: the deployed validator builds its expected datum with
      // `list.push(collected, payee)`, which prepends in Aiken's stdlib. Both
      // orders agree while `collected` is empty, which is why round 1 was
      // accepted on preprod and round 2 was rejected by the ledger; the script
      // is already on chain, so the builder must match it and not the other way
      // round.
      collected: [payee, ...state.collected],
      contributed: [],
      // C1: the next round's deadline is one round duration later.
      deadline: deadlineOf(state) + roundDurationOf(state),
      roundDuration: roundDurationOf(state),
      commitments: commitmentsOf(state),
      bond: bondOf(state),
    },
  };
}

/**
 * Every key that signs a reorder, as the validator reads `extra_signatories`:
 * the organizer always, plus the member approvals collected off-chain.
 */
export function reorderSigners(state: NatilleraState, approvers: string[]): string[] {
  return unique([state.organizer, ...approvers]);
}

/**
 * C2/A1: the members whose position changes between two orders. Every one of
 * them must sign a reorder.
 */
export function movedMembers(
  currentOrder: string[],
  newOrder: string[],
  members: string[],
): string[] {
  return members.filter((member) => currentOrder.indexOf(member) !== newOrder.indexOf(member));
}

/**
 * I10/A1/C2: a reorder needs the organizer plus a strict majority of the
 * members, a permutation of the roster, every moved member's signature, and it
 * is only possible before the first collect -- that is, once the draw has
 * happened (round 1 complete) and before any round is paid.
 *
 * `signers` is every key that will sign (the organizer included), which is what
 * the validator reads from `extra_signatories`.
 */
export function validateReorder(
  state: NatilleraState,
  newOrder: string[],
  signers: string[],
): NatilleraState {
  const memberCount = state.members.length;
  const participants = unique(signers);
  if (state.round !== 1n || state.collected.length > 0) {
    throw new Error(
      `A reorder is only possible before the first collect: round ${state.round} ` +
        `with ${state.collected.length} collected turn(s) is already running.`,
    );
  }
  if (state.order.length !== memberCount) {
    throw new Error(
      "The order does not exist yet: it is drawn from the commitments when every " +
        "member has made its round-1 contribution.",
    );
  }
  if (!participants.includes(state.organizer)) {
    throw new Error(
      `The organizer must sign a reorder; "${state.organizer}" is missing from the signer list.`,
    );
  }
  const approvals = state.members.filter((m) => participants.includes(m)).length;
  if (approvals * 2 <= memberCount) {
    throw new Error(
      `A reorder needs a strict majority of members to sign: ${approvals} of ` +
        `${memberCount} member signatures is not more than half.`,
    );
  }
  validateOrder(newOrder, state.members);
  // A1: a majority may not move a member's turn without that member's consent.
  const moved = movedMembers(state.order, newOrder, state.members);
  const unsigned = moved.filter((member) => !participants.includes(member));
  if (unsigned.length > 0) {
    const member = unsigned[0]!;
    throw new Error(
      `A member whose turn moves must sign: "${member}" moves from position ` +
        `${state.order.indexOf(member) + 1} to ${newOrder.indexOf(member) + 1} ` +
        "and is not in the signer list.",
    );
  }
  return { ...state, order: newOrder };
}

/**
 * Close rules: every round paid, no contribution pending in the round, and
 * enough value at the script to return every bond (A3). Returns the bond total
 * and the remainder that goes to the organizer.
 */
export function validateClose(
  state: NatilleraState,
  lovelace: bigint,
): { bond: bigint; bondTotal: bigint; remainder: bigint } {
  const memberCount = state.members.length;
  if (state.round <= BigInt(memberCount)) {
    throw new Error(
      `The natillera can only be closed after every round is paid: round ` +
        `${state.round} of ${memberCount}.`,
    );
  }
  if (state.contributed.length > 0) {
    throw new Error(
      `Close requires an empty current round; ${state.contributed.length} ` +
        "contribution(s) are recorded.",
    );
  }
  const bond = bondOf(state);
  const bondTotal = bond * BigInt(memberCount);
  if (lovelace < bondTotal) {
    throw new Error(
      `The state UTxO holds ${lovelace} lovelace, less than the ${bondTotal} ` +
        "lovelace of bonds it owes the members. Refusing to build a close.",
    );
  }
  return { bond, bondTotal, remainder: lovelace - bondTotal };
}

/**
 * C1: the cancel plan. The open round must be incomplete, the transaction's
 * validity range must reach the deadline, and the whole state value is split
 * equally among the members who paid the open round (or among every member when
 * nobody did). The integer-division remainder goes to the first payee, exactly
 * as the validator requires.
 */
export function validateCancel(
  state: NatilleraState,
  lovelace: bigint,
): { payees: string[]; share: bigint; remainder: bigint; deadline: bigint } {
  const memberCount = state.members.length;
  if (state.round < 1n || state.round > BigInt(memberCount)) {
    throw new Error(
      `Round ${state.round} is not open; a finished natillera is closed, not cancelled.`,
    );
  }
  if (state.contributed.length >= memberCount) {
    throw new Error(
      `Round ${state.round} is fully paid: collect it instead of cancelling it.`,
    );
  }
  const deadline = deadlineOf(state);
  if (deadline <= 0n) {
    throw new Error(
      "The datum has no deadline: this natillera cannot be cancelled. " +
        "Only a v2 natillera has one, and it is set at creation.",
    );
  }
  const payees = state.contributed.length === 0 ? state.members : state.contributed;
  const share = lovelace / BigInt(payees.length);
  if (share <= 0n) {
    throw new Error(
      `The state UTxO holds ${lovelace} lovelace, too little to pay ${payees.length} members.`,
    );
  }
  return {
    payees,
    share,
    remainder: lovelace - share * BigInt(payees.length),
    deadline,
  };
}

// ------------------------------ VALIDATORS -----------------------------------

/** The two compiled validators a natillera needs. */
export type NatilleraValidators = {
  /** Compiled code of the `natillera` spend validator. */
  natillera: string;
  /** Compiled code of the `state_token` minting policy. */
  stateToken: string;
};

/** Pull the natillera (spend) and state_token (mint) validators out of a blueprint. */
export function getNatilleraValidators(blueprint: Blueprint): NatilleraValidators {
  return {
    natillera: findValidator(blueprint, "natillera.spend"),
    stateToken: findValidator(blueprint, "state_token.mint"),
  };
}

/**
 * The natillera validators bundled at build time. Throws if none was bundled —
 * build the on-chain component and run the off-chain `just build`.
 */
export function getBundledNatilleraValidators(): NatilleraValidators {
  if (bundledBlueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Build the on-chain component " +
        "(its `just build` writes ../blueprint/plutus.json), then run the " +
        "off-chain `just build`.",
    );
  }
  return getNatilleraValidators(bundledBlueprint);
}

/** Lovelace held by a UTxO, as a bigint. */
export function lovelaceOf(utxo: UTxO): bigint {
  const entry = utxo.output.amount.find((asset) => asset.unit === "lovelace");
  return entry === undefined ? 0n : BigInt(entry.quantity);
}

/** The payment key hash of an address (the key that must sign for it). */
function paymentKeyHash(address: string): string {
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) throw new Error(`Address ${address} has no payment key hash`);
  return pubKeyHash;
}

export type NatilleraContractInput = {
  /** Reads chain state (UTxOs, protocol parameters, cost models) and submits. */
  provider: GiftCardProvider;
  /**
   * The network transactions are built for: "preview", "preprod", "mainnet",
   * or a devnet's `customNetwork(...)`.
   */
  network: NetworkInput;
  /** The wallet that pays, gets the change, and signs. */
  wallet: TxWallet;
  /**
   * The seed UTxO the natillera is created from. It parameterises the state
   * token policy, and so the policy id and the state address: the same seed is
   * what makes `create` and every later flow talk about the same natillera.
   */
  seed: SeedUtxo;
  /**
   * v3: the contracts-library Settings instance whose `pause_protocol` gates the
   * payout. **Required to build anything**: it is a script parameter, so without
   * it the state address is unknown and every flow refuses with a sentence
   * naming what is missing (see `requireSettings`). The generated gift card is
   * bound to the same instance (see ./settings.ts).
   */
  settings?: NatilleraSettingsInput;
};

export type CreateNatilleraParams = {
  /** The roster: at least 3 unique verification key hashes (hex, 28 bytes). */
  members: string[];
  /**
   * The v1 turn order. Still validated, but **not written**: since v2 the order
   * is drawn from the members' commitments when round 1 completes (C2), so the
   * natillera is created with an empty `order`. Kept so the v1 call signature
   * keeps working.
   */
  order: string[];
  /** Lovelace per member per round; must be greater than 0. */
  contribution: bigint;
  /** Basis points of the round pot; 0..1000. */
  commissionBps: bigint;
  /**
   * C1: how long one round lasts, in milliseconds. Default 30 days
   * (`DEFAULT_ROUND_DURATION_MS`). The creation deadline is
   * `now + roundDuration` unless `deadline` is given.
   */
  roundDuration?: bigint;
  /**
   * A3: the bond every member pays with its round-1 contribution. Default: one
   * `contribution`.
   */
  bond?: bigint;
  /** C1: the first round's deadline, in POSIX milliseconds. Default: now + duration. */
  deadline?: bigint;
  /**
   * The seed UTxO, when the caller wants it stated explicitly. It must be the
   * contract's seed: a different one would create a different natillera than
   * the one every other method addresses.
   */
  seed?: SeedUtxo;
};

/**
 * Off-chain bindings for one natillera, seeded by `input.seed`. Every flow
 * returns the built, UNSIGNED transaction: `await built.sign()` then
 * `await built.submit()` (the payer signs; see `BuiltTx.missing` for the keys a
 * multi-party flow still needs).
 */
export class NatilleraContract {
  private readonly provider: GiftCardProvider;
  private readonly wallet: TxWallet;
  private readonly network: NetworkInput;
  private readonly seed: SeedUtxo;
  private readonly builder: TxBuilder;
  private readonly scripts: NatilleraScripts;
  private readonly settings: ResolvedSettings | null;

  constructor(input: NatilleraContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.network = input.network;
    this.seed = input.seed;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    this.settings = resolveSettings(input.settings, this.networkId());
    // The seed is the only parameter of the mint policy; the policy id is then
    // the first parameter of the spend validator, the seed UTxO the second
    // (C2: the draw mixes it into every sort key), and the Settings instance the
    // third and fourth (v3: `Cobrar` reads pause_protocol from it). They are
    // derived here so every flow addresses the same two scripts and the same
    // state UTxO.
    const validators = getBundledNatilleraValidators();
    const seedReference = outputReference(input.seed.txHash, input.seed.outputIndex);
    const stateTokenScript = applyParamsToScript(
      validators.stateToken,
      [seedReference],
      "JSON",
    );
    const policyId = resolveScriptHash(stateTokenScript, NATILLERA_LANGUAGE_VERSION);
    const natilleraScript = applyParamsToScript(
      validators.natillera,
      [
        { bytes: policyId },
        seedReference,
        { bytes: this.settings?.ref.policyId ?? NO_SETTINGS_POLICY_ID },
        { bytes: this.settings?.ref.tokenName ?? SETTINGS_TOKEN_NAME },
      ],
      "JSON",
    );
    this.scripts = {
      stateTokenScript,
      policyId,
      stateTokenUnit: policyId + STATE_TOKEN_NAME_HEX,
      natilleraScript,
      stateAddress: this.builder.scriptAddress({
        code: natilleraScript,
        version: NATILLERA_LANGUAGE_VERSION,
      }),
      settingsPolicyId: this.settings?.ref.policyId ?? NO_SETTINGS_POLICY_ID,
    };
  }

  /** The parameterised scripts, policy id and state address (pure). */
  getScripts(): NatilleraScripts {
    return this.scripts;
  }

  /**
   * v3: the Settings instance this contract reads, or the sentence that says
   * what is missing. Everything that touches the natillera calls it, because the
   * state address is derived from the Settings script hash: building without it
   * would address a natillera nobody can collect from.
   */
  private requireSettings(): ResolvedSettings {
    const settings = this.settings;
    if (settings === null) {
      throw new Error(
        "This natillera needs the contracts-library Settings reference: pass `settings` " +
          "(the deployment saved by `just -f off-chain/Justfile settings-init`, or its " +
          "policy id and UTxO) to NatilleraContract. The Settings script hash is a " +
          "parameter of the natillera validator, so without it neither the state " +
          "address nor the `pause_protocol` that gates `Cobrar` exists.",
      );
    }
    return settings;
  }

  /**
   * v3: the Settings UTxO `Cobrar` reads, as a reference input. Uses the one the
   * caller supplied, else looks it up at the instance's address. Throws when it
   * is not on chain: `Cobrar` fails closed, and building it anyway would only
   * produce a rejected transaction.
   */
  private async settingsUtxo(settings: ResolvedSettings): Promise<UTxO> {
    if (settings.utxo !== undefined) return settings.utxo;
    if (settings.ref.address === "") {
      throw new Error(
        "No Settings UTxO to read: pass `settings.utxo` (or a `settings.address`) so " +
          "`Cobrar` can read pause_protocol from it.",
      );
    }
    const utxo = await findSettingsUtxo(this.provider, settings.ref);
    if (utxo === undefined) {
      throw new Error(
        `Settings UTxO not found at ${settings.ref.address}. Launch it first ` +
          "(`just -f off-chain/Justfile settings-init`) or pass `settings.utxo`.",
      );
    }
    return utxo;
  }

  /** The network id addresses are built for (0 testnet, 1 mainnet). */
  private networkId(): 0 | 1 {
    return networkConfig(this.network).networkId === 1 ? 1 : 0;
  }

  /** A payment address for a key hash (enterprise: payment key only). */
  private addressFor(keyHash: string): string {
    return serializeAddressObj(pubKeyAddress(keyHash), this.networkId());
  }

  /** The spend witness for the single state UTxO, with its redeemer. */
  private stateSpend(utxo: UTxO, redeemerData: PlutusConstr) {
    return spend.plutus({
      utxo,
      script: {
        code: this.scripts.natilleraScript,
        version: NATILLERA_LANGUAGE_VERSION,
      },
      redeemer: { data: jsonData(redeemerData) },
      label: "state",
    });
  }

  /** An output that carries the state token, its datum, and `lovelace`. */
  private stateOutput(state: NatilleraState, lovelace?: bigint) {
    return output({
      address: this.scripts.stateAddress,
      value:
        lovelace === undefined
          ? { [this.scripts.stateTokenUnit]: 1n }
          : { lovelace, [this.scripts.stateTokenUnit]: 1n },
      datum: { type: "inline", data: jsonData(natilleraToPlutusData(state)) },
      label: "state",
    });
  }

  /** The state UTxO: the one output at the state address holding the token. */
  async findStateUtxo(): Promise<UTxO> {
    // v3: the state address is parameterised by the Settings script hash, so
    // without that instance there is no address to look at.
    this.requireSettings();
    const utxos = await this.provider.fetchAddressUTxOs(
      this.scripts.stateAddress,
      this.scripts.stateTokenUnit,
    );
    const withDatum = utxos.filter((utxo) => utxo.output.plutusData !== undefined);
    if (withDatum.length === 0) {
      throw new Error(
        `No natillera state UTxO found at ${this.scripts.stateAddress} holding ` +
          `token ${this.scripts.stateTokenUnit}. Was it created with this seed?`,
      );
    }
    if (withDatum.length > 1) {
      throw new Error(
        `Found ${withDatum.length} natillera state UTxOs at ${this.scripts.stateAddress}; ` +
          "I1 allows exactly one. Refusing to guess which is the club.",
      );
    }
    return withDatum[0]!;
  }

  /** The state UTxO, its decoded datum, and the lovelace locked in it. */
  async readState(): Promise<{ utxo: UTxO; state: NatilleraState; lovelace: bigint }> {
    const utxo = await this.findStateUtxo();
    const state = natilleraFromPlutusData(deserializeDatum(utxo.output.plutusData!));
    return { utxo, state, lovelace: lovelaceOf(utxo) };
  }

  /**
   * Create: spend the seed, mint exactly one state token, and lock the initial
   * state. The organizer is the payer's payment key. Validates every Create
   * rule first, so an invalid natillera never reaches the chain.
   *
   * v2: the initial datum has no `order` (C2 draws it later), no commitments, a
   * `deadline` of `now + roundDuration`, a `roundDuration` (default 30 days) and
   * a `bond` (default one contribution, A3).
   */
  async create(params: CreateNatilleraParams): Promise<BuiltTx> {
    // Fail closed before touching the wallet or the network.
    validateCreateParams(params);
    const { roundDuration, bond, deadline } = resolveCreateParams(params);
    if (
      params.seed !== undefined &&
      (params.seed.txHash !== this.seed.txHash ||
        params.seed.outputIndex !== this.seed.outputIndex)
    ) {
      throw new Error(
        `The seed UTxO ${params.seed.txHash}#${params.seed.outputIndex} is not the one ` +
          `this contract was built for (${this.seed.txHash}#${this.seed.outputIndex}). ` +
          "Create it with the seed the other commands will use.",
      );
    }

    // v3: fail closed before building. A natillera created under a different
    // Settings script hash is a different address, and one created without a
    // Settings instance could never be collected from.
    this.requireSettings();

    const { utxos, changeAddress } = await this.builder.readPayer(this.wallet);
    const seedUtxo = utxos.find(
      (utxo) =>
        utxo.txHash === this.seed.txHash &&
        utxo.outputIndex === this.seed.outputIndex,
    );
    if (seedUtxo === undefined) {
      throw new Error(
        `The seed UTxO ${this.seed.txHash}#${this.seed.outputIndex} is not held by the ` +
          "payer's wallet. The seed must be a UTxO this wallet can spend.",
      );
    }

    const state: NatilleraState = {
      organizer: paymentKeyHash(changeAddress),
      members: params.members,
      // C2: the order is drawn from the commitments when round 1 completes.
      order: [],
      contribution: params.contribution,
      commissionBps: params.commissionBps,
      round: 1n,
      collected: [],
      contributed: [],
      deadline,
      roundDuration,
      commitments: [],
      bond,
    };

    return this.builder.build(
      [
        spend.pubKey({ utxo: seedUtxo, label: "seed" }),
        mint.plutus({
          script: {
            code: this.scripts.stateTokenScript,
            version: NATILLERA_LANGUAGE_VERSION,
          },
          redeemer: { data: jsonData(mintStateTokenAction()) },
          assets: { [STATE_TOKEN_NAME_HEX]: 1n },
          label: "state-token",
        }),
        // The pot starts empty, and the output carries the minimum coin plus a
        // rent buffer: without it the first collect cannot leave a valid state
        // UTxO once the datum grows (see STATE_RENT_BUFFER).
        this.stateOutput(state, STATE_RENT_BUFFER),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Contribute (`Aportar`): add exactly `contribution` from the signing member,
   * who must be the payer. In round 1 the member also sends a 32-byte
   * commitment (C2, generated here when none is given) and pays the bond (A3);
   * the contribution that completes round 1 also writes the drawn order.
   */
  async contribute(commitment?: string): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    // I3: the same key the wallet signs with is the member being credited.
    const signer = paymentKeyHash(changeAddress);
    const firstRound = state.round === 1n;
    const value = commitment ?? (firstRound ? randomCommitment() : "");
    const next = validateContribute(state, signer, value, this.seed);
    // A3: the bond rides along with the round-1 contribution.
    const growth = state.contribution + (firstRound ? bondOf(state) : 0n);

    return this.builder.build(
      [
        this.stateSpend(utxo, aportarRedeemer(value)),
        guard.pubKey({ keyHash: signer, label: "member" }),
        // I4: exactly one contribution (plus the round-1 bond) more than the
        // state UTxO holds.
        this.stateOutput(next, lovelace + growth),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Collect (`Cobrar`): pay the current turn `contribution * n - commission`,
   * pay the organizer the commission when non-zero, and keep the rest locked.
   *
   * v3: the Settings UTxO is attached as a reference input and the validator
   * refuses the payout while `pause_protocol` is `True`. There is no pause check
   * here on purpose: the reference is fetched, not interpreted, so a stale local
   * copy of the flag can never decide whether the pot moves. Without a
   * configured Settings reference this refuses instead of building a transaction
   * the validator would reject.
   */
  async collect(): Promise<BuiltTx> {
    // v3: the Settings reference is what `Cobrar` reads. Refuse before touching
    // the wallet: a `Cobrar` without it is rejected by the validator.
    const settings = this.requireSettings();
    const settingsUtxo = await this.settingsUtxo(settings);
    const { utxo, state, lovelace } = await this.readState();
    const { payee, commission, payout, pot, next } = validateCollect(state);
    const change = lovelace - payout - commission;
    if (change < 0n) {
      throw new Error(
        `The state UTxO holds ${lovelace} lovelace but this round needs ` +
          `${payout} to ${payee} and ${commission} commission (pot ${pot}). ` +
          "Refusing to build an underfunded collect.",
      );
    }
    if (lovelace < pot) {
      throw new Error(
        `The state UTxO holds ${lovelace} lovelace, less than the ${pot} lovelace ` +
          "round pot. Refusing to build a collect that cannot be paid.",
      );
    }

    const parts = [
      this.stateSpend(utxo, cobrarRedeemer()),
      // v3: the Settings UTxO rides along as a REFERENCE input: read, not spent.
      settingsReferencePart(settingsUtxo),
      output({
        address: this.addressFor(payee),
        value: { lovelace: payout },
        label: "payee",
      }),
      // I8: the commission is an exact, separate payment — even when the payee
      // is the organizer, which the validator also requires.
      ...(commission > 0n
        ? [
            output({
              address: this.addressFor(state.organizer),
              value: { lovelace: commission },
              label: "commission",
            }),
          ]
        : []),
      this.stateOutput(next, change),
    ];

    return this.builder.build(parts, { payer: this.wallet });
  }

  /**
   * Reorder (`Reordenar`): replace the turn order, only before the first collect
   * and only once the draw has happened. The organizer always signs; `approvers`
   * are the member signatures collected off-chain, and every member whose
   * position changes must be among them (A1).
   */
  async reorder(newOrder: string[], approvers: string[] = []): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    // The validator reads `extra_signatories`, which holds the required
    // signers we add as guards: the organizer and the approvers.
    const signers = reorderSigners(state, approvers);
    const next = validateReorder(state, newOrder, signers);

    return this.builder.build(
      [
        this.stateSpend(utxo, reordenarRedeemer(newOrder)),
        ...signers.map((keyHash) => guard.pubKey({ keyHash, label: "signer" })),
        // I9: a reorder moves no money.
        this.stateOutput(next, lovelace),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Close (`Cerrar`): burn the state token once every round is paid, return every
   * member's bond (A3), and send the rest -- the untouched seed and the rent
   * buffer -- to the organizer. No value may stay at the validator.
   */
  async close(): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    const { bond, remainder } = validateClose(state, lovelace);

    return this.builder.build(
      [
        this.stateSpend(utxo, cerrarRedeemer()),
        mint.plutus({
          script: {
            code: this.scripts.stateTokenScript,
            version: NATILLERA_LANGUAGE_VERSION,
          },
          redeemer: { data: jsonData(burnStateTokenAction()) },
          assets: { [STATE_TOKEN_NAME_HEX]: -1n },
          label: "state-token",
        }),
        // A3: one exact output per member, the size the validator checks.
        ...(bond > 0n
          ? state.members.map((member) =>
              output({
                address: this.addressFor(member),
                value: { lovelace: bond },
                label: "bond",
              }),
            )
          : []),
        ...(remainder > 0n
          ? [
              output({
                address: this.addressFor(state.organizer),
                value: { lovelace: remainder },
                label: "organizer",
              }),
            ]
          : []),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Cancel (`Cancelar`, C1): the escape hatch for a member who stopped paying.
   * Only valid once the open round's `deadline` has passed and the round is not
   * fully contributed. The whole state value is split equally among the members
   * who paid that round (the validator's own rule), the state token is burned
   * and nothing stays at the script.
   *
   * The deadline is read from the transaction's validity range, so the built
   * transaction carries `from: deadline`; it cannot land before the round is due.
   */
  async cancel(): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    const { payees, share, remainder, deadline } = validateCancel(state, lovelace);

    return this.builder.build(
      [
        this.stateSpend(utxo, cancelarRedeemer()),
        mint.plutus({
          script: {
            code: this.scripts.stateTokenScript,
            version: NATILLERA_LANGUAGE_VERSION,
          },
          redeemer: { data: jsonData(burnStateTokenAction()) },
          assets: { [STATE_TOKEN_NAME_HEX]: -1n },
          label: "state-token",
        }),
        // C1: one exact output per payee, the first one absorbing the
        // integer-division remainder -- the order the validator checks.
        ...payees.map((payee, index) =>
          output({
            address: this.addressFor(payee),
            value: { lovelace: index === 0 ? share + remainder : share },
            label: "refund",
          }),
        ),
        // The lower bound of the validity range is what the validator reads as
        // "the deadline has passed".
        validity({ from: deadline }),
      ],
      { payer: this.wallet },
    );
  }
}
