// M1: the demo signer must not exist in a production build.

import { describe, expect, it } from "vitest";

import { demoBuildError } from "./demoGuard";

describe("the production build guard", () => {
  it("fails a production build that carries a demo mnemonic", () => {
    const message = demoBuildError("production", "palabra ".repeat(24).trim());
    expect(message).not.toBeNull();
    expect(message).toContain("VITE_DEMO_MNEMONIC");
    expect(message).toContain("producción");
    // Loud: it names the risk and the way out, not a generic failure.
    expect(message).toContain("npm run dev");
  });

  it("keeps the demo signer working in development", () => {
    expect(demoBuildError("development", "palabra ".repeat(24).trim())).toBeNull();
  });

  it("does not fail a production build with no mnemonic", () => {
    expect(demoBuildError("production", "")).toBeNull();
    expect(demoBuildError("production", "   ")).toBeNull();
    expect(demoBuildError("production", undefined)).toBeNull();
  });
});
