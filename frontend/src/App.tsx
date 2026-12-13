import { useCallback, useEffect, useRef, useState } from "react";

import {
  BrowserWallet,
  toUtxo,
  type TxWallet,
  type UtxoInput,
} from "@meshsdk/core";
import type { CreateNatilleraParams, NatilleraContract } from "@natillera/core";

import {
  chainProvider,
  natilleraFor,
  readNatilleraOutcome,
  readSettings,
  walletKeyHash,
  type LoadedNatillera,
  type ReadOutcome,
  type SeedRef,
} from "./chain";
import { createNatillera } from "./create";
import {
  CONFIGURED_SEED,
  DEMO_MNEMONIC,
  NETWORK,
  configErrors,
} from "./config";
import { createDemoWallet, demoSignerRefusal } from "./demoWallet";
import { errorMessage, parseSeedText, shortKey } from "./format";
import { appendAudit, loadAudit, serializeAudit, type AuditAction, type AuditEntry } from "./audit";
import { useLang, useSetLang, useT } from "./i18nReact";
import { loadMembers, saveMembers, type Member } from "./members";
import {
  loadReglamento,
  saveReglamento,
  type Reglamento,
} from "./reglamento";
import { initialSeedText, saveSeed } from "./seed";
import {
  settingsNotice,
  settingsProblem,
  settingsStatusText,
  type SettingsStatus,
} from "./settings";
import { parseShare, SHARE_PREFIX, type ShareLoad } from "./share";
import {
  applyTheme,
  loadThemePref,
  saveThemePref,
  type ThemePref,
} from "./theme";
import { ActionsPanel, type RunAction } from "./components/ActionsPanel";
import { AuditPanel } from "./components/AuditPanel";
import { ChainBookPanel } from "./components/ChainBookPanel";
import { Logo } from "./components/Logo";
import { CreatePanel } from "./components/CreatePanel";
import { ReglamentoPanel, ReglamentoSummary } from "./components/ReglamentoPanel";
import { StatePanel } from "./components/StatePanel";

type InstalledWallet = { id: string; name: string; icon: string; version: string };

/** Which signer this session holds. Only the demo path adds its own sentence. */
type WalletKind = "cip30" | "demo";

/** What went wrong reading the natillera, before the chain was asked. */
type LoadProblem = { readonly kind: "seed" | "missing" | "closed" | "failed"; readonly message: string };

/** A share link found in the URL fragment, or the sentence that says it is bad. */
type SharedLoad =
  | { readonly kind: "ok"; readonly load: ShareLoad }
  | { readonly kind: "failed"; readonly message: string };

