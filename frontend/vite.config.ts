import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The frontend consumes the off-chain contract library from its SOURCE, through
// this alias, so there is exactly one implementation of the protocol bindings:
// `../off-chain/src/natillera.ts` is the browser-safe module (no `node:fs`
// behind it). The same specifier is declared in tsconfig.json's `paths`, so the
// type checker and the bundler resolve the same file.
const natilleraCore = fileURLToPath(
  new URL("../off-chain/src/natillera.ts", import.meta.url),
);

export default defineConfig({
  plugins: [react()],
  // The root `.env` is the project's single configuration file (see AGENTS.md,
  // golden rule 3), so Vite reads it from one level up instead of asking for a
  // second, frontend-only env file. Only VITE_-prefixed keys reach this app.
  envDir: "..",
  resolve: {
    alias: {
      "@natillera/core": natilleraCore,
      // Mesh's browser bundle imports the Node `crypto` builtin for a random id
      // and for a mnemonic key-derivation path this page never takes. The shim
      // answers the first with Web Crypto and refuses the second with a
      // readable error — see src/shims/crypto.ts.
      crypto: fileURLToPath(new URL("./src/shims/crypto.ts", import.meta.url)),
    },
    // The alias above pulls off-chain sources into this bundle. Those sources
    // import `@meshsdk/*` too, so force every Mesh package to resolve from this
    // project's node_modules: one instance of the builder, one of the wallet.
    dedupe: [
      "@meshsdk/common",
      "@meshsdk/core",
      "@meshsdk/core-cst",
      "@meshsdk/provider",
      "@meshsdk/transaction",
      "@meshsdk/wallet",
      "react",
      "react-dom",
    ],
  },
  server: {
    port: 5173,
    // `../off-chain/src` sits outside this project's root; allow the dev server
    // to serve it (and only it, plus this component's own directory).
    fs: {
      allow: [fileURLToPath(new URL(".", import.meta.url)), fileURLToPath(new URL("../off-chain/src", import.meta.url))],
    },
  },
});
