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
  resolveScriptHash,
  serializeAddressObj,
  spend,
  stringToHex,
  TxBuilder,
  type TxWallet,
  type UTxO,
} from "@meshsdk/core";

import {
  type Blueprint,
  bundledBlueprint,
  findValidator,
  type GiftCardProvider,
  LANGUAGE_VERSION,
} from "./contract.js";

// Core, framework-agnostic bindings for the natillera protocol (see
// ../spec/natillera.md). This module has no Node-only dependencies (no `fs`),
// so it is safe to import in a browser frontend as well as a backend.
//
// Two on-chain validators make a natillera one object on chain:
//
//   • `state_token` (mint)  — parameterised by the seed UTxO. It mints the one
//     state token when that UTxO is spent (I2: one-shot), and burns it in
//     `Cerrar` (I1).
//   • `natillera` (spend)   — parameterised by that policy id. Its datum is the
//     whole club (roster, order, round, who paid, who collected); its redeemer
//     is what a spend may do: Aportar | Cobrar | Reordenar | Cerrar.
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
export const STATE_TOKEN_NAME = "natillera";

/** `state_token_name` as the hex asset name Mesh uses in a unit. */
export const STATE_TOKEN_NAME_HEX = stringToHex(STATE_TOKEN_NAME);

/** I8: commission is in basis points of the round pot (100% = 10000). */
export const BASIS_POINTS = 10_000n;

/** I8: the commission can never exceed 10% of the pot. */
export const MAX_COMMISSION_BPS = 1_000n;

/**
 * The field order of the on-chain `Natillera` datum, exactly as the blueprint
 * lists it (`natillera/Natillera`). Changing this order silently changes what
 * the validator reads, so tests assert it against the blueprint.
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
] as const;

/** Constructor indices of `natillera/Redeemer`, as the blueprint states them. */
export const REDEEMER_INDEX = {
  aportar: 0,
  cobrar: 1,
  reordenar: 2,
  cerrar: 3,
} as const;

/** Constructor indices of `state_token/Action`, as the blueprint states them. */
export const STATE_TOKEN_ACTION_INDEX = { mint: 0, burn: 1 } as const;

/** A reference to the seed UTxO that parameterises a natillera. */
export type SeedUtxo = { txHash: string; outputIndex: number };

/** The whole natillera state, as the on-chain `Natillera` datum holds it. */
export type NatilleraState = {
  /** The key hash that keeps the notebook (may change the order). */
  organizer: string;
  /** The roster, fixed at creation. */
  members: string[];
  /** The turn order: a permutation of `members`. */
  order: string[];
  /** Lovelace per member per round. */
  contribution: bigint;
  /** 0..1000 basis points of the round pot. */
  commissionBps: bigint;
  /** 1..length(members) while open, length(members) + 1 once finished. */
  round: bigint;
  /**
   * Who already took the pot, as the deployed validator writes it.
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
};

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

/** `Natillera` as Plutus data: `Constr 0` with the blueprint's eight fields. */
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
  const [organizer, members, order, contribution, commissionBps, round, collected, contributed] =
    datum?.fields ?? [];
  return {
    organizer: bytesValue(organizer, "organizer"),
    members: listValue(members, "members"),
    order: listValue(order, "order"),
    contribution: intValue(contribution, "contribution"),
    commissionBps: intValue(commissionBps, "commission_bps"),
    round: intValue(round, "round"),
    collected: listValue(collected, "collected"),
    contributed: listValue(contributed, "contributed"),
  };
}

function redeemer(index: number, fields: PlutusValue[] = []): PlutusConstr {
  return { constructor: index, fields };
}

