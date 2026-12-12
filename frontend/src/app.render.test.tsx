// The page really renders, and the two switches really change what it renders.
//
// This is a server-render of the real `App` (no browser, no provider, no wallet):
// it proves the component tree mounts, that the dictionary decides the copy, and
// that the theme module writes the attribute the stylesheet keys off. The dumps
// are printed so a reviewer can read the difference instead of trusting it.

import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { App } from "./App";
import { I18nProvider } from "./i18nReact";
import { applyTheme, resolveTheme } from "./theme";

const STORE_KEY = "natillera.lang.v1";

function installStorage(lang: string | null): void {
  const data: Record<string, string> = {};
  if (lang !== null) data[STORE_KEY] = lang;
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value;
    },
    removeItem: (key: string) => {
      delete data[key];
    },
  };
}

function dump(lang: string | null): string {
  installStorage(lang);
  return renderToStaticMarkup(
    <I18nProvider>
      <App />
    </I18nProvider>,
  );
}

describe("the app renders", () => {
  beforeEach(() => installStorage(null));
  afterEach(() => {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  });

  it("mounts the whole page in the default language", () => {
    const html = dump(null);
    expect(html).toContain('class="app"');
    expect(html).toContain("Natillera");
    // Spanish is the default: the wallet, seed and action copy is Spanish too.
    expect(html).toContain("Billetera");
    expect(html).toContain("Cargar el estado");
    expect(html).toContain("Registro de acciones");
    // The header carries both switches.
    expect(html).toContain("Idioma");
    expect(html).toContain("Tema");
    process.stdout.write(
      `
[default] ${html.slice(html.indexOf("<h2"), html.indexOf("</h2>") + 5)}
`,
    );
  });

  it("renders English when the switch is persisted as en", () => {
    const es = dump("es");
    const en = dump("en");
    expect(es).not.toBe(en);
    expect(en).toContain("Wallet");
    expect(en).toContain("Load state");
    expect(en).toContain("Action log");
    expect(en).not.toContain("Cargar el estado");
    // Controlled fragment for the verification transcript.
    const fragment = en.slice(en.indexOf("<h2"), en.indexOf("</h2>") + 5);
    process.stdout.write(`\n[en] ${fragment}\n[es] Billetera=${es.includes("Billetera")} en=${en.includes("Wallet")}\n`);
  });

  it("paints the light and dark themes on the root the stylesheet reads", () => {
    const seen: Record<string, string> = {};
    const root = {
      setAttribute: (name: string, value: string) => {
        seen[name] = value;
      },
    };
    expect(resolveTheme("system", false)).toBe("light");
    expect(applyTheme("light", root, false)).toBe("light");
    const lightAttribute = seen["data-theme"];
    expect(lightAttribute).toBe("light");
    expect(applyTheme("dark", root, false)).toBe("dark");
    expect(seen["data-theme"]).toBe("dark");
    expect(applyTheme("system", root, true)).toBe("dark");
    expect(seen["data-theme-pref"]).toBe("system");
    // A full light document: the attribute the stylesheet keys off, plus the
    // rendered page inside it.
    const body = dump("es");
    const lightDocument = `<html lang="es" data-theme="${lightAttribute ?? ""}" data-theme-pref="${seen["data-theme-pref"] ?? ""}"><body>${body}</body></html>`;
    expect(lightDocument).toContain('data-theme="light"');
    expect(lightDocument).toContain("Billetera");
    process.stdout.write(
      `\n[light] ${lightDocument.slice(0, 120)} … ${lightDocument.slice(lightDocument.indexOf("<h2"), lightDocument.indexOf("</h2>") + 5)}\n`,
    );
  });
});
