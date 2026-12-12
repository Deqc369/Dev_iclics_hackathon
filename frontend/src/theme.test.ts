// The theme module: three choices, one resolution rule, one storage key.

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  DEFAULT_THEME_PREF,
  THEME_PREF_ATTRIBUTE,
  THEME_STORAGE_KEY,
  applyTheme,
  loadThemePref,
  resolveTheme,
  saveThemePref,
  type ThemePref,
} from "./theme";

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
  };
}

function attributes() {
  const seen: Record<string, string> = {};
  return {
    seen,
    root: {
      setAttribute: (name: string, value: string) => {
        seen[name] = value;
      },
    },
  };
}

describe("resolving the three states", () => {
  it("paints an explicit choice regardless of the system", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
  });

  it("follows the system only when the choice is system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});

describe("persisting the choice", () => {
  it("defaults to system and remembers every value", () => {
    expect(DEFAULT_THEME_PREF).toBe("system");
    const storage = memory();
    expect(loadThemePref(storage)).toBe("system");
    for (const pref of ["light", "dark", "system"] as ThemePref[]) {
      saveThemePref(pref, storage);
      expect(storage.data[THEME_STORAGE_KEY]).toBe(pref);
      expect(loadThemePref(storage)).toBe(pref);
    }
  });

  it("falls back to system for an unknown stored value", () => {
    expect(loadThemePref(memory({ [THEME_STORAGE_KEY]: "sepia" }))).toBe("system");
    expect(loadThemePref(null)).toBe("system");
  });
});

describe("painting the preference", () => {
  it("writes the resolved theme and the preference on the root", () => {
    const { seen, root } = attributes();
    expect(applyTheme("system", root, true)).toBe("dark");
    expect(seen["data-theme"]).toBe("dark");
    expect(seen[THEME_PREF_ATTRIBUTE]).toBe("system");

    applyTheme("light", root, true);
    expect(seen["data-theme"]).toBe("light");
    expect(seen[THEME_PREF_ATTRIBUTE]).toBe("light");
  });
});

// --- Legibility, measured rather than asserted by eye ----------------------

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [
    Number.parseInt(value.slice(0, 2), 16),
    Number.parseInt(value.slice(2, 4), 16),
    Number.parseInt(value.slice(4, 6), 16),
  ];
}

function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const first = luminance(a);
  const second = luminance(b);
  const light = Math.max(first, second);
  const dark = Math.min(first, second);
  return (light + 0.05) / (dark + 0.05);
}

/** The custom properties of one block of the stylesheet. */
function palette(selector: string): Record<string, string> {
  const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`no stylesheet block for ${selector}`);
  const body = css.slice(start, css.indexOf("}", start));
  const variables: Record<string, string> = {};
  for (const match of body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})/g)) {
    variables[match[1] as string] = match[2] as string;
  }
  return variables;
}

describe("both palettes stay legible", () => {
  const pairs: readonly [string, string][] = [
    ["text", "bg"],
    ["text", "panel"],
    ["muted", "panel"],
    ["muted", "panel-2"],
    ["accent", "panel"],
    ["warn", "warn-bg"],
    ["danger", "danger-bg"],
    ["yes", "ok-bg"],
    ["no", "panel-2"],
  ];

  it("keeps body text at 4.5:1 or better in dark", () => {
    const dark = palette(':root,\n:root[data-theme="dark"]');
    for (const [fg, bg] of pairs) {
      const ratio = contrast(dark[fg] as string, dark[bg] as string);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps body text at 4.5:1 or better in light, including alerts and disabled buttons", () => {
    const light = palette(':root[data-theme="light"]');
    for (const [fg, bg] of pairs) {
      const ratio = contrast(light[fg] as string, light[bg] as string);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
    // Disabled buttons are muted text on the raised panel, in both palettes.
    for (const theme of [palette(':root,\n:root[data-theme="dark"]'), light]) {
      expect(contrast(theme.muted as string, theme["panel-2"] as string)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
