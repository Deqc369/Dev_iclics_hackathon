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
 * The sentences of the create flow. Spanish, in `usted`, one word per concept:
 * seed UTxO, billetera, transacción, natillera, guardar, enviar.
 */
export const CREATE_MESSAGES = {
  noSeed:
    "Falta el seed UTxO. Pegue el hash de la transacción y el índice del output " +
    "(`<64 hex>#<índice>`): es lo que identifica la natillera que va a crear.",
  badSeed: (seedText: string, reason: string): string =>
    `El seed UTxO «${seedText}» no sirve: ${reason}`,
  noWallet: "Conecte una billetera: la natillera se crea con la llave de esa billetera.",
  foreignSeed: (seed: string): string =>
    `El seed UTxO ${seed} no está en la billetera conectada. La creación gasta ese UTxO, ` +
    "así que tiene que ser uno que esta billetera pueda gastar: revise el seed o conecte " +
    "la billetera que lo tiene.",
  unsigned:
    "La transacción se armó pero no quedó firmada, así que no se envió y la natillera no " +
    "se creó. No se guardó ningún seed.",
  noHash:
    "El envío no devolvió el hash de la transacción, así que no podemos afirmar que la " +
    "natillera exista. No se guardó ningún seed.",
  unconfirmed: (txHash: string, seed: string, reason: string): string =>
    `La transacción ${txHash} se envió, pero la natillera todavía no se puede leer con el ` +
    `seed ${seed}: ${reason} No se guardó ningún seed. Cuando la transacción aparezca en ` +
    "la cadena, pegue el seed y cargue el estado.",
  created: (txHash: string): string =>
    `Natillera creada: la transacción ${txHash} se envió y el estado ya se lee con el seed ` +
    "que guardamos en este navegador.",
} as const;

/**
 * Build, sign, submit, and report a created natillera — or throw the Spanish
 * sentence that says what stopped it. The returned string is the notice to show;
 * it exists only when the natillera is readable at the seed that was used.
 */
export async function createNatillera(input: CreateFlowInput): Promise<string> {
  const seedText = input.seedText.trim();
  if (seedText === "") throw new Error(CREATE_MESSAGES.noSeed);
  if (input.keyHash === null) throw new Error(CREATE_MESSAGES.noWallet);

  let seed: SeedRef;
  try {
    seed = parseSeedText(seedText);
  } catch (seedError) {
    throw new Error(CREATE_MESSAGES.badSeed(seedText, errorMessage(seedError)));
  }

  // Before building: a seed the wallet cannot spend fails inside the builder
  // with the library's own wording, and only after a round trip to the provider.
  if (!(await input.seedIsInWallet(seed))) {
    throw new Error(CREATE_MESSAGES.foreignSeed(shownSeed(seed)));
  }

  const built = await input.build(seed);
  await built.sign();
  if (built.signedTx === undefined) throw new Error(CREATE_MESSAGES.unsigned);

  await built.submit();
  const txHash = built.txHash.toLowerCase();
  if (!TX_HASH.test(txHash)) throw new Error(CREATE_MESSAGES.noHash);

  // The submit proves the provider took the bytes, not that the natillera
  // exists. Read it at the seed that was used; nothing else is evidence.
  const outcome = await input.readBack(seed);
  if (outcome.kind !== "loaded") {
    throw new Error(CREATE_MESSAGES.unconfirmed(txHash, seedText, outcome.message));
  }

  input.rememberSeed(seedText);
  return CREATE_MESSAGES.created(txHash);
}
