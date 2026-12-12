import { useState } from "react";

import type { BuiltTx } from "@meshsdk/core";
import { MAX_COMMISSION_BPS, validateCreateParams, type CreateNatilleraParams } from "@natillera/core";

import { errorMessage, parseAda, parseKeyList, parsePercentToBps } from "../format";

type Props = {
  busy: string | null;
  connected: boolean;
  hasSeed: boolean;
  onRun: (label: string, build: () => Promise<BuiltTx>) => Promise<void>;
  create: (params: CreateNatilleraParams) => Promise<BuiltTx>;
};

/** The one-time flow that mints the state token and locks the initial datum. */
export function CreatePanel({ busy, connected, hasSeed, onRun, create }: Props) {
  const [membersText, setMembersText] = useState("");
  const [orderText, setOrderText] = useState("");
  const [contributionText, setContributionText] = useState("10");
  const [commissionText, setCommissionText] = useState("0");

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
        the round pot.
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