/** `Aportar` (0): a member pays its contribution. */
export function aportarRedeemer(): PlutusConstr {
  return redeemer(REDEEMER_INDEX.aportar);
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

/**
 * The Create rules of `spec/natillera.md`: at least three unique members, a
 * positive contribution, a commission within the cap, and an order that is a
 * permutation of the roster. Refuses rather than clamps.
 */
export function validateCreateParams(params: {
  members: string[];
  order: string[];
  contribution: bigint;
  commissionBps: bigint;
}): void {
  const { members, order, contribution, commissionBps } = params;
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

/** I3/I4: the signing member may pay once, in an open round. Returns the next datum. */
export function validateContribute(state: NatilleraState, signer: string): NatilleraState {
  const memberCount = state.members.length;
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
  return { ...state, contributed: [...state.contributed, signer] };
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
 * I10: a reorder needs the organizer plus a strict majority of the members, a
 * permutation of the roster, and must leave every collected turn in place.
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
  const taken = state.collected.length;
  for (let index = 0; index < taken; index += 1) {
    if (newOrder[index] !== state.order[index]) {
      throw new Error(
        `Reorder cannot change a turn already collected: position ${index + 1} ` +
          `is "${state.order[index]}" but the new order has "${newOrder[index]}".`,
      );
    }
  }
  for (const key of state.collected) {
    const from = state.order.indexOf(key);
    const to = newOrder.indexOf(key);
    if (from !== to) {
      throw new Error(
        `Reorder cannot move "${key}", who already collected; it stays at ` +
          `position ${from + 1} (the new order puts it at ${to + 1}).`,
      );
    }
  }
  return { ...state, order: newOrder };
}

/** Close rules: every round paid, and no contribution pending in the round. */
export function validateClose(state: NatilleraState): void {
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
};

export type CreateNatilleraParams = {
  /** The roster: at least 3 unique verification key hashes (hex, 28 bytes). */
  members: string[];
  /** The initial turn order: a permutation of `members`. */
  order: string[];
  /** Lovelace per member per round; must be greater than 0. */
  contribution: bigint;
  /** Basis points of the round pot; 0..1000. */
  commissionBps: bigint;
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

  constructor(input: NatilleraContractInput) {
    this.provider = input.provider;
    this.wallet = input.wallet;
    this.network = input.network;
    this.seed = input.seed;
    this.builder = new TxBuilder({ network: input.network, provider: input.provider });
    // The seed is the only parameter of the mint policy; the policy id is then
    // the only parameter of the spend validator. Both are derived here so every
    // flow addresses the same two scripts and the same state UTxO.
    const validators = getBundledNatilleraValidators();
    const stateTokenScript = applyParamsToScript(
      validators.stateToken,
      [outputReference(input.seed.txHash, input.seed.outputIndex)],
      "JSON",
    );
    const policyId = resolveScriptHash(stateTokenScript, NATILLERA_LANGUAGE_VERSION);
    const natilleraScript = applyParamsToScript(validators.natillera, [policyId]);
    this.scripts = {
      stateTokenScript,
      policyId,
      stateTokenUnit: policyId + STATE_TOKEN_NAME_HEX,
      natilleraScript,
      stateAddress: this.builder.scriptAddress({
        code: natilleraScript,
        version: NATILLERA_LANGUAGE_VERSION,
      }),
    };
  }

  /** The parameterised scripts, policy id and state address (pure). */
  getScripts(): NatilleraScripts {
    return this.scripts;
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
   */
  async create(params: CreateNatilleraParams): Promise<BuiltTx> {
    // Fail closed before touching the wallet or the network.
    validateCreateParams(params);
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
      order: params.order,
      contribution: params.contribution,
      commissionBps: params.commissionBps,
      round: 1n,
      collected: [],
      contributed: [],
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
   * who must be the payer. The datum changes only `contributed`.
   */
  async contribute(): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    const { changeAddress } = await this.builder.readPayer(this.wallet);
    // I3: the same key the wallet signs with is the member being credited.
    const signer = paymentKeyHash(changeAddress);
    const next = validateContribute(state, signer);

    return this.builder.build(
      [
        this.stateSpend(utxo, aportarRedeemer()),
        guard.pubKey({ keyHash: signer, label: "member" }),
        // I4: exactly one contribution more than the state UTxO holds.
        this.stateOutput(next, lovelace + state.contribution),
      ],
      { payer: this.wallet },
    );
  }

  /**
   * Collect (`Cobrar`): pay the current turn `contribution * n - commission`,
   * pay the organizer the commission when non-zero, and keep the rest locked.
   */
  async collect(): Promise<BuiltTx> {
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
   * Reorder (`Reordenar`): replace the future turn order. The organizer always
   * signs; `approvers` are the member signatures collected off-chain. Refuses
   * unless the organizer plus a strict majority of members sign, the new order
   * is a permutation of the roster, and no collected turn moves.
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
   * Close (`Cerrar`): burn the state token once every round is paid, and return
   * everything left to the organizer. No value may stay at the validator.
   */
  async close(): Promise<BuiltTx> {
    const { utxo, state, lovelace } = await this.readState();
    validateClose(state);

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
        output({
          address: this.addressFor(state.organizer),
          value: { lovelace },
          label: "organizer",
        }),
      ],
      { payer: this.wallet },
    );
  }
}
