// Node globals that Mesh and its transitive dependencies still expect.
//
// Imported first from `main.tsx` so it runs before any of them. The production
// bundle happened to survive without these; the dev server did not, and the
// result was a blank page with "global is not defined" then "process is not
// defined" — the two globals a browser does not have and these libraries assume.
//
// `global` is aliased in vite.config.ts too, so a module that reaches for it
// during dependency pre-bundling is covered as well.
import { Buffer } from "buffer/";

const scope = globalThis as unknown as {
  global?: typeof globalThis;
  process?: { env: Record<string, string>; browser?: boolean; [key: string]: unknown };
};

scope.global ??= globalThis;

// CBOR serialization in Mesh is built on Buffer. Browsers do not have it, so the
// npm package supplies the implementation and this makes it global.
(scope as unknown as { Buffer?: typeof Buffer }).Buffer ??= Buffer;

scope.process ??= {
  env: { NODE_ENV: import.meta.env.PROD ? "production" : "development" },
  browser: true,
};