export function App() {
  const t = useT();
  const lang = useLang();
  const setLang = useSetLang();

  // --- Theme: three choices, the painted theme resolved against the OS ------
  const [themePref, setThemePref] = useState<ThemePref>(() => loadThemePref());
  useEffect(() => {
    applyTheme(themePref, document.documentElement);
  }, [themePref]);
  useEffect(() => {
    document.title = t("app.documentTitle");
  }, [t]);
  useEffect(() => {
    if (themePref !== "system") return;
    const match = (globalThis as { matchMedia?: (query: string) => MediaQueryList }).matchMedia;
    if (typeof match !== "function") return;
    const query = match("(prefers-color-scheme: dark)");
    const onChange = (): void => {
      applyTheme("system", document.documentElement, query.matches);
    };
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [themePref]);
  const chooseTheme = (next: ThemePref): void => {
    saveThemePref(next);
    setThemePref(next);
  };

  const [wallets, setWallets] = useState<InstalledWallet[]>([]);
  const [selectedWallet, setSelectedWallet] = useState("");
  const [wallet, setWallet] = useState<TxWallet | null>(null);
  const [walletKind, setWalletKind] = useState<WalletKind | null>(null);
  const [keyHash, setKeyHash] = useState<string | null>(null);
  const [walletNetworkId, setWalletNetworkId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  // The natillera created in this browser comes first; VITE_NATILLERA_SEED is
  // the fallback for a page opened somewhere that created nothing.
  const [seedText, setSeedText] = useState(() => initialSeedText(NETWORK, CONFIGURED_SEED));
  const [loaded, setLoaded] = useState<LoadedNatillera | null>(null);
  const [loadProblem, setLoadProblem] = useState<LoadProblem | null>(null);
  const [loading, setLoading] = useState(false);

  // v3: the contracts-library Settings instance the validator is bound to. It is
  // read from the chain once, and the same UTxO is handed to the contract as the
  // reference input `Cobrar` reads. No wallet is needed to read it.
  const [settings, setSettings] = useState<SettingsStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const status = await readSettings();
      if (!cancelled) setSettings(status);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The rulebook lives in this browser, one document per natillera. It is read
  // once, keyed by the seed the page opens with; the panel persists later edits
  // under the seed currently in the field (the single key when there is none).
  const [rulebook, setRulebook] = useState(() => loadReglamento(seedText, undefined, lang));
  const [rulebookOpen, setRulebookOpen] = useState(false);
  // "Recuperamos lo que llevaba escrito": true only until the first edit of this
  // visit, so the line describes something that just happened, not ancient history.
  const [recovered, setRecovered] = useState(() => rulebook.restored);
  const reglamento = rulebook.reglamento;

  // The roster as the create form sees it. The rulebook panel owns the capture
  // and reports every accepted change here, so the readiness line is live.
  const [roster, setRoster] = useState<Member[]>(() => loadMembers(seedText, undefined, lang));

  // The append-only local log: who did what, when and why.
  const [audit, setAudit] = useState<AuditEntry[]>(() => loadAudit());
  const record = useCallback(
    (action: AuditAction, detail: string, reason = ""): void => {
      setAudit(appendAudit({ actor: keyHash ?? "", action, detail, reason }));
    },
    [keyHash],
  );

  // A share link in the URL fragment is offered, not applied behind the user's
  // back: the page already opened with its own stored documents.
  const [shared, setShared] = useState<SharedLoad | null>(() => {
    if (typeof window === "undefined") return null;
    const hash = window.location.hash;
    if (!hash.startsWith(SHARE_PREFIX)) return null;
    try {
      return { kind: "ok", load: parseShare(hash, lang) };
    } catch (shareError) {
      return { kind: "failed", message: errorMessage(shareError) };
    }
  });

  const updateReglamento = (next: Reglamento): void => {
    setRecovered(false);
    setRulebook((current) => ({ ...current, reglamento: next }));
  };

  const configurationErrors = configErrors(lang);
  const demoRefusal = demoSignerRefusal(NETWORK, lang);
  const demoAvailable = wallets.length === 0 && DEMO_MNEMONIC !== "";

  useEffect(() => {
    const installed = BrowserWallet.getInstalledWallets();
    setWallets(installed);
    if (installed.length > 0) setSelectedWallet(installed[0]?.id ?? "");
  }, []);

  const readWith = useCallback(
    async (seed: SeedRef, activeWallet: TxWallet | null): Promise<ReadOutcome> => {
      setLoading(true);
      setLoadProblem(null);
      try {
        const outcome = await readNatilleraOutcome(seed, activeWallet ?? undefined, lang);
        if (outcome.kind === "loaded") {
          setLoaded(outcome.loaded);
          return outcome;
        }
        setLoaded(null);
        setLoadProblem({ kind: outcome.kind, message: outcome.message });
        return outcome;
      } finally {
        setLoading(false);
      }
    },
    [lang],
  );

  const reload = useCallback(
    async (recordLoad = true) => {
      let seed: SeedRef;
      try {
        seed = parseSeedText(seedText, lang);
      } catch (seedError) {
        setLoaded(null);
        setLoadProblem({ kind: "seed", message: errorMessage(seedError) });
        return;
      }
      const outcome = await readWith(seed, wallet);
      if (recordLoad) {
        record(
          "seedLoad",
          t("audit.detail.loaded", { seed: seedText.trim() }),
          outcome.kind === "loaded" ? "" : outcome.message,
        );
      }
    },
    [seedText, wallet, readWith, record, t, lang],
  );

  // Load once on start when the field opened with a seed (a created natillera,
  // or the configured one), so the page is useful without a click.
  const seedOnOpen = useRef(seedText);
  useEffect(() => {
    const openingSeed = seedOnOpen.current;
    if (openingSeed === "") return;
    void (async () => {
      let seed: SeedRef;
      try {
        seed = parseSeedText(openingSeed, lang);
      } catch (seedError) {
        setLoadProblem({ kind: "seed", message: errorMessage(seedError) });
        return;
      }
      await readWith(seed, null);
    })();
  }, [readWith, lang]);

  const connect = async (): Promise<void> => {
    if (selectedWallet === "") {
      setWalletError(t("wallet.pickFirst"));
      return;
    }
    setConnecting(true);
    setWalletError(null);
    try {
      const enabled = await BrowserWallet.enable(selectedWallet);
      const [hash, networkId] = await Promise.all([
        walletKeyHash(enabled, lang),
        enabled.getNetworkId(),
      ]);
      setWallet(enabled);
      setWalletKind("cip30");
      setKeyHash(hash);
      setWalletNetworkId(networkId);
    } catch (connectError) {
      setWalletError(errorMessage(connectError));
    } finally {
      setConnecting(false);
    }
  };

  /**
   * The demo signer: the same TxWallet the CIP-30 path produces, built from the
   * mnemonic in this page's configuration. It refuses mainnet itself, so this
   * handler only has to show the sentence it throws.
   */
  const connectDemo = async (): Promise<void> => {
    setConnecting(true);
    setWalletError(null);
    try {
      const demo = await createDemoWallet(
        {
          mnemonic: DEMO_MNEMONIC,
          network: NETWORK,
          provider: chainProvider(lang),
        },
        lang,
      );
      const hash = await walletKeyHash(demo, lang);
      setWallet(demo);
      setWalletKind("demo");
      setKeyHash(hash);
      setWalletNetworkId(NETWORK === "mainnet" ? 1 : 0);
    } catch (connectError) {
      setWalletError(errorMessage(connectError));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = (): void => {
    setWallet(null);
    setWalletKind(null);
    setKeyHash(null);
    setWalletNetworkId(null);
  };

  /**
   * The seed and the wallet of this session. Every action builds through a fresh
   * contract so it always addresses the natillera currently in the seed field.
   */
  const contractNow = (): NatilleraContract => {
    if (wallet === null) throw new Error(t("wallet.connectFirst"));
    return natilleraFor(parseSeedText(seedText, lang), wallet);
  };

  /**
   * Build → sign → submit, then say what happened. This is the four redeemer
   * actions; a create decides differently (it must also read the natillera back
   * at the seed that was used), so it goes through `createNatillera` instead.
   */
  const run: RunAction = async (label, build, action) => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const built = await build();
      await built.sign();
      if (built.signedTx === undefined) {
        const missing = built.missing.map((needed) => shortKey(needed.keyHash)).join(", ");
        setNotice(
          t("actions.needsSignature", {
            label,
            missing: missing === "" ? t("actions.needsSignature.anotherKey") : missing,
          }),
        );
        return;
      }
      await built.submit();
      setNotice(t("actions.submitted", { label, hash: built.txHash }));
      record(
        action,
        t("audit.detail.action", {
          round: loaded === null ? "—" : loaded.state.round.toString(),
          seed: seedText.trim(),
        }),
        built.txHash,
      );
      await reload(false);
    } catch (actionError) {
      setError(t("actions.failed", { label, error: errorMessage(actionError) }));
      record(
        action,
        t("audit.detail.action", {
          round: loaded === null ? "—" : loaded.state.round.toString(),
          seed: seedText.trim(),
        }),
        errorMessage(actionError),
      );
    } finally {
      setBusy(null);
    }
  };

  const actions = {
    contribute: async () => contractNow().contribute(),
    collect: async () => contractNow().collect(),
    reorder: async (order: string[], approvers: string[]) =>
      contractNow().reorder(order, approvers),
    close: async () => contractNow().close(),
    cancel: async () => contractNow().cancel(),
  };

  /**
   * Create, and say what happened only when the natillera is readable at the
   * seed that was used (see create.ts). A failure leaves the stored seed as it
   * was, so the page keeps addressing a natillera that exists.
   */
  const create = async (params: CreateNatilleraParams): Promise<void> => {
    setBusy(t("actions.label.create"));
    setError(null);
    setNotice(null);
    try {
      const created = await createNatillera(
        {
          seedText,
          keyHash,
          seedIsInWallet: async (seed) => {
            if (wallet === null) return false;
            // The wallet's own view of what it can spend; Mesh's `toUtxo` reads
            // the forms a wallet may answer with (a Mesh `UTxO`, a `Utxo`, or the
            // CBOR of one), so the comparison is on normalized fields.
            const read = (wallet as { getUtxos?: () => Promise<unknown> }).getUtxos;
            if (typeof read !== "function") return false;
            const utxos = await read.call(wallet);
            if (!Array.isArray(utxos)) return false;
            return utxos.some((given) => {
              try {
                const utxo = toUtxo(given as UtxoInput);
                return utxo.txHash === seed.txHash && utxo.outputIndex === seed.outputIndex;
              } catch {
                return false;
              }
            });
          },
          build: (seed) => natilleraFor(seed, wallet ?? undefined).create(params),
          readBack: (seed) => readWith(seed, wallet),
          rememberSeed: (usedSeed) => saveSeed(NETWORK, usedSeed),
        },
        lang,
      );
      setNotice(created);
      record("create", created);
    } catch (createError) {
      setError(t("create.failed", { error: errorMessage(createError) }));
      record("create", t("create.heading"), errorMessage(createError));
    } finally {
      setBusy(null);
    }
  };

  /** Apply the shared documents the URL fragment carried. */
  const applyShared = (): void => {
    if (shared === null || shared.kind !== "ok") return;
    const load = shared.load;
    setRecovered(false);
    setRulebook({ reglamento: load.reglamento, problem: null, restored: false });
    setRoster(load.members);
    try {
      saveReglamento(seedText, load.reglamento);
      saveMembers(seedText, load.members);
    } catch {
      // A browser without storage keeps them for this visit; the page says so.
    }
    record(
      "share",
      t("audit.detail.share", {
        members: load.members.length,
        rejected: load.rejectedFields.length + load.rejectedRows.length,
      }),
    );
    setShared(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  };

  const dismissShared = (): void => {
    setShared(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
    }
  };

  const exportAudit = (): void => {
    const blob = new Blob([serializeAudit(audit)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "registro-acciones.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const seedParses = (() => {
    try {
      parseSeedText(seedText, lang);
      return true;
    } catch {
      return false;
    }
  })();

  // The contract library needs the same seed the actions use when a round-1
  // contribution completes the round and the turn order must be drawn.
  const activeSeed = (() => {
    try {
      return parseSeedText(seedText, lang);
    } catch {
      return undefined;
    }
  })();

  // A malformed seed disables the load button, so say why instead of leaving a
  // disabled control with no explanation.
  const seedProblem = (() => {
    if (seedText.trim() === "") return null;
    try {
      parseSeedText(seedText, lang);
      return null;
    } catch (seedError) {
      return errorMessage(seedError);
    }
  })();

  const themeKey = (pref: ThemePref) =>
    pref === "system" ? "theme.system" : pref === "light" ? "theme.light" : "theme.dark";

  return (
    <div className="app">
      <header className="masthead">
        <div className="masthead-brand">
          <span className="logo-badge">
            <Logo size={42} />
          </span>
          <div>
            <h1>{t("app.title")}</h1>
            <p className="muted masthead-tagline">{t("app.tagline")}</p>
          </div>
        </div>
        <div className="masthead-side">
          <span className="badge" title={t("app.networkBadgeTitle")}>
            {NETWORK}
          </span>
          <div className="controls" aria-label={t("app.controls.label")}>
            <button
              type="button"
              className="icon-control"
              aria-label={t("app.controls.language")}
              title={`${t("app.controls.language")}: ${lang === "es" ? t("lang.es") : t("lang.en")}`}
              onClick={() => setLang(lang === "es" ? "en" : "es")}
            >
              {/* Globo: el idioma activo se lee en el title, no gasta espacio. */}
              <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.8" />
                <path d="M3 12h18M12 3c2.5 2.5 2.5 15 0 18M12 3c-2.5 2.5-2.5 15 0 18" fill="none" stroke="currentColor" strokeWidth="1.6" />
              </svg>
              <span className="icon-control-code">{lang === "es" ? "ES" : "EN"}</span>
            </button>
            <button
              type="button"
              className="icon-control"
              aria-label={t("app.controls.theme")}
              title={`${t("app.controls.theme")}: ${t(themeKey(themePref))}`}
              onClick={() =>
                chooseTheme(
                  themePref === "system" ? "light" : themePref === "light" ? "dark" : "system",
                )
              }
            >
              {themePref === "system" ? (
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="12" rx="2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M8 20h8M12 16v4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                </svg>
              ) : themePref === "light" ? (
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" strokeWidth="1.8" />
                  <path d="M12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.9 1.9M17.2 17.2l1.9 1.9M19.1 4.9l-1.9 1.9M6.8 17.2l-1.9 1.9" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a6.8 6.8 0 0 0 10.5 10.5z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          </div>
        </div>
      </header>

      {configurationErrors.length > 0 ? (
        <div className="banner warn" role="status">
          {configurationErrors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      ) : null}

      {shared === null ? null : (
        <div className={shared.kind === "ok" ? "banner ok" : "banner danger"} role="status">
          {shared.kind === "ok" ? (
            <>
              <p>{t("share.hashBanner")}</p>
              <p className="muted small">
                {t("share.loaded", { members: shared.load.members.length })}
                {shared.load.rejectedFields.length + shared.load.rejectedRows.length === 0
                  ? ""
                  : t("share.rejected", {
                      count:
                        shared.load.rejectedFields.length + shared.load.rejectedRows.length,
                    })}
              </p>
              <div className="row">
                <button type="button" onClick={applyShared}>
                  {t("share.hashApply")}
                </button>
                <button type="button" className="ghost" onClick={dismissShared}>
                  {t("share.hashDismiss")}
                </button>
              </div>
            </>
          ) : (
            <>
              <p>{shared.message}</p>
              <button type="button" className="ghost" onClick={dismissShared}>
                {t("share.hashDismiss")}
              </button>
            </>
          )}
        </div>
      )}

      <section className="card" aria-labelledby="wallet-heading">
        <header className="card-head">
          <h2 id="wallet-heading">{t("wallet.heading")}</h2>
          <p className="muted">{t("wallet.blurb", { network: NETWORK })}</p>
        </header>

        {wallet === null ? (
          <>
            <div className="row">
              {wallets.length === 0 ? (
                <p className="reason">{t("wallet.noneFound")}</p>
              ) : (
                <>
                  <select
                    value={selectedWallet}
                    onChange={(event) => setSelectedWallet(event.target.value)}
                    aria-label={t("wallet.selectLabel")}
                  >
                    {wallets.map((installed) => (
                      <option key={installed.id} value={installed.id}>
                        {installed.name}
                      </option>
                    ))}
                  </select>
                  <button type="button" onClick={() => void connect()} disabled={connecting}>
                    {connecting ? t("wallet.connecting") : t("wallet.connect")}
                  </button>
                </>
              )}
            </div>

            {demoAvailable ? (
              <div className="banner warn" role="status">
                <p>{t("wallet.demoWarning")}</p>
                {demoRefusal === null ? (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void connectDemo()}
                    disabled={connecting}
                  >
                    {connecting ? t("wallet.demoConnecting") : t("wallet.demoUse")}
                  </button>
                ) : (
                  <p className="reason">{demoRefusal}</p>
                )}
              </div>
            ) : null}
          </>
        ) : (
          <div className="row">
            <p>
              {t("wallet.connected")} <code>{shortKey(keyHash ?? "", 10, 8)}</code>{" "}
              <span className="muted">
                {t("wallet.networkId", {
                  id: walletNetworkId ?? 0,
                  demo: walletKind === "demo" ? t("wallet.demoTag") : "",
                })}
              </span>
            </p>
            <button type="button" className="ghost" onClick={disconnect}>
              {t("wallet.disconnect")}
            </button>
          </div>
        )}

        {walletNetworkId === 1 ? (
          <p className="reason">{t("wallet.mainnetWarning", { network: NETWORK })}</p>
        ) : null}
        {walletError === null ? null : <p className="reason">{walletError}</p>}
      </section>

      <section className="card" aria-labelledby="seed-heading">
        <header className="card-head">
          <h2 id="seed-heading">{t("seed.heading")}</h2>
          <p className="muted">{t("seed.blurb")}</p>
          <p className="muted small">{t("seed.storageNote")}</p>
        </header>
        <div className="row">
          <label className="field grow">
            <span>{t("seed.label")}</span>
            <input
              value={seedText}
              spellCheck={false}
              placeholder={t("seed.placeholder")}
              onChange={(event) => {
                setSeedText(event.target.value);
                // The previous seed's verdict (missing, closed, failed) is about
                // another value: drop it as soon as this one changes.
                setLoadProblem(null);
              }}
            />
          </label>
          <button type="button" onClick={() => void reload()} disabled={loading || !seedParses}>
            {loading ? t("seed.reading") : t("seed.load")}
          </button>
        </div>
        {seedProblem === null ? null : (
          <p className="reason" role="status">
            {seedProblem}
          </p>
        )}
        {loadProblem === null ? null : (
          <p className={loadProblem.kind === "closed" ? "muted" : "reason"} role="status">
            {loadProblem.message}
          </p>
        )}
      </section>

      <section className="card" aria-labelledby="settings-heading">
        <header className="card-head">
          <h2 id="settings-heading">{t("settings.heading")}</h2>
          <p className="muted">{t("settings.blurb")}</p>
        </header>
        {settingsProblem(settings, lang) === null ? null : (
          <p className="reason" role="status">
            {settingsProblem(settings, lang)}
          </p>
        )}
        {settingsNotice(settings, lang) === null ? null : (
          <p className="reason" role="status">
            {settingsNotice(settings, lang)}
          </p>
        )}
        {settingsStatusText(settings, lang) === null ? null : (
          <p className="muted small">{settingsStatusText(settings, lang)}</p>
        )}
      </section>

      {rulebook.problem === null ? null : (
        <div className="banner warn" role="status">
          <p>{rulebook.problem}</p>
        </div>
      )}

      {recovered ? (
        <p className="muted small" role="status">
          {t("seed.recovered")}
        </p>
      ) : null}

      <ReglamentoSummary reglamento={reglamento} onEdit={() => setRulebookOpen(true)} />

      <ChainBookPanel />

      {rulebookOpen ? (
        <ReglamentoPanel
          reglamento={reglamento}
          seed={seedText.trim() === "" ? null : seedText.trim()}
          onChange={updateReglamento}
          onMembersChange={setRoster}
          onClose={() => setRulebookOpen(false)}
          onSaved={(saved) => record("rulebookSave", t("audit.detail.save", { count: saved.length }))}
        />
      ) : null}

      {notice === null ? null : (
        <div className="banner ok" role="status">
          <p>{notice}</p>
        </div>
      )}
      {error === null ? null : (
        <div className="banner danger" role="alert">
          <p>{error}</p>
        </div>
      )}

      {loaded === null ? (
        <section className="card">
          <p className="muted">
            {loading ? t("seed.readingState") : t("seed.noneLoaded")}
          </p>
        </section>
      ) : (
        <>
          <StatePanel loaded={loaded} keyHash={keyHash} />
          <ActionsPanel
            state={loaded.state}
            lovelace={loaded.lovelace}
            keyHash={keyHash}
            seed={activeSeed}
            busy={busy}
            onRun={run}
            actions={actions}
          />
        </>
      )}

      <CreatePanel
        busy={busy}
        connected={wallet !== null}
        hasSeed={seedParses}
        reglamento={reglamento}
        members={roster}
        onCreate={create}
      />

      <AuditPanel entries={audit} onExport={exportAudit} />

      <footer className="footer muted small">{t("app.footer")}</footer>
    </div>
  );
}
