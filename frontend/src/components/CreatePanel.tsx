import { useState } from "react";

import type { BuiltTx } from "@meshsdk/core";
import {
  MAX_COMMISSION_BPS,
  validateCreateParams,
  type CreateNatilleraParams,
} from "@natillera/core";

import { errorMessage, parseAda, parseKeyList, parsePercentToBps } from "../format";
import { formatFieldInput, type Reglamento } from "../reglamento";

type Props = {
  busy: string | null;
  connected: boolean;
  hasSeed: boolean;
  /** The active rulebook: the create form takes its defaults from it. */
  reglamento: Reglamento;
  onRun: (label: string, build: () => Promise<BuiltTx>) => Promise<void>;
  create: (params: CreateNatilleraParams) => Promise<BuiltTx>;
};

/** The one-time flow that mints the state token and locks the initial datum. */
export function CreatePanel({ busy, connected, hasSeed, reglamento, onRun, create }: Props) {
  const [membersText, setMembersText] = useState("");
  const [orderText, setOrderText] = useState("");
  // Defaults come from the rulebook, not from this component: change the
  // reglamento and the form opens with the agreed contribution and commission.
  const [contributionText, setContributionText] = useState(() =>
    formatFieldInput("cuota", reglamento.cuota),
  );
  const [commissionText, setCommissionText] = useState(() =>
    formatFieldInput("comisionBps", reglamento.comisionBps),
  );

  /** How many member keys are pasted, when they all parse. */
  const memberCount = (() => {
    try {
      return parseKeyList(membersText, "Members").length;
    } catch {
      return null;
    }
  })();
  const expectedMembers = typeof reglamento.socios === "number" ? reglamento.socios : 0;
  const readParams = (): CreateNatilleraParams => {
    const members = parseKeyList(membersText, "Members");
    const order = orderText.trim() === "" ? members : parseKeyList(orderText, "Order");
    const contribution = parseAda(contributionText);
    const commissionBps = parsePercentToBps(commissionText);
    validateCreateParams({ members, order, contribution, commissionBps });
    return { members, order, contribution, commissionBps };
  };

  const reason = (() => {
    if (!connected) return "Connect a wallet to create a natillera.";
    if (!hasSeed) return "Load a seed UTxO above: it is what identifies this natillera.";
    try {
      readParams();
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  })();

  return (
    <section className="card" aria-labelledby="create-heading">
      <header className="card-head">
        <h2 id="create-heading">Create a natillera</h2>
        <p className="muted">
          Mints the one-shot state token from the seed UTxO above, so the seed is the
          natillera&apos;s identity: everyone else addresses it with the same seed. The
          organizer is the connected wallet&apos;s payment key. At least three members.
        </p>
      </header>

      <label className="field">
        <span>Members — 56-hex verification key hashes</span>
        <textarea
          rows={3}
          value={membersText}
          placeholder="one per line, or comma separated"
          onChange={(event) => setMembersText(event.target.value)}
        />
      </label>
      <p className="muted small">
        El reglamento prevé {expectedMembers} socio(s). Las llaves no se pueden inventar:
        se pegan aquí.
        {memberCount !== null && memberCount !== expectedMembers
          ? ` Hay ${memberCount} clave(s) pegada(s) y el reglamento prevé ${expectedMembers}. No bloquea la creación; ajusta el reglamento o la lista.`
          : ""}
      </p>

      <label className="field">
        <span>Turn order (optional — leave blank to use the roster order)</span>
        <textarea
          rows={2}
          value={orderText}
          placeholder="every member exactly once, in turn order"
          onChange={(event) => setOrderText(event.target.value)}
        />
      </label>

      <div className="row">
        <label className="field">
          <span>Contribution per member, per round (ADA)</span>
          <input
            inputMode="decimal"
            value={contributionText}
            onChange={(event) => setContributionText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Organizer commission (%)</span>
          <input
            inputMode="decimal"
            value={commissionText}
            onChange={(event) => setCommissionText(event.target.value)}
          />
        </label>
      </div>
      <p className="muted small">
        The commission is capped on chain at {(Number(MAX_COMMISSION_BPS) / 100).toFixed(0)}% of
        the round pot. La cuota y la comisión abren con lo que dice el reglamento; aquí se
        pueden cambiar para esta natillera.
      </p>

      <button
        type="button"
        disabled={reason !== null || busy !== null}
        onClick={() => void onRun("Create", () => create(readParams()))}
      >
        Create the natillera
      </button>
      <p className={reason === null ? "muted small" : "reason"}>
        {reason ?? "Builds, signs and submits the create transaction with the connected wallet."}
      </p>
    </section>
  );
}
