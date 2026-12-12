// Light, dark, or follow the system.
//
// The preference is one of three values and is persisted; what the page paints is
// a *resolution* of that preference against `prefers-color-scheme`. Keeping the
// two apart is what makes "follow the system" work: the stored value stays
// `system` while the painted theme changes with the operating system, and a
// stored value this build does not know falls back to `system` instead of
// guessing. No React here: the header and the tests use the same functions.

/** What the person chose. `system` means "whatever the OS says". */
export type ThemePref = "light" | "dark" | "system";

/** What the page actually paints. */
export type ResolvedTheme = "light" | "dark";

export const THEME_PREFS: readonly ThemePref[] = ["system", "light", "dark"];

/** The theme a first visit gets: follow the system. */
export const DEFAULT_THEME_PREF: ThemePref = "system";

export const THEME_STORAGE_KEY = "natillera.theme.v1";

/** The attributes `applyTheme` writes on the root element. */
export const THEME_ATTRIBUTE = "data-theme";
export const THEME_PREF_ATTRIBUTE = "data-theme-pref";

/** The browser storage surface this module needs (tests pass a fake). */
export type ThemeStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

function defaultStorage(): ThemeStorage | null {
  const store = (globalThis as { localStorage?: ThemeStorage }).localStorage;
  return store ?? null;
}

/**
 * The theme a preference paints.
 *
 * - `light` / `dark` are explicit: the system preference is ignored.
 * - `system` follows `prefersDark`.
 */
export function resolveTheme(pref: ThemePref, prefersDark: boolean): ResolvedTheme {
  if (pref === "light") return "light";
  if (pref === "dark") return "dark";
  return prefersDark ? "dark" : "light";
}

/** A stored preference, or `system` when it is absent or unrecognized. */
export function loadThemePref(storage: ThemeStorage | null = defaultStorage()): ThemePref {
  if (storage === null) return DEFAULT_THEME_PREF;
  let raw: string | null = null;
  try {
    raw = storage.getItem(THEME_STORAGE_KEY);
  } catch {
    return DEFAULT_THEME_PREF;
  }
  return raw === "light" || raw === "dark" || raw === "system" ? raw : DEFAULT_THEME_PREF;
}

/** Remember the choice; a browser that refuses storage keeps it for this visit. */
export function saveThemePref(
  pref: ThemePref,
  storage: ThemeStorage | null = defaultStorage(),
): void {
  if (storage === null) return;
  try {
    storage.setItem(THEME_STORAGE_KEY, pref);
  } catch {
    // Nothing to report: the page keeps the theme in memory.
  }
}

/** What the operating system asks for, `false` where the API does not exist. */
export function systemPrefersDark(): boolean {
  const match = (globalThis as { matchMedia?: (query: string) => { matches: boolean } })
    .matchMedia;
  if (typeof match !== "function") return false;
  try {
    return match("(prefers-color-scheme: dark)").matches;
  } catch {
    return false;
  }
}

/**
 * Paint a preference on a root element: the *resolved* theme in `data-theme`
 * (the stylesheet keys off it) and the *preference* in `data-theme-pref` (the
 * control reads it back). Returns the resolution, which the caller may store.
 */
export function applyTheme(
  pref: ThemePref,
  root: { setAttribute(name: string, value: string): void } | null,
  prefersDark: boolean = systemPrefersDark(),
): ResolvedTheme {
  const resolved = resolveTheme(pref, prefersDark);
  if (root !== null) {
    root.setAttribute(THEME_ATTRIBUTE, resolved);
    root.setAttribute(THEME_PREF_ATTRIBUTE, pref);
  }
  return resolved;
}
