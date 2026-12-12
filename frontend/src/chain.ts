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
  type UTxO,
} from "@meshsdk/core";
import {
  NatilleraContract,
  type NatilleraSettingsInput,
  type NatilleraState,
} from "@natillera/core";

import {
  NETWORK,
  SETTINGS_ADDRESS,
  SETTINGS_POLICY,
  SETTINGS_TOKEN_NAME,
  providerAuthKey,
  providerBaseUrl,
} from "./config";
import { errorMessage } from "./format";
import { translate, type Lang } from "./i18n";
import {
  pickSettingsUtxo,
  settingsPaused,
  settingsUnit,
  type SettingsStatus,
} from "./settings";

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
export function chainProvider(lang: Lang = "es"): BlockfrostProvider {
  const url = providerBaseUrl(lang);
  const key = providerAuthKey();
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
    throw new Error(translate("es", "chain.readOnly"));
  },
};

/**
 * The Settings UTxO this session read, if any. One fetch feeds both the pause
 * banner and — as the reference input — `Cobrar`, so there is no second copy of
 * the flag and no second chain read for the same UTxO.
 */
let settingsUtxo: UTxO | null = null;

/**
 * The Settings reference `NatilleraContract` needs at construction. v3 made the
 * Settings script hash a parameter of the spend validator, so without this the
 * state address is unknown and every flow refuses. The policy/token/address
 * come from configuration; the UTxO is attached once it has been read.
 */
function settingsInput(): NatilleraSettingsInput {
  const configured = {
    policyId: SETTINGS_POLICY,
    tokenName: SETTINGS_TOKEN_NAME,
    address: SETTINGS_ADDRESS,
  };
  return settingsUtxo === null ? configured : { ...configured, utxo: settingsUtxo };
}

/**
 * Read the Settings instance from the chain: the UTxO at the Settings address
 * that carries the Settings NFT. The browser has no `settings.json` to read, so
 * this is the only way it learns the pause flag — and the UTxO it finds is the
 * one the contract later attaches as a reference input. Never throws: a
 * provider failure is a status the page explains in Spanish.
 */
export async function readSettings(lang: Lang = "es"): Promise<SettingsStatus> {
  const unit = settingsUnit({ policyId: SETTINGS_POLICY, tokenName: SETTINGS_TOKEN_NAME });
  try {
    const provider = chainProvider(lang);
    const utxos = await provider.fetchAddressUTxOs(SETTINGS_ADDRESS, unit);
    const utxo = pickSettingsUtxo(utxos, unit);
    if (utxo === null) return { kind: "missing" };
    settingsUtxo = utxo;
    return { kind: "loaded", paused: settingsPaused(utxo) === true };
  } catch (settingsError) {
    return { kind: "failed", error: errorMessage(settingsError) };
  }
}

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
    settings: settingsInput(),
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

/**
 * The two read sentences, built from the one dictionary. Spanish is the default;
 * the page passes the active language through `readNatilleraOutcome`.
 */
function readMessages(lang: Lang) {
  return {
    missing: translate(lang, "chain.readMissing"),
    closed: translate(lang, "chain.readClosed"),
  };
}

/** The read sentences in the default language. */
export const READ_MESSAGES = readMessages("es");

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
  lang: Lang = "es",
): Promise<ReadOutcome> {
  const copy = readMessages(lang);
  let contract: NatilleraContract;
  try {
    contract = natilleraFor(seed, wallet);
  } catch (buildError) {
    return {
      kind: "failed",
      message: translate(lang, "chain.prepareFailed", { error: errorMessage(buildError) }),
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
          message: translate(lang, "chain.readFailed", { error: errorMessage(historyError) }),
        };
      }
      history = [];
    }
    if (history.length === 0) return { kind: "missing", message: copy.missing };

    // The address has history, so a natillera existed. If no output holds the
    // state token any more, `Cerrar` burned it: the club is closed.
    const tokenUtxos = await provider.fetchAddressUTxOs(stateAddress, stateTokenUnit);
    if (tokenUtxos.length === 0) return { kind: "closed", message: copy.closed };

    // The state is there and the address has history, so the failure is real:
    // an undecodable datum or a provider hiccup. Report it as such, not as a
    // missing natillera.
    return {
      kind: "failed",
      message: translate(lang, "chain.stateFailed", { error: errorMessage(readError) }),
    };
  }
}

/** The payment key hash of a connected wallet: the identity every rule checks. */
export async function walletKeyHash(wallet: TxWallet, lang: Lang = "es"): Promise<string> {
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) {
    throw new Error(translate(lang, "chain.noPaymentKey", { address }));
  }
  return pubKeyHash.toLowerCase();
}
