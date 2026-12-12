import { useCallback, useEffect, useRef, useState } from "react";

import {
  BrowserWallet,
  toUtxo,
  type BuiltTx,
  type TxWallet,
  type UtxoInput,
} from "@meshsdk/core";
import type { CreateNatilleraParams, NatilleraContract } from "@natillera/core";

import {
  chainProvider,
  natilleraFor,
  readNatilleraOutcome,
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
import { loadMembers, type Member } from "./members";
import { loadReglamento, type Reglamento } from "./reglamento";
import { initialSeedText, saveSeed } from "./seed";
import { ActionsPanel } from "./components/ActionsPanel";
import { ChainBookPanel } from "./components/ChainBookPanel";
import { CreatePanel } from "./components/CreatePanel";
import { ReglamentoPanel, ReglamentoSummary } from "./components/ReglamentoPanel";
import { StatePanel } from "./components/StatePanel";

type InstalledWallet = { id: string; name: string; icon: string; version: string };

/** Which signer this session holds. Only the demo path adds its own sentence. */
type WalletKind = "cip30" | "demo";

/** What went wrong reading the natillera, before the chain was asked. */
type LoadProblem = { readonly kind: "seed" | "missing" | "closed" | "failed"; readonly message: string };

export function App() {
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

  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // The rulebook lives in this browser, one document per natillera. It is read
  // once, keyed by the seed the page opens with; the panel persists later edits
  // under the seed currently in the field (the single key when there is none).
  const [rulebook, setRulebook] = useState(() => loadReglamento(seedText));
  const [rulebookOpen, setRulebookOpen] = useState(false);
  // "Recuperamos lo que llevaba escrito": true only until the first edit of this
  // visit, so the line describes something that just happened, not ancient history.
  const [recovered, setRecovered] = useState(() => rulebook.restored);
  const reglamento = rulebook.reglamento;

  // The roster as the create form sees it. The rulebook panel owns the capture
  // and reports every accepted change here, so the readiness line is live.
  const [roster, setRoster] = useState<Member[]>(() => loadMembers(seedText));

  const updateReglamento = (next: Reglamento): void => {
    setRecovered(false);
    setRulebook((current) => ({ ...current, reglamento: next }));
  };

  const configurationErrors = configErrors();
  const demoRefusal = demoSignerRefusal(NETWORK);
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
        const outcome = await readNatilleraOutcome(seed, activeWallet ?? undefined);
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
    [],
  );

  const reload = useCallback(async () => {
    let seed: SeedRef;
    try {
      seed = parseSeedText(seedText);
    } catch (seedError) {
      setLoaded(null);
      setLoadProblem({ kind: "seed", message: errorMessage(seedError) });
      return;
    }
    await readWith(seed, wallet);
  }, [seedText, wallet, readWith]);

  // Load once on start when the field opened with a seed (a created natillera,
  // or the configured one), so the page is useful without a click.
  const seedOnOpen = useRef(seedText);
  useEffect(() => {
    const openingSeed = seedOnOpen.current;
    if (openingSeed === "") return;
    void (async () => {
      let seed: SeedRef;
      try {
        seed = parseSeedText(openingSeed);
      } catch (seedError) {
        setLoadProblem({ kind: "seed", message: errorMessage(seedError) });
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
      const demo = await createDemoWallet({
        mnemonic: DEMO_MNEMONIC,
        network: NETWORK,
        provider: chainProvider(),
      });
      const hash = await walletKeyHash(demo);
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
    if (wallet === null) throw new Error("Connect a wallet first.");
    return natilleraFor(parseSeedText(seedText), wallet);
  };

  /**
   * Build → sign → submit, then say what happened. This is the four redeemer
   * actions; a create decides differently (it must also read the natillera back
   * at the seed that was used), so it goes through `createNatillera` instead.
   */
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

  /**
   * Create, and say what happened only when the natillera is readable at the
   * seed that was used (see create.ts). A failure leaves the stored seed as it
   * was, so the page keeps addressing a natillera that exists.
   */
  const create = async (params: CreateNatilleraParams): Promise<void> => {
    setBusy("Create");
    setError(null);
    setNotice(null);
    try {
      const notice = await createNatillera({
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
      });
      setNotice(notice);
    } catch (createError) {
      setError(`No pudimos crear la natillera: ${errorMessage(createError)}`);
    } finally {
      setBusy(null);
    }
  };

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
          <>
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

            {demoAvailable ? (
              <div className="banner warn" role="status">
                <p>
                  La firma de demostración firma con una llave guardada en la configuración
                  de esta página, así que cualquiera que lea esta página puede usarla. Sirve
                  solo para una demostración en testnet: un despliegue real debe usar una
                  billetera CIP-30.
                </p>
                {demoRefusal === null ? (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void connectDemo()}
                    disabled={connecting}
                  >
                    {connecting ? "Conectando…" : "Usar la firma de demostración"}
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
              Connected: <code>{shortKey(keyHash ?? "", 10, 8)}</code>{" "}
              <span className="muted">
                (network id {walletNetworkId ?? 0}
                {walletKind === "demo" ? " · firma de demostración" : ""})
              </span>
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
            parameterised with. Paste it as <code>txHash#index</code>.
          </p>
          <p className="muted small">
            El seed de una natillera creada en este navegador queda guardado aquí, por red;
            VITE_NATILLERA_SEED es el respaldo cuando no hay ninguno guardado.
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
        {loadProblem === null ? null : (
          <p className={loadProblem.kind === "closed" ? "muted" : "reason"} role="status">
            {loadProblem.message}
          </p>
        )}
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

      <ChainBookPanel />

      {rulebookOpen ? (
        <ReglamentoPanel
          reglamento={reglamento}
          seed={seedText.trim() === "" ? null : seedText.trim()}
          onChange={updateReglamento}
          onMembersChange={setRoster}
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
        members={roster}
        onCreate={create}
      />

      <footer className="footer muted small">
        Reads and submissions go through the configured Blockfrost-compatible provider.
        Contract logic is the off-chain library&apos;s — this page only renders it.
      </footer>
    </div>
  );
}
