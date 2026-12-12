// A signing wallet for the demo, and nothing else.
//
// No CIP-30 extension can be installed in the verification browser, so the
// connect-and-sign path could never be exercised there. This module builds the
// same `TxWallet` the CIP-30 path gives the contract library, from a mnemonic
// kept in the page's configuration (`VITE_DEMO_MNEMONIC`), so no caller has to
// branch on which wallet it holds: `NatilleraContract` and the builder read
// `getChangeAddress`, `getUtxos`, `signTx` and `submitTx` — the four CIP-30
// methods — and get the same answers.
//
// It is a testnet-only affordance. A mnemonic compiled into a public bundle is
// public, so this signer refuses mainnet outright: that refusal is the one place
// a mistake here would cost real money, and it is a hard stop, not a warning.
//
// `@meshsdk/core` is imported dynamically, only when the signer is actually
// built: the refusal rule (and its test) never needs the Mesh module graph.

import type { BlockfrostProvider, MeshFormatWallet } from "@meshsdk/core";

import type { NetworkName } from "./config";

/** What the demo signer needs: the words, the network, and the chain provider. */
export type DemoWalletInput = {
  readonly mnemonic: string;
  readonly network: NetworkName;
  readonly provider: BlockfrostProvider;
};

/** The sentence the demo signer refuses mainnet with, or `null` elsewhere. */
export function demoSignerRefusal(network: NetworkName): string | null {
  if (network !== "mainnet") return null;
  return (
    "La firma de demostración se niega a trabajar en mainnet: la llave está guardada en " +
    "la configuración de esta página, así que cualquiera que la lea puede gastar, y un " +
    "error aquí cuesta dinero real. Use una billetera CIP-30 en mainnet."
  );
}

/** Mesh's network id for a network name (0 testnet, 1 mainnet). */
export function demoNetworkId(network: NetworkName): 0 | 1 {
  return network === "mainnet" ? 1 : 0;
}

/**
 * Build the demo signer. Refuses mainnet before touching the mnemonic or the
 * provider, so the refusal is neither bypassable by configuration nor hidden
 * behind a network call.
 */
export async function createDemoWallet(input: DemoWalletInput): Promise<MeshFormatWallet> {
  const refusal = demoSignerRefusal(input.network);
  if (refusal !== null) throw new Error(refusal);

  const words = input.mnemonic.trim().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) {
    throw new Error(
      "La firma de demostración necesita las palabras de VITE_DEMO_MNEMONIC en la " +
        "configuración; no hay ninguna.",
    );
  }

  const { MeshWallet } = await import("@meshsdk/core");
  const wallet = new MeshWallet({
    networkId: demoNetworkId(input.network),
    fetcher: input.provider,
    submitter: input.provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();

  // Exactly the CIP-30 surface the contract library calls, with the same
  // signatures, so the page never knows which of the two wallets it holds.
  return {
    getChangeAddress: (): Promise<string> => wallet.getChangeAddress(),
    getUtxos: () => wallet.getUtxos(),
    signTx: (tx: string, partialSign?: boolean): Promise<string> =>
      wallet.signTx(tx, partialSign),
    submitTx: (tx: string): Promise<string> => wallet.submitTx(tx),
  };
}
