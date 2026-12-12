// The bridge between the browser and the off-chain contract library.
//
// Everything protocol-shaped is imported from `@natillera/core`, which Vite and
// tsconfig both alias to `../off-chain/src/natillera.ts` — the browser-safe
// module of the off-chain library (no `node:fs` behind it). Nothing in this
// directory re-implements a validator rule: the UI calls the library's own
// `validate*` functions to decide whether an action is allowed, and shows the
// sentence they throw when it is not.

import {
  BlockfrostProvider,
  deserializeAddress,
  type TxWallet,
} from "@meshsdk/core";
import { NatilleraContract, type NatilleraState } from "@natillera/core";

import { NETWORK, PROVIDER_KEY, providerBaseUrl } from "./config";
import { errorMessage } from "./format";

/** `txHash#index` of the seed UTxO the natillera is parameterised by. */
export type SeedRef = { txHash: string; outputIndex: number };

/** The state as the UI renders it: the datum plus the lovelace locked with it. */
export type LoadedNatillera = { state: NatilleraState; lovelace: bigint };

let provider: BlockfrostProvider | null = null;
let providerUrl = "";
let providerKey = "";

/**
 * One provider for the session. It caches reads (protocol parameters, cost
 * models) and, in Mesh 2.x, keeps the wallet and the builder on the same
 * instance so a submit clears the cache both of them read from.
 *
 * Throws with an actionable sentence when no provider key is configured — the
 * caller shows it instead of leaving the screen blank.
 */
export function chainProvider(): BlockfrostProvider {
  const url = providerBaseUrl();
  const key = PROVIDER_KEY;
  if (provider === null || providerUrl !== url || providerKey !== key) {
    provider = new BlockfrostProvider(url);
    // An endpoint that authenticates with a header (Demeter's current resource
    // shape) gets its key attached to the axios instance Mesh created. The
    // older key-in-hostname shape needs nothing.
    if (key !== "") {
      const axiosInstance = (provider as unknown as {
        _axiosInstance?: { defaults: { headers: { common: Record<string, string> } } };
      })._axiosInstance;
      if (axiosInstance) axiosInstance.defaults.headers.common["project_id"] = key;
    }
    providerUrl = url;
    providerKey = key;
  }
  return provider;
}

/**
 * A wallet that cannot pay. `readState` never touches the wallet (it only reads
 * through the provider), so the read path works before anyone connects — and if
 * a write path is ever reached without a wallet, it fails with this sentence.
 */
const readOnlyWallet: TxWallet = {
  getChangeAddress: async (): Promise<string> => {
    throw new Error(
      "This session is read-only: connect a wallet before building a transaction.",
    );
  },
};

/**
 * The contract bindings for one natillera (identified by its seed UTxO).
 *
 * The wallet is any `TxWallet`: a CIP-30 wallet or the demo signer, which
 * implements the same four methods. Nothing below the UI knows which one it got.
 */
export function natilleraFor(seed: SeedRef, wallet?: TxWallet): NatilleraContract {
  return new NatilleraContract({
    provider: chainProvider(),
    network: NETWORK,
    wallet: wallet ?? readOnlyWallet,
    seed,
  });
}

/** Read the single state UTxO — the whole club — and its lovelace. */
export async function readNatillera(
  seed: SeedRef,
  wallet?: TxWallet,
): Promise<LoadedNatillera> {
  const { state, lovelace } = await natilleraFor(seed, wallet).readState();
  return { state, lovelace };
}

/**
 * Why a natillera could not be read, in the three cases a person can act on:
 * there is no natillera at that seed, there was one and it is closed, or the
 * chain could not be read at all.
 */
export type ReadProblem = {
  readonly kind: "missing" | "closed" | "failed";
  readonly message: string;
};

/** The read either produced the state or explains, in Spanish, which case it is. */
export type ReadOutcome =
  | { readonly kind: "loaded"; readonly loaded: LoadedNatillera }
  | ReadProblem;

/** The three sentences the page shows, so the copy lives in one place. */
export const READ_MESSAGES = {
  missing:
    "No hay ninguna natillera con ese seed UTxO: o no se ha creado todavía, o el seed " +
    "está mal escrito. Revise el seed y vuelva a intentar.",
  closed:
    "Esta natillera está cerrada: su token de estado se quemó y no queda nada por hacer.",
} as const;

/**
 * A Blockfrost-compatible provider answers 404 for an address it has never
 * seen. Mesh turns that into a JSON *string*, not an Error, so the only stable
 * way to read "this address has no history" apart from "the chain is down" is
 * the status in that text. A provider outage never carries a 404.
 */
const NO_HISTORY_STATUS = /"status":\s*404/;

/**
 * Read the state, and say which of the three cases an empty answer is.
 *
 * The library throws one sentence whether the state UTxO never existed or its
 * token was burned, so the two are told apart with an independent question the
 * chain can still answer after a burn: has anything ever happened at the state
 * address? A seed that was never created has no history at all; a closed
 * natillera keeps the history of its create/close transactions. The address is
 * derived from the seed alone, so its history is this natillera's history.
 */
export async function readNatilleraOutcome(
  seed: SeedRef,
  wallet?: TxWallet,
): Promise<ReadOutcome> {
  let contract: NatilleraContract;
  try {
    contract = natilleraFor(seed, wallet);
  } catch (buildError) {
    return {
      kind: "failed",
      message: `No pudimos preparar los validadores: ${errorMessage(buildError)}`,
    };
  }

  try {
    const { state, lovelace } = await contract.readState();
    return { kind: "loaded", loaded: { state, lovelace } };
  } catch (readError) {
    const provider = chainProvider();
    const { stateAddress, stateTokenUnit } = contract.getScripts();
    let history: unknown[];
    try {
      history = await provider.fetchAddressTransactions(stateAddress);
    } catch (historyError) {
      if (!NO_HISTORY_STATUS.test(errorMessage(historyError))) {
        return {
          kind: "failed",
          message:
            "No pudimos leer la cadena, así que no sabemos cómo va esta natillera. " +
            `Revise la red y el proveedor: ${errorMessage(historyError)}`,
        };
      }
      history = [];
    }
    if (history.length === 0) return { kind: "missing", message: READ_MESSAGES.missing };

    // The address has history, so a natillera existed. If no output holds the
    // state token any more, `Cerrar` burned it: the club is closed.
    const tokenUtxos = await provider.fetchAddressUTxOs(stateAddress, stateTokenUnit);
    if (tokenUtxos.length === 0) return { kind: "closed", message: READ_MESSAGES.closed };

    // The state is there and the address has history, so the failure is real:
    // an undecodable datum or a provider hiccup. Report it as such, not as a
    // missing natillera.
    return {
      kind: "failed",
      message: `No pudimos leer el estado de esta natillera: ${errorMessage(readError)}`,
    };
  }
}

/** The payment key hash of a connected wallet: the identity every rule checks. */
export async function walletKeyHash(wallet: TxWallet): Promise<string> {
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) {
    throw new Error(`The wallet address ${address} has no payment key hash.`);
  }
  return pubKeyHash.toLowerCase();
}
