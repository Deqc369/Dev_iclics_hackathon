// The demo signer's one hard stop: it never touches mainnet.

import type { BlockfrostProvider } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { createDemoWallet, demoNetworkId, demoSignerRefusal } from "./demoWallet";

describe("la firma de demostración", () => {
  it("se niega a trabajar en mainnet", () => {
    const refusal = demoSignerRefusal("mainnet");
    expect(refusal).not.toBeNull();
    expect(refusal).toContain("mainnet");
    expect(refusal).toContain("CIP-30");
  });

  it("funciona en las redes de prueba", () => {
    expect(demoSignerRefusal("preview")).toBeNull();
    expect(demoSignerRefusal("preprod")).toBeNull();
    expect(demoNetworkId("preprod")).toBe(0);
    expect(demoNetworkId("mainnet")).toBe(1);
  });

  it("rechaza mainnet antes de tocar la llave o el proveedor", async () => {
    let message = "";
    try {
      await createDemoWallet({
        mnemonic: "palabra ".repeat(24).trim(),
        network: "mainnet",
        provider: {} as BlockfrostProvider,
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toBe(demoSignerRefusal("mainnet") ?? "");
  });
});
