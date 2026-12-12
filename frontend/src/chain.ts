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
  type BrowserWallet,
  type TxWallet,
} from "@meshsdk/core";
import { NatilleraContract, type NatilleraState } from "@natillera/core";

import { NETWORK, PROVIDER_KEY, providerBaseUrl } from "./config";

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

/** The contract bindings for one natillera (identified by its seed UTxO). */
export function natilleraFor(seed: SeedRef, wallet?: BrowserWallet): NatilleraContract {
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
  wallet?: BrowserWallet,
): Promise<LoadedNatillera> {
  const { state, lovelace } = await natilleraFor(seed, wallet).readState();
  return { state, lovelace };
}

/** The payment key hash of a connected wallet: the identity every rule checks. */
export async function walletKeyHash(wallet: BrowserWallet): Promise<string> {
  const address = await wallet.getChangeAddress();
  const { pubKeyHash } = deserializeAddress(address);
  if (!pubKeyHash) {
    throw new Error(`The wallet address ${address} has no payment key hash.`);
  }
  return pubKeyHash.toLowerCase();
}
