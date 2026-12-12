// v3: the two decisions the browser makes about the contracts-library Settings
// instance. Pure functions, so no provider and no DOM are involved: the list of
// UTxOs a fetch would return is stubbed, and the sentences are pinned exactly.

import type { UTxO } from "@meshsdk/core";
import { describe, expect, it } from "vitest";

import { DICTIONARY } from "./i18n";
import {
  pickSettingsUtxo,
  settingsNotice,
  settingsPaused,
  settingsProblem,
  settingsStatusText,
  settingsUnit,
  type SettingsStatus,
} from "./settings";

const POLICY = "b293dcb25b036748ef53e09106843d3997b171a14631115f9b97c43c";
const TOKEN = "73657474696e6773"; // hex "settings"
const UNIT = POLICY + TOKEN;

function utxo(units: string[], plutusData?: string): UTxO {
  return {
    input: { txHash: "a".repeat(64), outputIndex: units.length },
    output: {
      address: "addr_test1wzef8h9jtvpkwj8020sfzp5y85ue0vt359rrzy2lnwtug0qr80w4m",
      amount: units.map((unit, index) => ({ unit, quantity: String(index + 1) })),
      ...(plutusData === undefined ? {} : { plutusData }),
    },
  };
}

describe("the Settings unit", () => {
  it("is the policy id followed by the hex asset name", () => {
    expect(settingsUnit({ policyId: POLICY, tokenName: TOKEN })).toBe(UNIT);
  });
});

describe("picking the Settings UTxO", () => {
  it("finds the UTxO carrying the Settings NFT, even when it is not first", () => {
    const wanted = utxo([UNIT, "lovelace"], "d87980");
    const wrong = utxo(["lovelace", `${"f".repeat(56)}${TOKEN}`]);
    expect(pickSettingsUtxo([wrong, wanted], UNIT)).toBe(wanted);
  });

  it("returns null when no UTxO carries the Settings NFT", () => {
    expect(pickSettingsUtxo([], UNIT)).toBeNull();
    expect(pickSettingsUtxo([utxo(["lovelace"])], UNIT)).toBeNull();
  });

  it("returns null for the same policy with a different token name", () => {
    const otherToken = utxo([`${POLICY}${"aabbccdd"}`], "d87980");
    expect(pickSettingsUtxo([otherToken], UNIT)).toBeNull();
  });

  it("returns null when the token is there but its datum is not inline", () => {
    expect(pickSettingsUtxo([utxo([UNIT])], UNIT)).toBeNull();
  });

  it("reports no pause flag when there is no datum to decode", () => {
    expect(settingsPaused(utxo([UNIT]))).toBeNull();
  });
});

describe("the Settings status sentences", () => {
  const paused: SettingsStatus = { kind: "loaded", paused: true };
  const active: SettingsStatus = { kind: "loaded", paused: false };

  it("says the club is paused, in Spanish, only while the flag is true", () => {
    expect(settingsNotice(paused, "es")).toBe(
      "El club está en pausa: los aportes y la cancelación siguen funcionando; cobrar no se puede.",
    );
    expect(settingsNotice(active, "es")).toBeNull();
    expect(settingsNotice(null, "es")).toBeNull();
    expect(settingsNotice({ kind: "missing" }, "es")).toBeNull();
  });

  it("has the same pause decision in English", () => {
    expect(settingsNotice(paused, "en")).toBe(
      DICTIONARY.en["settings.paused"],
    );
    expect(settingsNotice(active, "en")).toBeNull();
  });

  it("says in Spanish that the instance was not found on this network", () => {
    const sentence = settingsProblem({ kind: "missing" }, "es");
    expect(sentence).toBe(
      "No encontramos la instancia de Settings en esta red. Sin ella el contrato no sabe si el club está en pausa ni puede cobrar: revise VITE_SETTINGS_POLICY, VITE_SETTINGS_TOKEN_NAME y VITE_SETTINGS_ADDRESS en el .env de la raíz.",
    );
    expect(sentence?.toLowerCase()).toContain(
      "no encontramos la instancia de settings en esta red",
    );
  });

  it("reports a read failure with its cause, and silence when it was read", () => {
    expect(settingsProblem({ kind: "failed", error: "HTTP 500" }, "es")).toContain(
      "HTTP 500",
    );
    expect(settingsProblem(active, "es")).toBeNull();
    expect(settingsProblem(null, "es")).toBeNull();
  });

  it("shows one status line for the instance it read", () => {
    expect(settingsStatusText(active, "es")).toBe("Instancia de Settings: sin pausa");
    expect(settingsStatusText(paused, "es")).toBe("Instancia de Settings: en pausa");
    expect(settingsStatusText({ kind: "missing" }, "es")).toBeNull();
    expect(settingsStatusText(null, "es")).toBeNull();
  });
});
