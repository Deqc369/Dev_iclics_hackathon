import { useState } from "react";

import type { BuiltTx } from "@meshsdk/core";
import {
  randomCommitment,
  reorderSigners,
  validateClose,
  validateCancel,
  validateCollect,
  validateContribute,
  validateReorder,
  type NatilleraState,
  type SeedUtxo,
} from "@natillera/core";

import type { AuditAction } from "../audit";
import { errorMessage, formatAda, parseKeyList, shortKey } from "../format";
import { contractText } from "../i18n";
import { useLang, useT } from "../i18nReact";

export type RunAction = (
  label: string,
  build: () => Promise<BuiltTx>,
  action: AuditAction,
) => Promise<void>;

type Props = {
  state: NatilleraState;
  lovelace: bigint;
  /** The connected wallet's payment key hash, or null before connecting. */
  keyHash: string | null;
  /** The seed in the field: round 1 draws the turn order on its last contribution. */
  seed?: SeedUtxo;
  busy: string | null;
  onRun: RunAction;
  actions: {
    contribute: () => Promise<BuiltTx>;
    collect: () => Promise<BuiltTx>;
    reorder: (newOrder: string[], approvers: string[]) => Promise<BuiltTx>;
    close: () => Promise<BuiltTx>;
    cancel: () => Promise<BuiltTx>;
  };
};

/** The contract's sentence for a refused action, labelled, or null. */
function libraryReason(lang: ReturnType<typeof useLang>, check: () => void): string | null {
  try {
    check();
    return null;
  } catch (error) {
    return contractText(lang, errorMessage(error));
  }
}

/**
 * The four redeemer flows. Whether each one may run is decided by the off-chain
 * library's own validators — the same rules the on-chain validator enforces —
 * so a disabled button always carries the library's explanation, labelled as
 * coming from the contract.
 */
