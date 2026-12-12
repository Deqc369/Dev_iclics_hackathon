import { useState } from "react";

import type { BuiltTx } from "@meshsdk/core";
import {
  reorderSigners,
  validateClose,
  validateCollect,
  validateContribute,
  validateReorder,
  type NatilleraState,
} from "@natillera/core";

import { errorMessage, formatAda, parseKeyList, shortKey } from "../format";

export type RunAction = (
  label: string,
  build: () => Promise<BuiltTx>,
) => Promise<void>;

type Props = {
  state: NatilleraState;
  lovelace: bigint;
  /** The connected wallet's payment key hash, or null before connecting. */
  keyHash: string | null;
  busy: string | null;
  onRun: RunAction;
  actions: {
    contribute: () => Promise<BuiltTx>;
    collect: () => Promise<BuiltTx>;
    reorder: (newOrder: string[], approvers: string[]) => Promise<BuiltTx>;
    close: () => Promise<BuiltTx>;
  };
};

/** The sentence that explains why an action is disabled, or null when allowed. */
function reasonOf(check: () => void): string | null {
  try {
    check();
    return null;
  } catch (error) {
    return errorMessage(error);
  }
}

/**
 * The four redeemer flows. Whether each one may run is decided by the off-chain
 * library's own validators — the same rules the on-chain validator enforces —
 * so a disabled button always carries the library's explanation.
 */
export function ActionsPanel({ state, lovelace, keyHash, busy, onRun, actions }: Props) {
  const [newOrderText, setNewOrderText] = useState("");
  const [approversText, setApproversText] = useState("");

  const memberCount = state.members.length;
  const finished = state.round > BigInt(memberCount);

  const contributeReason =
    keyHash === null
      ? "Connect a wallet to contribute."
      : reasonOf(() => validateContribute(state, keyHash));

  const collect = (() => {
    if (keyHash === null) {
      return { reason: "Connect a wallet to collect the pot.", payout: null as bigint | null };
    }
    try {
      const plan = validateCollect(state);
      const payout = plan.payout;
      if (plan.payee !== keyHash) {
        return {
          reason:
            `It is ${shortKey(plan.payee)}'s turn, not yours (this wallet is ` +
            `${shortKey(keyHash)}). Only the member whose turn it is can collect the pot.`,
          payout,
        };
      }
      return { reason: null, payout };
    } catch (error) {
      return { reason: errorMessage(error), payout: null as bigint | null };
    }
  })();

  const reorderReason = (() => {
    if (keyHash === null) return "Connect a wallet to reorder the turns.";
    if (keyHash !== state.organizer) {
      return (
        `Only the organizer (${shortKey(state.organizer)}) can reorder the turns; ` +
        `this wallet is ${shortKey(keyHash)}.`
      );
    }
    try {
      const newOrder = parseKeyList(newOrderText, "New order");
      const approvers = parseKeyList(approversText, "Signers");
      if (newOrder.length === 0) {
        return "Type the new turn order below: every member key hash, comma separated, in order.";
      }
      validateReorder(state, newOrder, reorderSigners(state, approvers));
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  })();

  const closeReason =
    keyHash === null ? "Connect a wallet to close the natillera." : reasonOf(() => validateClose(state));

  const disabled = (reason: string | null): boolean => reason !== null || busy !== null;

  return (
    <section className="card" aria-labelledby="actions-heading">
      <header className="card-head">
        <h2 id="actions-heading">Actions</h2>
        <p className="muted">
          Each action builds the transaction with the off-chain library, signs it with the
          connected wallet, and submits it through the provider.
        </p>
      </header>

      <div className="action">
        <button
          type="button"
          disabled={disabled(contributeReason)}
          onClick={() => void onRun("Contribute", actions.contribute)}
        >
          Contribute {formatAda(state.contribution)}
        </button>
        <p className={contributeReason === null ? "muted small" : "reason"}>
          {contributeReason ??
            "Adds exactly one contribution to the pot and records this member as paid for the round."}
        </p>
      </div>

      <div className="action">
        <button
          type="button"
          disabled={disabled(collect.reason)}
          onClick={() => void onRun("Collect", actions.collect)}
        >
          Collect the pot
        </button>
        <p className={collect.reason === null ? "muted small" : "reason"}>
          {collect.reason ??
            `Pays ${formatAda(collect.payout ?? 0n)} to this member and advances the round.`}
        </p>
      </div>

      <div className="action">
        <label className="field">
          <span>New turn order</span>
          <textarea
            rows={2}
            value={newOrderText}
            placeholder={state.members.map((member) => shortKey(member)).join(", ")}
            onChange={(event) => setNewOrderText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>Member signatures you can provide (the organizer is added automatically)</span>
          <textarea
            rows={2}
            value={approversText}
            placeholder="56-hex member key hashes, comma separated"
            onChange={(event) => setApproversText(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={disabled(reorderReason)}
          onClick={() =>
            void onRun("Reorder", () =>
              actions.reorder(
                parseKeyList(newOrderText, "New order"),
                parseKeyList(approversText, "Signers"),
              ),
            )
          }
        >
          Reorder turns
        </button>
        <p className={reorderReason === null ? "muted small" : "reason"}>
          {reorderReason ??
            "Replaces the future turn order. Turns that already collected keep their position."}
        </p>
      </div>

      <div className="action">
        <button
          type="button"
          disabled={disabled(closeReason)}
          onClick={() => void onRun("Close", actions.close)}
        >
          Close the natillera
        </button>
        <p className={closeReason === null ? "muted small" : "reason"}>
          {closeReason ??
            (finished
              ? `Burns the state token and returns the remaining ${formatAda(lovelace)} to the organizer.`
              : "Close is available once every round has been paid.")}
        </p>
      </div>
    </section>
  );
}
