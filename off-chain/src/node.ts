import { existsSync, readFileSync, writeFileSync } from "node:fs";

import { config as loadDotenv } from "dotenv";
import {
  BlockfrostProvider,
  customNetwork,
  KoiosProvider,
  type KoiosSupportedNetworks,
  MeshWallet,
  type NetworkInput,
  YaciProvider,
} from "@meshsdk/core";

import { GiftCardContract } from "./contract.js";
import { SubmitApiSubmitter } from "./submitapi.js";
import { chainTime, ProtocolSettings, type SettingsDeployment } from "./settings.js";

// Node-only helpers: reading configuration from the environment, persisting the
// Settings deployment, and wiring up a provider + wallet. Importing this in a
// browser bundle would pull in `node:fs` (via dotenv); frontends import the
// package root ("." → ./contract + ./settings), which already carries the
// bundled blueprint, and build their own BrowserWallet.

const NETWORK_IDS = { preview: 0, preprod: 0, mainnet: 1 } as const;
export type Network = keyof typeof NETWORK_IDS;

// Demeter's Blockfrost-compatible API, authenticated by the key in the hostname.
const demeterUrl = (network: Network, apiKey: string) =>
  `https://${apiKey}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;

// How this project reaches the chain. The choice is driven entirely by the
// shared ../.env, which is the cardano-init interface contract's connection
// seam — this code never names the tool that wrote it:
//
//   • INDEXER_URL set → a local devnet is up (e.g. Yaci DevKit). Use a
//     YaciProvider against its Blockfrost-compatible API; no API key is
//     needed, and the devnet's faucet (YACI_ADMIN_URL) can fund wallets.
//   • INDEXER_URL absent → Demeter's Blockfrost-compatible API, which needs
//     DEMETER_API_KEY.
export type ChainProvider = BlockfrostProvider | KoiosProvider | YaciProvider;

export type ProviderConfig =
  | { kind: "yaci"; url: string; adminUrl?: string }
  | { kind: "blockfrost"; url: string; apiKey?: string }
  | { kind: "koios"; network: KoiosSupportedNetworks; token: string };

/**
 * An optional, separate submitter: a Demeter Submit API resource.
 *
 * A Demeter resource is scoped to one service, so a Submit API key can
 * broadcast transactions but cannot index UTxOs. When set, it replaces only the
 * submission half; the provider above stays the fetcher.
 */
export type SubmitApiConfig = { url: string; apiKey: string };

export type GiftCardEnv = {
  network: Network;
  networkId: 0 | 1;
  provider: ProviderConfig;
  submitApi?: SubmitApiConfig;
  mnemonic: string[];
};

export type EnvResult =
  | { ok: true; env: GiftCardEnv }
  | { ok: false; missing: string[] };

/**
 * Load configuration from the environment. Reads the single root `../.env` —
 * the project's one configuration file, holding the connection details and the
 * secrets alike — without overriding anything already set in `process.env`.
 * A missing file is not an error: the process environment may carry the values.
 *
 * Connecting to a local devnet (INDEXER_URL set): requires MNEMONIC.
 * Connecting to Demeter (INDEXER_URL absent): requires DEMETER_API_KEY and
 * MNEMONIC. Set DEMETER_URL to the resource's own endpoint when Demeter gives
 * you one (it authenticates with a header); leave it empty for the older
 * key-in-hostname form. Setting FETCHER=koios reads through Koios instead,
 * which needs a free KOIOS_TOKEN. CARDANO_NETWORK is preview | preprod |
 * mainnet (default preview).
 *
 * Submitting through a separate Submit API resource is optional: set
 * SUBMIT_API_URL and SUBMIT_API_KEY and every transaction is broadcast there
 * instead of through the provider. Fetching still goes through the provider,
 * because a Submit API cannot index UTxOs.
 */
export function loadEnv(envFile = "../.env"): EnvResult {
  if (existsSync(envFile)) loadDotenv({ path: envFile, override: false });

  const network = (process.env.CARDANO_NETWORK ?? "preview") as Network;
  const mnemonicRaw = process.env.MNEMONIC ?? "";
  const indexerUrl = (process.env.INDEXER_URL ?? "").trim();
  const submitApiUrl = (process.env.SUBMIT_API_URL ?? "").trim();
  const submitApiKey = (process.env.SUBMIT_API_KEY ?? "").trim();

  const missing: string[] = [];
  if (!(network in NETWORK_IDS))
    missing.push("CARDANO_NETWORK (one of preview|preprod|mainnet)");

  // The connection seam, in priority order: a local devnet (INDEXER_URL) wins
  // over Demeter, which wins over Koios when you pin it with FETCHER=koios.
  //
  // Koios is a public indexer with a free, self-service token. It is not the
  // default because it needs that token; Mesh always sends the Authorization
  // header, and Koios rejects a request that carries no valid one.
  const fetcher = (process.env.FETCHER ?? "auto").trim().toLowerCase();
  const demeterKey = (process.env.DEMETER_API_KEY ?? "").trim();
  const activeNetwork = network in NETWORK_IDS ? network : "preview";
  let provider: ProviderConfig;
  if (indexerUrl && fetcher !== "demeter" && fetcher !== "koios") {
    const adminUrl = (process.env.YACI_ADMIN_URL ?? "").trim();
    provider = { kind: "yaci", url: indexerUrl, adminUrl: adminUrl || undefined };
  } else if (fetcher === "koios") {
    const koiosToken = (process.env.KOIOS_TOKEN ?? "").trim();
    if (!koiosToken) missing.push("KOIOS_TOKEN (free token: https://koios.rest/Profile.html)");
    provider = {
      kind: "koios",
      network: activeNetwork === "mainnet" ? "api" : (activeNetwork as KoiosSupportedNetworks),
      token: koiosToken,
    };
  } else {
    if (!demeterKey) missing.push("DEMETER_API_KEY (or a local devnet, or FETCHER=koios)");
    // Two shapes of a Demeter Blockfrost-compatible resource exist: the older
    // one puts the key in the hostname, the current one gives you a URL and
    // authenticates with a header. DEMETER_URL names the second; without it the
    // derived hostname form is kept, so existing configurations still work.
    const demeterKeyUrl = (process.env.DEMETER_URL ?? "").trim();
    provider = demeterKeyUrl
      ? { kind: "blockfrost", url: demeterKeyUrl, apiKey: demeterKey }
      : { kind: "blockfrost", url: demeterUrl(activeNetwork, demeterKey) };
  }

  // An optional Submit API resource needs its key to be useful.
  if (submitApiUrl && !submitApiKey)
    missing.push("SUBMIT_API_KEY (SUBMIT_API_URL is set)");

  // ...and it has to serve the same network the transactions are built for.
  // Demeter names the network in the resource host, so the mismatch is
  // detectable; catching it here beats a rejected submission later.
  const submitNetwork = submitApiUrl.match(/cardano-(preview|preprod|mainnet)\./);
  const networkName = network in NETWORK_IDS ? network : "preview";
  if (submitNetwork && submitNetwork[1] !== networkName)
    missing.push(
      `SUBMIT_API_URL serves ${submitNetwork[1]} but CARDANO_NETWORK is ${networkName} (leave SUBMIT_API_URL empty to submit through the fetcher)`,
    );

  // A signing wallet is needed in both modes.
  if (!mnemonicRaw.trim()) missing.push("MNEMONIC");
  if (missing.length > 0) return { ok: false, missing };

  return {
    ok: true,
    env: {
      network,
      networkId: NETWORK_IDS[network],
      provider,
      submitApi: submitApiUrl ? { url: submitApiUrl, apiKey: submitApiKey } : undefined,
      mnemonic: mnemonicRaw.trim().split(/\s+/),
    },
  };
}

/** Construct the chain provider described by the resolved environment. */
export function createProvider(config: ProviderConfig): ChainProvider {
  if (config.kind === "yaci") {
    // Two-arg form wires up the faucet/topup admin API when available.
    return config.adminUrl
      ? new YaciProvider(config.url, config.adminUrl)
      : new YaciProvider(config.url);
  }
  if (config.kind === "koios") {
    // The (network, token) form: Koios rejects a request that carries no valid
    // Authorization header, which the bare-URL form sends.
    return new KoiosProvider(config.network, config.token);
  }
  // A URL (not a project id) selects Mesh's custom-endpoint mode, which sends
  // no auth header at all. A Demeter resource on its own host authenticates
  // with one, so attach it to the instance Mesh created.
  const provider = new BlockfrostProvider(config.url);
  if (config.apiKey) {
    const axiosInstance = (provider as unknown as {
      _axiosInstance?: { defaults: { headers: { common: Record<string, string> } } };
    })._axiosInstance;
    if (!axiosInstance) {
      throw new Error(
        "blockfrost: cannot attach the resource key — Mesh's provider shape changed",
      );
    }
    axiosInstance.defaults.headers.common["project_id"] = config.apiKey;
  }
  return provider;
}

/**
 * The network to build for. A public network is known by name. A local
 * devnet is described as a `customNetwork` with its own slot clock (it
 * restarts with a new genesis): its slot length and epoch length from the
 * indexer's `/genesis` when it serves one (else 1 s slots), and its start from
 * the latest block's time and slot.
 */
export async function resolveNetwork(
  env: GiftCardEnv,
  provider: ChainProvider,
): Promise<NetworkInput> {
  if (env.provider.kind !== "yaci") return env.network;

  let slotLengthMs = 1000;
  let epochLength = 432000;
  let magic: number | undefined;
  try {
    const genesis = await provider.get("genesis");
    if (Number(genesis?.slot_length) > 0) slotLengthMs = Number(genesis.slot_length) * 1000;
    if (Number(genesis?.epoch_length) > 0) epochLength = Number(genesis.epoch_length);
    if (Number.isSafeInteger(genesis?.network_magic)) magic = genesis.network_magic;
  } catch {
    // No genesis endpoint (Yaci Store): keep the devnet default of 1 s slots.
  }
  const block = await provider.get("blocks/latest");
  const slot = Number(block?.slot);
  const time = Number(block?.time);
  if (!Number.isFinite(slot) || !Number.isFinite(time)) {
    throw new Error("The devnet returned no latest block to derive its slot timing");
  }
  return customNetwork({
    name: "devnet",
    magic,
    systemStart: time * 1000 - slot * slotLengthMs,
    slotLengthMs,
    epochLength,
  });
}

/**
 * Where the Settings deployment is persisted. It names public chain data (a
 * seed UTxO and a key hash), so committing it is safe; it is per network, and
 * a reset devnet needs a fresh `just settings-init`.
 */
export const DEPLOYMENT_FILE = "settings.json";

export function loadDeployment(path = DEPLOYMENT_FILE): SettingsDeployment | null {
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as SettingsDeployment;
}

export function saveDeployment(
  deployment: SettingsDeployment,
  path = DEPLOYMENT_FILE,
): void {
  writeFileSync(path, `${JSON.stringify(deployment, null, 2)}\n`);
}

/**
 * Wire up a provider (Yaci devnet or Demeter, per the environment) and a
 * mnemonic-backed MeshWallet. The wallet is initialized and ready to use.
 */
export async function createWalletFromEnv(env: GiftCardEnv): Promise<{
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  // The wallet and the contracts share this one provider object on purpose:
  // MeshWallet reads its UTxOs through the provider's shared cache (kept for
  // 10 s), and a submit clears that cache, so the next build sees the UTxOs
  // the last one spent as gone.
  const provider = createProvider(env.provider);
  // Submit through the separate Submit API resource when one is configured;
  // fetching always stays with the provider.
  const submitter = env.submitApi ? new SubmitApiSubmitter(env.submitApi) : provider;
  const wallet = new MeshWallet({
    networkId: env.networkId,
    fetcher: provider,
    submitter,
    key: { type: "mnemonic", words: env.mnemonic },
  });
  await wallet.init();
  return { wallet, provider };
}

/**
 * Wire up the provider, the wallet, the Settings instance in `deployment`, and
 * a GiftCardContract gated by it. Backend convenience; a frontend constructs
 * ProtocolSettings / GiftCardContract directly with its own wallet.
 */
export async function createGiftCardContractFromEnv(options: {
  env: GiftCardEnv;
  deployment: SettingsDeployment;
}): Promise<{
  contract: GiftCardContract;
  settings: ProtocolSettings;
  wallet: MeshWallet;
  provider: ChainProvider;
}> {
  const { env, deployment } = options;
  const { wallet, provider } = await createWalletFromEnv(env);
  const network = await resolveNetwork(env, provider);

  const settings = new ProtocolSettings({ provider, wallet, network, deployment });
  const contract = new GiftCardContract({
    provider,
    network,
    wallet,
    settings: settings.ref,
  });

  return { contract, settings, wallet, provider };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until a submitted tx is on chain (its outputs are queryable). Indexers
 * return 404 for a not-yet-included tx, so errors are retried. With `address`,
 * also wait until that address lists the tx's outputs: a public indexer can
 * serve a tx before its address index catches up, and the next command would
 * see a stale wallet.
 */
export async function waitForTx(
  provider: ChainProvider,
  txHash: string,
  address?: string,
  timeoutMs = 180_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      if (
        (await provider.fetchUTxOs(txHash)).length > 0 &&
        (address === undefined ||
          (await provider.fetchAddressUTxOs(address)).some((u) => u.input.txHash === txHash))
      )
        return;
    } catch {
      // not indexed yet
    }
    await wait(2000);
  }
  throw new Error(`tx ${txHash} was not confirmed in time`);
}

/**
 * Wait until the chain (its latest block) reaches `time` (POSIX ms), so a
 * validity range starting there is accepted.
 */
export async function waitUntil(
  provider: ChainProvider,
  time: number,
  timeoutMs = 600_000,
): Promise<void> {
  const ms = time - Date.now();
  if (ms > 0) await wait(ms);
  const deadline = Date.now() + timeoutMs;
  while ((await chainTime(provider)) < time) {
    if (Date.now() > deadline) throw new Error("the chain did not advance in time");
    await wait(2000);
  }
}

/**
 * On a local Yaci devnet, fund an address from the built-in faucet so a fresh
 * wallet has something to spend. No-op on Demeter (use a pre-funded wallet
 * there). Requires YACI_ADMIN_URL to have been published to ../.env by the
 * devnet's `just dev`.
 *
 * `ada` is the amount in **ADA** (Yaci's topup unit), not lovelace.
 */
export async function topupOnDevnet(
  provider: ChainProvider,
  address: string,
  ada: string,
): Promise<boolean> {
  if (provider instanceof YaciProvider) {
    await provider.addressTopup(address, ada);
    return true;
  }
  return false;
}
