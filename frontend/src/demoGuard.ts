// The production build guard for the demo signer.
//
// `VITE_DEMO_MNEMONIC` is a private key compiled into the page. It is fine for a
// testnet demo and unacceptable in production: anyone who opens the page can
// spend with it. The audit (M1) asked for the production build to fail, loudly,
// when the variable is present, while `npm run dev` keeps working.
//
// This module is pure so the rule is testable without running a build: Vite's
// config calls it before anything is bundled.

import { translate } from "./i18n";

/** The sentence a production build with a demo mnemonic fails with, or null. */
export function demoBuildError(mode: string, mnemonic: string | undefined): string | null {
  if (mode !== "production") return null;
  if ((mnemonic ?? "").trim() === "") return null;
  return translate("es", "demo.productionRefused");
}
