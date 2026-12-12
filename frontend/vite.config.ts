import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";

import { demoBuildError } from "./src/demoGuard";
import { defineConfig, loadEnv } from "vite";

/**
 * The browser build of Node's `stream`, taken from the `readable-stream` copy
 * that Mesh's own dependency tree already installs.
 *
 * Why: Mesh's dependency tree pulls `cbor` (through `@harmoniclabs/uplc`), and
 * `cbor` declares `class Encoder extends stream.Transform` at module scope. Vite has no npm
 * `stream` package to resolve, so it rewrites the import to an empty module and
 * that `extends` throws "Class extends value undefined is not a constructor or
 * null" while the module graph loads — the page never mounts. `readable-stream`
 * is the same implementation browserify has always used, it is already on disk,
 * and aliasing it (rather than adding a dependency) keeps the install path
 * unchanged. The failure mode of a missing copy is a clear message here instead
 * of a blank page in the browser.
 */
function browserStream(): string {
  const require = createRequire(import.meta.url);
  const candidates = [
    // A hoisted readable-stream >= 2 would win first.
    "readable-stream/readable-browser.js",
    // The copy Mesh installs through hash-base -> ripemd160 -> pbkdf2.
    "hash-base/node_modules/readable-stream/readable-browser.js",
  ];
  for (const candidate of candidates) {
    try {
      return require.resolve(candidate);
    } catch {
      // try the next one
    }
  }
  throw new Error(
    "No browser build of Node's `stream` was found. Reinstall dependencies " +
      "(npm install in frontend/); Mesh needs `readable-stream` to run in a browser.",
  );
}

// The frontend consumes the off-chain contract library from its SOURCE, through
// this alias, so there is exactly one implementation of the protocol bindings:
// `../off-chain/src/natillera.ts` is the browser-safe module (no `node:fs`
// behind it). The same specifier is declared in tsconfig.json's `paths`, so the
// type checker and the bundler resolve the same file.
const natilleraCore = fileURLToPath(
  new URL("../off-chain/src/natillera.ts", import.meta.url),
);

export default defineConfig(({ mode }) => {
  // The root `.env` is the project's single configuration file (AGENTS.md,
  // golden rule 3): read it from one level up, exactly like the app does.
  const env = loadEnv(mode, fileURLToPath(new URL("..", import.meta.url)), "VITE_");
  const demoMnemonic = env.VITE_DEMO_MNEMONIC ?? process.env.VITE_DEMO_MNEMONIC;
  const refusal = demoBuildError(mode, demoMnemonic);
  if (refusal !== null) throw new Error(refusal);

  return {
  plugins: [react()],
  // The root `.env` is the project's single configuration file (see AGENTS.md,
  // golden rule 3), so Vite reads it from one level up instead of asking for a
  // second, frontend-only env file. Only VITE_-prefixed keys reach this app.
  envDir: "..",
  // Mesh and its transitive deps still reference the Node global object. The
  // production bundle happens to survive without it, the dev server does not:
  // the page comes up blank with "global is not defined". One alias beats a
  // polyfill package.
  define: {
    global: "globalThis",
  },
  resolve: {
    alias: [
      { find: "@natillera/core", replacement: natilleraCore },
      // Mesh imports the Node `crypto` builtin: a random id for transaction
      // ids, and pbkdf2Sync to derive a key from a mnemonic. The real polyfill
      // covers both; the hand-written shim that refused pbkdf2 is gone because
      // the demo signer does derive from a mnemonic in the browser.
      {
        find: "crypto",
        replacement: fileURLToPath(new URL("./node_modules/crypto-browserify/index.js", import.meta.url)),
      },
      // `cbor` does `class Encoder extends stream.Transform` while the module
      // graph loads, so `stream` must be a real implementation, not the empty
      // module Vite substitutes for a Node builtin. See `browserStream` above.
      { find: /^stream$/, replacement: browserStream() },
      // `readable-stream` (the alias above) and `cbor` are built on Node's
      // EventEmitter, for which no npm package is installed here. See
      // src/shims/events.ts.
      {
        find: /^events$/,
        replacement: fileURLToPath(new URL("./src/shims/events.ts", import.meta.url)),
      },
    ],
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
  };
});
