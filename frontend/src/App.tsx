import { useCallback, useEffect, useState } from "react";

import { BrowserWallet, type BuiltTx } from "@meshsdk/core";
import type { CreateNatilleraParams, NatilleraContract } from "@natillera/core";

import {
  natilleraFor,
  readNatillera,
  walletKeyHash,
  type LoadedNatillera,
  type SeedRef,
} from "./chain";
import { CONFIGURED_SEED, NETWORK, configErrors } from "./config";
import { errorMessage, parseSeedText, shortKey } from "./format";
import { loadReglamento, type Reglamento } from "./reglamento";
import { ActionsPanel } from "./components/ActionsPanel";
import { CreatePanel } from "./components/CreatePanel";
import { ReglamentoPanel, ReglamentoSummary } from "./components/ReglamentoPanel";
import { StatePanel } from "./components/StatePanel";

type InstalledWallet = { id: string; name: string; icon: string; version: string };

export function App() {
  const [wallets, setWallets] = useState<InstalledWallet[]>([]);
  const [selectedWallet, setSelectedWallet] = useState("");
  const [wallet, setWallet] = useState<BrowserWallet | null>(null);
  const [keyHash, setKeyHash] = useState<string | null>(null);
  const [walletNetworkId, setWalletNetworkId] = useState<number | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [walletError, setWalletError] = useState<string | null>(null);

  const [seedText, setSeedText] = useState(CONFIGURED_SEED);
  const [loaded, setLoaded] = useState<LoadedNatillera | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The rulebook lives in this browser, one document per natillera. It is read
  // once, keyed by the configured seed; the panel persists later edits under the
  // seed currently in the field (the single key when there is none yet).
  const [rulebook, setRulebook] = useState(() => loadReglamento(CONFIGURED_SEED));
  const [rulebookOpen, setRulebookOpen] = useState(false);
  // "Recuperamos lo que llevaba escrito": true only until the first edit of this
  // visit, so the line describes something that just happened, not ancient history.
  const [recovered, setRecovered] = useState(() => rulebook.restored);
  const reglamento = rulebook.reglamento;

  const updateReglamento = (next: Reglamento): void => {
    setRecovered(false);
    setRulebook((current) => ({ ...current, reglamento: next }));
  };

  const configurationErrors = configErrors();

  useEffect(() => {
    const installed = BrowserWallet.getInstalledWallets();
    setWallets(installed);
    if (installed.length > 0) setSelectedWallet(installed[0]?.id ?? "");
  }, []);

  const readWith = useCallback(async (seed: SeedRef, activeWallet: BrowserWallet | null) => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await readNatillera(seed, activeWallet ?? undefined);
      setLoaded(result);
      return result;
    } catch (readError) {
      setLoaded(null);
      setLoadError(errorMessage(readError));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const reload = useCallback(async () => {
    let seed: SeedRef;
    try {
      seed = parseSeedText(seedText);
    } catch (seedError) {
      setLoaded(null);
      setLoadError(errorMessage(seedError));
      return;
    }
    await readWith(seed, wallet);
  }, [seedText, wallet, readWith]);

  // Load once on start when a seed came from the environment, so the page is
  // useful without a click. Without one, the seed field waits for input.
  useEffect(() => {
    if (CONFIGURED_SEED === "") return;
    void (async () => {
      let seed: SeedRef;
      try {
        seed = parseSeedText(CONFIGURED_SEED);
      } catch (seedError) {
        setLoadError(errorMessage(seedError));
        return;
      }
      await readWith(seed, null);
    })();
  }, [readWith]);

  const connect = async (): Promise<void> => {
    if (selectedWallet === "") {
      setWalletError("Pick an installed wallet first.");
      return;
    }
    setConnecting(true);
    setWalletError(null);
    try {
      const enabled = await BrowserWallet.enable(selectedWallet);
      const [hash, networkId] = await Promise.all([
        walletKeyHash(enabled),
        enabled.getNetworkId(),
      ]);
      setWallet(enabled);
      setKeyHash(hash);
      setWalletNetworkId(networkId);
    } catch (connectError) {
      setWalletError(errorMessage(connectError));
    } finally {
      setConnecting(false);
    }
  };

  const disconnect = (): void => {
    setWallet(null);
    setKeyHash(null);
    setWalletNetworkId(null);
  };

  /**
   * The seed and the wallet of this session. Every action builds through a fresh
   * contract so it always addresses the natillera currently in the seed field.
   */
  const contractNow = (): NatilleraContract => {
    if (wallet === null) throw new Error("Connect a wallet first.");
    return natilleraFor(parseSeedText(seedText), wallet);
  };

  const run = async (label: string, build: () => Promise<BuiltTx>): Promise<void> => {
    setBusy(label);
    setError(null);
    setNotice(null);
    try {
      const built = await build();
      await built.sign();
      if (built.signedTx === undefined) {
        const missing = built.missing.map((needed) => shortKey(needed.keyHash)).join(", ");
        setNotice(
          `${label}: the transaction is built but still needs a signature from ` +
            `${missing === "" ? "another key" : missing}. It was NOT submitted.`,
        );
        return;
      }
      await built.submit();
      setNotice(`${label} submitted: ${built.txHash}`);
      await reload();
    } catch (actionError) {
      setError(`${label} failed: ${errorMessage(actionError)}`);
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
  };

  const create = async (params: CreateNatilleraParams): Promise<BuiltTx> =>
    contractNow().create(params);

  const seedParses = (() => {
    try {
      parseSeedText(seedText);
      return true;
    } catch {
      return false;
    }
  })();

  return (
    <div className="app">
      <header className="masthead">
        <div>
          <h1>Natillera</h1>
          <p className="muted">
            A rotating savings club on Cardano. The money never sits with a person: it sits
            at the validator until a round is complete and it is that member&apos;s turn.
          </p>
        </div>
        <span className="badge" title="VITE_CARDANO_NETWORK">
          {NETWORK}
        </span>
      </header>

      {configurationErrors.length > 0 ? (
        <div className="banner warn" role="status">
          {configurationErrors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      ) : null}

      <section className="card" aria-labelledby="wallet-heading">
        <header className="card-head">
          <h2 id="wallet-heading">Wallet</h2>
          <p className="muted">
            A CIP-30 wallet in this browser (Eternl, Lace, Nami). Testnet wallets only:
            the app builds for network id 0 on {NETWORK}.
          </p>
        </header>

        {wallet === null ? (
          <div className="row">
            {wallets.length === 0 ? (
              <p className="reason">
                No CIP-30 wallet found. Install Eternl, Lace or Nami, then reload this page.
              </p>
            ) : (
              <>
                <select
                  value={selectedWallet}
                  onChange={(event) => setSelectedWallet(event.target.value)}
                  aria-label="Installed wallet"
                >
                  {wallets.map((installed) => (
                    <option key={installed.id} value={installed.id}>
                      {installed.name}
                    </option>
                  ))}
                </select>
                <button type="button" onClick={() => void connect()} disabled={connecting}>
                  {connecting ? "Connecting…" : "Connect wallet"}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="row">
            <p>
              Connected: <code>{shortKey(keyHash ?? "", 10, 8)}</code>{" "}
              <span className="muted">(network id {walletNetworkId ?? 0})</span>
            </p>
            <button type="button" className="ghost" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        )}

        {walletNetworkId === 1 ? (
          <p className="reason">
            This wallet is on mainnet (network id 1) but the app builds for {NETWORK}. Switch
            the wallet to a testnet, or change VITE_CARDANO_NETWORK in the root .env.
          </p>
        ) : null}
        {walletError === null ? null : <p className="reason">{walletError}</p>}
      </section>

      <section className="card" aria-labelledby="seed-heading">
        <header className="card-head">
          <h2 id="seed-heading">Natillera</h2>
          <p className="muted">
            A natillera is identified by the seed UTxO its state-token policy was
            parameterised with. Paste it as <code>txHash#index</code>;{" "}
            <code>VITE_NATILLERA_SEED</code> prefills this field.
          </p>
        </header>
        <div className="row">
          <label className="field grow">
            <span>Seed UTxO</span>
            <input
              value={seedText}
              spellCheck={false}
              placeholder="64-hex transaction hash#output index"
              onChange={(event) => setSeedText(event.target.value)}
            />
          </label>
          <button type="button" onClick={() => void reload()} disabled={loading || !seedParses}>
            {loading ? "Reading…" : "Load state"}
          </button>
        </div>
        {loadError === null ? null : <p className="reason">{loadError}</p>}
      </section>

      {rulebook.problem === null ? null : (
        <div className="banner warn" role="status">
          <p>{rulebook.problem}</p>
        </div>
      )}

      {recovered ? (
        <p className="muted small" role="status">
          Recuperamos lo que llevaba escrito en este navegador.
        </p>
      ) : null}

      <ReglamentoSummary reglamento={reglamento} onEdit={() => setRulebookOpen(true)} />

      {rulebookOpen ? (
        <ReglamentoPanel
          reglamento={reglamento}
          seed={seedText.trim() === "" ? null : seedText.trim()}
          onChange={updateReglamento}
          onClose={() => setRulebookOpen(false)}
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
            {loading
              ? "Reading the state UTxO…"
              : "No natillera loaded. Paste its seed UTxO above and press “Load state”."}
          </p>
        </section>
      ) : (
        <>
          <StatePanel loaded={loaded} keyHash={keyHash} />
          <ActionsPanel
            state={loaded.state}
            lovelace={loaded.lovelace}
            keyHash={keyHash}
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
        onRun={run}
        create={create}
      />

      <footer className="footer muted small">
        Reads and submissions go through the configured Blockfrost-compatible provider.
        Contract logic is the off-chain library&apos;s — this page only renders it.
      </footer>
    </div>
  );
}