export function ActionsPanel({ state, lovelace, keyHash, seed, busy, onRun, actions }: Props) {
  const t = useT();
  const lang = useLang();
  const [newOrderText, setNewOrderText] = useState("");
  const [approversText, setApproversText] = useState("");

  const memberCount = state.members.length;
  const finished = state.round > BigInt(memberCount);
  const ownOrderLabel = t("actions.reorder.orderLabel");
  const ownSignersLabel = t("actions.reorder.signersLabel");

  // C2: a round-1 contribution must carry a 32-byte commitment, and the one
  // that completes the round also needs the seed to draw the order. The builder
  // generates the real commitment; this placeholder only asks the library
  // whether the action is allowed, so the rule stays in one place.
  const contributeReason =
    keyHash === null
      ? t("actions.contribute.noWallet")
      : libraryReason(lang, () =>
          validateContribute(
            state,
            keyHash,
            state.round === 1n ? randomCommitment() : "",
            seed,
          ),
        );

  const collect = (() => {
    if (keyHash === null) {
      return { reason: t("actions.collect.noWallet"), payout: null as bigint | null };
    }
    try {
      // v2: the draw happens on chain when round 1 completes, so there is no
      // order to pay yet. Explain that instead of surfacing the contract's
      // "no member at position N" sentence, which reads like a bug.
      if (state.order.length === 0) {
        return {
          reason: t("actions.collect.orderPending", { n: state.members.length }),
          payout: null as bigint | null,
        };
      }
      const plan = validateCollect(state);
      const payout = plan.payout;
      if (plan.payee !== keyHash) {
        return {
          reason: t("actions.collect.notTurn", {
            payee: shortKey(plan.payee),
            you: shortKey(keyHash),
          }),
          payout,
        };
      }
      return { reason: null, payout };
    } catch (error) {
      return { reason: contractText(lang, errorMessage(error)), payout: null as bigint | null };
    }
  })();

  const reorderReason = (() => {
    if (keyHash === null) return t("actions.reorder.noWallet");
    if (keyHash !== state.organizer) {
      return t("actions.reorder.notOrganizer", {
        organizer: shortKey(state.organizer),
        you: shortKey(keyHash),
      });
    }
    let newOrder: string[];
    let approvers: string[];
    try {
      newOrder = parseKeyList(newOrderText, ownOrderLabel, lang);
      approvers = parseKeyList(approversText, ownSignersLabel, lang);
    } catch (error) {
      return errorMessage(error);
    }
    if (newOrder.length === 0) return t("actions.reorder.orderMissing");
    try {
      validateReorder(state, newOrder, reorderSigners(state, approvers));
      return null;
    } catch (error) {
      return contractText(lang, errorMessage(error));
    }
  })();

  const closeReason =
    keyHash === null
      ? t("actions.close.noWallet")
      : libraryReason(lang, () => validateClose(state, lovelace));

  // C1: la salida cuando una ronda queda trabada. La regla la dicta el
  // validador —plazo vencido y ronda incompleta—, así que el motivo sale de
  // `validateCancel` y no se reescribe acá.
  const cancelReason =
    keyHash === null
      ? t("actions.cancel.noWallet")
      : libraryReason(lang, () => validateCancel(state, lovelace));

  const disabled = (reason: string | null): boolean => reason !== null || busy !== null;
  const shown = (reason: string | null, fallback: string): string => reason ?? fallback;

  return (
    <section className="card" aria-labelledby="actions-heading">
      <header className="card-head">
        <h2 id="actions-heading">{t("actions.heading")}</h2>
        <p className="muted">{t("actions.blurb")}</p>
      </header>

      <div className="action">
        <button
          type="button"
          disabled={disabled(contributeReason)}
          onClick={() => void onRun(t("actions.label.contribute"), actions.contribute, "contribute")}
        >
          {t("actions.contribute", { amount: formatAda(state.contribution) })}
        </button>
        <p className={contributeReason === null ? "muted small" : "reason"}>
          {shown(contributeReason, t("actions.contribute.help"))}
        </p>
      </div>

      <div className="action">
        <button
          type="button"
          disabled={disabled(collect.reason)}
          onClick={() => void onRun(t("actions.label.collect"), actions.collect, "collect")}
        >
          {t("actions.collect")}
        </button>
        <p className={collect.reason === null ? "muted small" : "reason"}>
          {shown(
            collect.reason,
            t("actions.collect.help", { amount: formatAda(collect.payout ?? 0n) }),
          )}
        </p>
      </div>

      <div className="action">
        <label className="field">
          <span>{t("actions.reorder.orderLabel")}</span>
          <textarea
            rows={2}
            value={newOrderText}
            placeholder={state.members.map((member) => shortKey(member)).join(", ")}
            onChange={(event) => setNewOrderText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t("actions.reorder.signersLabel")}</span>
          <textarea
            rows={2}
            value={approversText}
            placeholder={t("actions.reorder.signersPlaceholder")}
            onChange={(event) => setApproversText(event.target.value)}
          />
        </label>
        <button
          type="button"
          disabled={disabled(reorderReason)}
          onClick={() =>
            void onRun(
              t("actions.label.reorder"),
              () =>
                actions.reorder(
                  parseKeyList(newOrderText, ownOrderLabel, lang),
                  parseKeyList(approversText, ownSignersLabel, lang),
                ),
              "reorder",
            )
          }
        >
          {t("actions.reorder")}
        </button>
        <p className={reorderReason === null ? "muted small" : "reason"}>
          {shown(reorderReason, t("actions.reorder.help"))}
        </p>
      </div>

      <div className="action">
        <button
          type="button"
          disabled={disabled(closeReason)}
          onClick={() => void onRun(t("actions.label.close"), actions.close, "close")}
        >
          {t("actions.close")}
        </button>
        <p className={closeReason === null ? "muted small" : "reason"}>
          {shown(
            closeReason,
            finished
              ? t("actions.close.help", { amount: formatAda(lovelace) })
              : t("actions.close.notFinished"),
          )}
        </p>
      </div>
      <div className="action">
        <button
          type="button"
          disabled={disabled(cancelReason)}
          onClick={() => void onRun(t("actions.label.cancel"), actions.cancel, "close")}
        >
          {t("actions.cancel")}
        </button>
        <p className={cancelReason === null ? "muted small" : "reason"}>
          {shown(
            cancelReason,
            t("actions.cancel.help"),
          )}
        </p>
      </div>

    </section>
  );
}
