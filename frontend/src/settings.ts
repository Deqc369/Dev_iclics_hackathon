// v3: the contracts-library Settings instance, as the browser can see it.
//
// The natillera spend validator is parameterised by the Settings script hash
// (and token name), and `Cobrar` reads `pause_protocol` from the Settings UTxO
// as a reference input. The browser cannot read `off-chain/settings.json`, so it
// finds the instance on chain instead: the Settings NFT policy is public and
// stable, so the UTxO at the Settings script address that carries that token is
// the instance. Its inline datum is the pause flag the page shows, and the same
// UTxO is handed to the contract as the reference input — one read, one source
// of truth.
//
// Everything here is pure: no provider, no DOM. `chain.ts` does the fetching and
// `App.tsx` renders the sentences, so the decisions can be tested directly.

import type { UTxO } from "@meshsdk/core";
import { decodeSettings } from "../../off-chain/src/settings.js";

import { translate, type Lang } from "./i18n";

/** The Settings instance a deployment is bound to. */
export type SettingsRefConfig = {
  /** The Settings NFT policy id (56 hex characters). */
  policyId: string;
  /** The Settings NFT asset name, hex encoded. */
  tokenName: string;
  /** The Settings script address that holds the UTxO with the NFT. */
  address: string;
};

/** The asset unit (policy id + hex name) that identifies the Settings NFT. */
export function settingsUnit(ref: Pick<SettingsRefConfig, "policyId" | "tokenName">): string {
  return ref.policyId + ref.tokenName;
}

/** Whether a UTxO carries the given asset unit. */
function carries(utxo: UTxO, unit: string): boolean {
  return utxo.output.amount.some((asset) => asset.unit === unit);
}

/**
 * The Settings UTxO out of a list of UTxOs at the Settings address: the one that
 * carries the Settings NFT **and** an inline datum. `null` when the list has no
 * such UTxO — the instance was not launched on this network, or the caller
 * looked at the wrong unit. Never guesses: a UTxO with the token but no datum is
 * not something `Cobrar` can read, so it does not count as found.
 */
export function pickSettingsUtxo(utxos: readonly UTxO[], unit: string): UTxO | null {
  const carrying = utxos.filter((utxo) => carries(utxo, unit));
  return carrying.find((utxo) => utxo.output.plutusData !== undefined) ?? null;
}

/**
 * The `pause_protocol` flag in a Settings UTxO's inline datum, or `null` when it
 * has none or it is not a `ProtocolSettings` record. The flag is decoded by the
 * off-chain library itself (`decodeSettings`), not re-implemented here.
 */
export function settingsPaused(utxo: UTxO): boolean | null {
  const datum = utxo.output.plutusData;
  if (datum === undefined) return null;
  try {
    return decodeSettings(datum).state.paused;
  } catch {
    return null;
  }
}

/** What the page knows about the Settings instance. */
export type SettingsStatus =
  | { readonly kind: "loaded"; readonly paused: boolean }
  | { readonly kind: "missing" }
  | { readonly kind: "failed"; readonly error: string };

/**
 * The sentence that must appear above the actions while the protocol is paused:
 * contributions and cancellation still work, collecting does not. `null` when
 * the flag is false or not known — silence is the correct default.
 */
export function settingsNotice(
  status: SettingsStatus | null,
  lang: Lang = "es",
): string | null {
  if (status === null || status.kind !== "loaded" || !status.paused) return null;
  return translate(lang, "settings.paused");
}

/**
 * The sentence that says the instance is missing or could not be read; `null`
 * when it was read. These are the two cases the reader can act on, and they are
 * deliberately different from "the club is paused".
 */
export function settingsProblem(
  status: SettingsStatus | null,
  lang: Lang = "es",
): string | null {
  if (status === null) return null;
  if (status.kind === "missing") return translate(lang, "settings.missing");
  if (status.kind === "failed") {
    return translate(lang, "settings.failed", { error: status.error });
  }
  return null;
}

/** The one-line status the page shows under the Settings banner. */
export function settingsStatusText(
  status: SettingsStatus | null,
  lang: Lang = "es",
): string | null {
  if (status === null || status.kind !== "loaded") return null;
  return translate(lang, "settings.status", {
    state: translate(lang, status.paused ? "settings.statePaused" : "settings.stateActive"),
  });
}
