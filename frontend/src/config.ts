// Every value this app needs from the environment, read once at load time.
//
// The root `.env` is the project's single configuration file (AGENTS.md, golden
// rule 3): Vite is configured with `envDir: ".."`, so `VITE_*` keys defined in
// `<repo>/.env` reach this module. No key is ever hardcoded here — when none is
// configured the app renders a readable message instead of a blank screen.

import { translate, type Lang } from "./i18n";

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

/**
 * A read proxy that signs the provider call on the server and takes no key from
 * the browser (the A4 shape). When it is set, the page never sees a key and
 * `VITE_PROVIDER_KEY` is not sent. A URL wins over a proxy, which wins over a
 * Demeter key, so the three shapes are unambiguous.
 */
export const PROVIDER_PROXY = trimmed(raw.VITE_PROVIDER_PROXY);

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
 * v3: the contracts-library Settings instance this deployment is bound to.
 *
 * The natillera spend validator is parameterised by the Settings script hash,
 * so its state address — and the `pause_protocol` that gates `Cobrar` — only
 * exist when this instance is known. The browser cannot read
 * `off-chain/settings.json`, so the instance is identified the way the chain
 * identifies it: by its NFT. `VITE_SETTINGS_POLICY` and
 * `VITE_SETTINGS_TOKEN_NAME` name that NFT, and `VITE_SETTINGS_ADDRESS` is the
 * Settings script address that holds it; the app fetches the UTxO carrying the
 * token from there at runtime.
 *
 * The defaults are the instance launched for this deployment (`settings-init`,
 * see `off-chain/settings.json`): policy id `b293…c43c`, asset name `settings`
 * (`73657474696e6773` hex), and the address derived from that deployment's
 * seed/auth key. The address only differs by network, so mainnet gets its own
 * default. A different deployment overrides all three in the root `.env` — no
 * code edit, and no second configuration file.
 */
export const SETTINGS_POLICY =
  trimmed(raw.VITE_SETTINGS_POLICY) || "b293dcb25b036748ef53e09106843d3997b171a14631115f9b97c43c";

export const SETTINGS_TOKEN_NAME = trimmed(raw.VITE_SETTINGS_TOKEN_NAME) || "73657474696e6773";

export const SETTINGS_ADDRESS =
  trimmed(raw.VITE_SETTINGS_ADDRESS) ||
  (NETWORK === "mainnet"
    ? "addr1wxef8h9jtvpkwj8020sfzp5y85ue0vt359rrzy2lnwtug0qc0mj67"
    : "addr_test1wzef8h9jtvpkwj8020sfzp5y85ue0vt359rrzy2lnwtug0qr80w4m");

/** A Settings NFT policy id is 28 bytes, written as 56 hex characters. */
export function settingsPolicyValid(policy: string = SETTINGS_POLICY): boolean {
  return /^[0-9a-fA-F]{56}$/.test(policy);
}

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
export function configErrors(lang: Lang = "es"): string[] {
  const errors: string[] = [];
  if (!networkValid && networkInput !== "") {
    errors.push(
      translate(lang, "config.badNetwork", {
        found: networkInput,
        names: NETWORK_NAMES.join(", "),
        network: NETWORK,
      }),
    );
  }
  if (PROVIDER_URL === "" && PROVIDER_PROXY === "" && DEMETER_API_KEY === "") {
    errors.push(translate(lang, "config.noProvider"));
  }
  if (!settingsPolicyValid()) {
    errors.push(translate(lang, "config.settingsPolicy", { found: SETTINGS_POLICY }));
  }
  return errors;
}

/**
 * The base URL the chain provider is built from: an explicit URL wins, else the
 * Demeter URL derived from the resource key. Throws with the actionable message
 * when neither is configured.
 */
export function providerBaseUrl(lang: Lang = "es"): string {
  if (PROVIDER_URL !== "") return PROVIDER_URL.replace(/\/+$/, "");
  if (PROVIDER_PROXY !== "") return PROVIDER_PROXY.replace(/\/+$/, "");
  if (DEMETER_API_KEY !== "") {
    return `https://${DEMETER_API_KEY}.cardano-${NETWORK}.blockfrost-m1.demeter.run/api/${DEMETER_API_VERSION}`;
  }
  throw new Error(translate(lang, "config.noProviderThrow"));
}

/**
 * The key sent with the provider call, or `""` when the endpoint needs none.
 *
 * A proxy takes no key by definition, and a Demeter URL carries the key in its
 * hostname, so the header key is only ever sent to an explicit
 * `VITE_PROVIDER_URL`. That keeps a key out of the browser for the proxy shape.
 */
export function providerAuthKey(): string {
  return PROVIDER_URL !== "" ? PROVIDER_KEY : "";
}
