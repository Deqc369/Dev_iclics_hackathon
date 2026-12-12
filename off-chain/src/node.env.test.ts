import { afterEach, describe, expect, it, vi } from "vitest";

import { loadEnv } from "./node.js";

// The provider seam decides where every transaction is built and read. These
// tests pin the selection order, because a silent change there sends a user to
// the wrong network with real funds. `loadEnv([])` skips the dotenv files so the
// stubs below are the only configuration in play.

const MNEMONIC = "test test test test test test test test test test test test";

// Everything loadEnv() reads. Each test starts from all-empty, so no assertion
// can be satisfied (or broken) by whatever the surrounding process exported.
const SEAM_VARS = [
  "CARDANO_NETWORK",
  "INDEXER_URL",
  "INDEXER_PORT",
  "NODE_SOCKET_PATH",
  "OGMIOS_URL",
  "TX_SUBMIT_URL",
  "DOLOS_GRPC_URL",
  "CARDANO_NODE_API_URL",
  "YACI_ADMIN_URL",
  "DEMETER_API_KEY",
  "FETCHER",
  "KOIOS_TOKEN",
  "SUBMIT_API_URL",
  "SUBMIT_API_KEY",
  "MNEMONIC",
] as const;

function env(overrides: Record<string, string | undefined>) {
  for (const key of SEAM_VARS) vi.stubEnv(key, key === "CARDANO_NETWORK" ? "preview" : "");
  for (const [key, value] of Object.entries(overrides)) {
    vi.stubEnv(key, value ?? "");
  }
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("loadEnv provider selection", () => {
  it("prefers a local devnet when INDEXER_URL is set", () => {
    env({ INDEXER_URL: "http://localhost:8080/api/v1/", MNEMONIC, DEMETER_API_KEY: "demeter-key" });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.provider).toEqual({
      kind: "yaci",
      url: "http://localhost:8080/api/v1/",
      adminUrl: undefined,
    });
  });

  it("uses Demeter when a key is present and no devnet is running", () => {
    env({ INDEXER_URL: "", MNEMONIC, CARDANO_NETWORK: "preview", DEMETER_API_KEY: "demeter-key" });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.provider).toEqual({
      kind: "blockfrost",
      url: "https://demeter-key.cardano-preview.blockfrost-m1.demeter.run/api/v0",
    });
  });

  it("uses DEMETER_URL and its own key when Demeter gives you a resource endpoint", () => {
    env({
      INDEXER_URL: "",
      CARDANO_NETWORK: "preprod",
      DEMETER_URL: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
      DEMETER_API_KEY: "blockfrost-resource-key",
      MNEMONIC,
    });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The resource authenticates with a header, so the key travels with the
    // provider config instead of being embedded in the hostname.
    expect(result.env.provider).toEqual({
      kind: "blockfrost",
      url: "https://cardano-preprod.blockfrost-m1.dmtr.host/api/v0",
      apiKey: "blockfrost-resource-key",
    });
  });

  it("says what is missing when there is no way to reach the chain", () => {
    env({ INDEXER_URL: "", DEMETER_API_KEY: "", FETCHER: "", MNEMONIC });
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(" ")).toMatch(/DEMETER_API_KEY/);
    expect(result.missing.join(" ")).toMatch(/FETCHER=koios/);
  });

  it("builds a Koios provider when pinned, mapping mainnet to the 'api' network", () => {
    env({
      INDEXER_URL: "",
      DEMETER_API_KEY: "",
      FETCHER: "koios",
      KOIOS_TOKEN: "free-token",
      CARDANO_NETWORK: "mainnet",
      MNEMONIC,
    });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.provider).toEqual({ kind: "koios", network: "api", token: "free-token" });
  });

  it("keeps the network name for a testnet Koios endpoint", () => {
    env({
      INDEXER_URL: "",
      DEMETER_API_KEY: "",
      FETCHER: "koios",
      KOIOS_TOKEN: "free-token",
      CARDANO_NETWORK: "preprod",
      MNEMONIC,
    });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.provider).toEqual({ kind: "koios", network: "preprod", token: "free-token" });
  });

  it("refuses Koios without a token instead of building a request that will be rejected", () => {
    env({ INDEXER_URL: "", DEMETER_API_KEY: "", FETCHER: "koios", KOIOS_TOKEN: "", MNEMONIC });
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing.join(" ")).toMatch(/KOIOS_TOKEN/);
  });

  it("requires a signer in every mode", () => {
    env({ INDEXER_URL: "", DEMETER_API_KEY: "demeter-key", MNEMONIC: "" });
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.missing).toContain("MNEMONIC");
  });

  it("refuses a Submit API resource for a different network than CARDANO_NETWORK", () => {
    env({
      INDEXER_URL: "",
      DEMETER_API_KEY: "demeter-key",
      CARDANO_NETWORK: "preprod",
      SUBMIT_API_URL: "https://cardano-preview.submitapi-m1.demeter.run",
      SUBMIT_API_KEY: "submit-key",
      MNEMONIC,
    });
    const result = loadEnv([]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // A preprod transaction sent to a preview endpoint dies inside the node with
    // an opaque decoder error, so the mismatch is caught before signing.
    expect(result.missing.join(" ")).toMatch(/serves preview but CARDANO_NETWORK is preprod/);
  });

  it("accepts the Submit API resource of the configured network", () => {
    env({
      INDEXER_URL: "",
      DEMETER_API_KEY: "demeter-key",
      CARDANO_NETWORK: "preprod",
      SUBMIT_API_URL: "https://cardano-preprod.submitapi-m1.demeter.run",
      SUBMIT_API_KEY: "submit-key",
      MNEMONIC,
    });
    expect(loadEnv([]).ok).toBe(true);
  });

  it("keeps the separate Submit API resource when it is configured", () => {
    env({
      INDEXER_URL: "",
      DEMETER_API_KEY: "demeter-key",
      SUBMIT_API_URL: "https://cardano-preview.submitapi-m1.demeter.run",
      SUBMIT_API_KEY: "submit-key",
      MNEMONIC,
    });
    const result = loadEnv([]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.env.submitApi).toEqual({
      url: "https://cardano-preview.submitapi-m1.demeter.run",
      apiKey: "submit-key",
    });
  });
});
