// The create decision, in one place.
//
// Building a transaction is not creating a natillera. `built.submit()` answers
// when the provider took the bytes; the transaction may still be dropped, and
// until its state UTxO can be read there is nothing on chain to point at. The
// page therefore reports a create only when all four of these hold, in order:
// the seed is the connected wallet's, the transaction was signed, the submit
// returned a transaction hash, and the natillera the hash claims to have made
// can actually be read. The seed is remembered only then, and it is the same
// seed text the transaction was built from — never a fresh read of the field.
//
// Every failure leaves the previously remembered seed untouched: the browser
// keeps addressing a natillera that exists rather than one that might.
//
// No React and no `@meshsdk/*` here: the flow is given the four things it needs
// and is unit-tested with stubs (see create.test.ts).

import type { ReadOutcome, SeedRef } from "./chain";
import { errorMessage, parseSeedText } from "./format";
import { translate, type Lang } from "./i18n";

/**
 * What the flow needs from a built transaction. Mesh's `BuiltTx` has all of it,
 * and a stub in a test has nothing else.
 */
export type CreateTx = {
  /** The hash of the signed body. Empty or malformed is not evidence of a submit. */
  readonly txHash: string;
  /** The transaction with every witness it needs, or undefined while one is missing. */
  readonly signedTx: string | undefined;
  sign(): Promise<unknown>;
  submit(): Promise<unknown>;
};

/** Everything the create flow asks the page for. */
export type CreateFlowInput = {
  /** The seed field exactly as it stands. `""` is "no seed", not a parse error. */
  seedText: string;
  /** The connected wallet's payment key hash, or null before connecting. */
  keyHash: string | null;
  /** Whether the connected wallet holds that seed UTxO (it is what the create spends). */
  seedIsInWallet: (seed: SeedRef) => Promise<boolean>;
  /** Build the unsigned create transaction for that seed. */
  build: (seed: SeedRef) => Promise<CreateTx>;
  /** Read the natillera back at that same seed, once the transaction was sent. */
  readBack: (seed: SeedRef) => Promise<ReadOutcome>;
  /** Remember the seed that was actually used; called only on a confirmed create. */
  rememberSeed: (seedText: string) => void;
};

/** A transaction hash is 32 bytes of hex; anything else proves nothing. */
const TX_HASH = /^[0-9a-f]{64}$/;

/** `txHash#index`, as a person reads it. */
function shownSeed(seed: SeedRef): string {
  return `${seed.txHash}#${String(seed.outputIndex)}`;
}

/**
 * The sentences of the create flow, built from the one dictionary. Spanish is
 * the default; every function takes the active language.
 */
function messages(lang: Lang) {
  return {
    noSeed: translate(lang, "create.flow.noSeed"),
    badSeed: (seedText: string, reason: string): string =>
      translate(lang, "create.flow.badSeed", { seed: seedText, reason }),
    noWallet: translate(lang, "create.flow.noWallet"),
    foreignSeed: (seed: string): string =>
      translate(lang, "create.flow.foreignSeed", { seed }),
    unsigned: translate(lang, "create.flow.unsigned"),
    noHash: translate(lang, "create.flow.noHash"),
    unconfirmed: (txHash: string, seed: string, reason: string): string =>
      translate(lang, "create.flow.unconfirmed", { hash: txHash, seed, reason }),
    created: (txHash: string): string =>
      translate(lang, "create.flow.created", { hash: txHash }),
  };
}

/** The create flow's sentences in the default language (tests name them). */
export const CREATE_MESSAGES = messages("es");

/**
 * Build, sign, submit, and report a created natillera — or throw the Spanish
 * sentence that says what stopped it. The returned string is the notice to show;
 * it exists only when the natillera is readable at the seed that was used.
 */
export async function createNatillera(
  input: CreateFlowInput,
  lang: Lang = "es",
): Promise<string> {
  const text = messages(lang);
  const seedText = input.seedText.trim();
  if (seedText === "") throw new Error(text.noSeed);
  if (input.keyHash === null) throw new Error(text.noWallet);

  let seed: SeedRef;
  try {
    seed = parseSeedText(seedText, lang);
  } catch (seedError) {
    throw new Error(text.badSeed(seedText, errorMessage(seedError)));
  }

  // Before building: a seed the wallet cannot spend fails inside the builder
  // with the library's own wording, and only after a round trip to the provider.
  if (!(await input.seedIsInWallet(seed))) {
    throw new Error(text.foreignSeed(shownSeed(seed)));
  }

  const built = await input.build(seed);
  await built.sign();
  if (built.signedTx === undefined) throw new Error(text.unsigned);

  await built.submit();
  const txHash = built.txHash.toLowerCase();
  if (!TX_HASH.test(txHash)) throw new Error(text.noHash);

  // The submit proves the provider took the bytes, not that the natillera
  // exists. Read it at the seed that was used; nothing else is evidence.
  const outcome = await input.readBack(seed);
  if (outcome.kind !== "loaded") {
    throw new Error(text.unconfirmed(txHash, seedText, outcome.message));
  }

  input.rememberSeed(seedText);
  return text.created(txHash);
}
