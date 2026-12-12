// Every value this app needs from the environment, read once at load time.
//
// The root `.env` is the project's single configuration file (AGENTS.md, golden
// rule 3): Vite is configured with `envDir: ".."`, so `VITE_*` keys defined in
// `<repo>/.env` reach this module. No key is ever hardcoded here — when none is
// configured the app renders a readable message instead of a blank screen.

/** Networks the builder accepts by name (Mesh's `NetworkInput`). */
export type NetworkName = "preview" | "preprod" | "mainnet";

const NETWORK_NAMES: readonly NetworkName[] = ["preview", "preprod", "mainnet"];

type RawEnv = Record<string, string | undefined>;

const raw = import.meta.env as unknown as RawEnv;

function trimmed(value: string | undefined): string {
  return (value ?? "").trim();
}

const networkInput = trimmed(raw.VITE_CARDANO_NETWORK).toLowerCase();
const networkValid = NETWORK_NAMES.includes(networkInput as NetworkName);

/**
 * The network the UI builds for. Defaults to preprod (the judges' network) when
 * `VITE_CARDANO_NETWORK` is absent; an explicit but unknown value is reported
 * through {@link configErrors} rather than silently replaced.
 */
export const NETWORK: NetworkName = networkValid
  ? (networkInput as NetworkName)
  : "preprod";

/** The Blockfrost-compatible base URL, when it was given explicitly. */
export const PROVIDER_URL = trimmed(raw.VITE_PROVIDER_URL);

/** A Demeter resource key, expanded into its Blockfrost-compatible base URL. */
export const DEMETER_API_KEY = trimmed(raw.VITE_DEMETER_API_KEY);

/**
 * The resource key for VITE_PROVIDER_URL, when that endpoint authenticates with
 * a header. Demeter's current Blockfrost-compatible resources work this way: the
 * endpoint is its own host and the key is not part of the hostname.
 */
export const PROVIDER_KEY = trimmed(raw.VITE_PROVIDER_KEY);

/** Optional: prefill the seed UTxO that identifies the natillera. */
export const CONFIGURED_SEED = trimmed(raw.VITE_NATILLERA_SEED);

/**
 * Optional: the mnemonic behind the demo signer. When it is set the wallet card
 * offers a secondary, clearly-labelled testnet signer, because no CIP-30
 * extension can be installed in the verification browser. It is never shown;
 * the demo signer refuses mainnet (see demoWallet.ts).
 */
export const DEMO_MNEMONIC = trimmed(raw.VITE_DEMO_MNEMONIC);

/** Fallback port the Demeter URL uses. Kept in one place, not spelled per call. */
const DEMETER_API_VERSION = "v0";

/**
 * Problems with the configuration, as sentences a person can act on. Shown in
 * the UI banner; never silence.
 */
export function configErrors(): string[] {
  const errors: string[] = [];
  if (!networkValid && networkInput !== "") {
    errors.push(
      `VITE_CARDANO_NETWORK="${networkInput}" is not a known network. ` +
        `Use one of ${NETWORK_NAMES.join(", ")}; building for "${NETWORK}" until then.`,
    );
  }
  if (PROVIDER_URL === "" && DEMETER_API_KEY === "") {
    errors.push(
      "No read provider configured: reads will fail until the root .env sets " +
        "VITE_PROVIDER_URL (a Blockfrost-compatible base URL) or " +
        "VITE_DEMETER_API_KEY (a Demeter resource key). Restart `just frontend` after editing .env.",
    );
  }
  return errors;
}

/**
 * The base URL the chain provider is built from: an explicit URL wins, else the
 * Demeter URL derived from the resource key. Throws with the actionable message
 * when neither is configured.
 */
export function providerBaseUrl(): string {
  if (PROVIDER_URL !== "") return PROVIDER_URL.replace(/\/+$/, "");
  if (DEMETER_API_KEY !== "") {
    return `https://${DEMETER_API_KEY}.cardano-${NETWORK}.blockfrost-m1.demeter.run/api/${DEMETER_API_VERSION}`;
  }
  throw new Error(
    "No read provider configured. Put VITE_PROVIDER_URL or VITE_DEMETER_API_KEY " +
      "in the root .env and restart `just frontend`.",
  );
}
