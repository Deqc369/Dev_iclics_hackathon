// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { GiftCardContract, ProtocolSettings } from "natillera-familiar-off-chain";
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables, persisting the Settings deployment) live behind the
// "natillera-familiar-off-chain/node" subpath so they never reach a browser
// bundle.
export * from "./contract.js";
export * from "./settings.js";
// Browser-safe: a Demeter Submit API submitter (uses fetch only). Backends wire
// it up automatically when SUBMIT_API_URL / SUBMIT_API_KEY are set.
export * from "./submitapi.js";
// The bookkeeping engine: late fees, loan schedules, payment splits and the
// December liquidation. Pure integer arithmetic with no I/O, so it is
// browser-safe like the rest of the core.
export * from "./book.js";
