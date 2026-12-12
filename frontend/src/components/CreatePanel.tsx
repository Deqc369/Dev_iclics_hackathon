import { useState } from "react";

import {
  MAX_COMMISSION_BPS,
  validateCreateParams,
  type CreateNatilleraParams,
} from "@natillera/core";

import { errorMessage, parseAda, parseKeyList, parsePercentToBps } from "../format";
import { useLang, useT } from "../i18nReact";
import {
  MIN_MEMBERS_ON_CHAIN,
  memberKeyHash,
  membersWithKeys,
  type Member,
} from "../members";
import { formatFieldInput, type Reglamento } from "../reglamento";

type Props = {
  busy: string | null;
  connected: boolean;
  hasSeed: boolean;
  /** The active rulebook: the create form takes its defaults from it. */
  reglamento: Reglamento;
  /** The roster from the rulebook panel: the readiness line is built from it. */
  members: readonly Member[];
  /**
   * Build, sign, submit and confirm the create. The page owns the notice and
   * the error: this panel only reports a click (see `createNatillera`).
   */
  onCreate: (params: CreateNatilleraParams) => Promise<void>;
};

/** The one-time flow that mints the state token and locks the initial datum. */
export function CreatePanel({
  busy,
  connected,
  hasSeed,
  reglamento,
  members,
  onCreate,
}: Props) {
  const t = useT();
  const lang = useLang();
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
      return parseKeyList(membersText, t("create.what.members"), lang).length;
    } catch {
      return null;
    }
  })();
  const expectedMembers = typeof reglamento.socios === "number" ? reglamento.socios : 0;

  // The bridge from the book to the chain, counted rather than assumed: the
  // keys that are actually in the roster, and the on-chain minimum.
  const bookMembers = membersWithKeys(members);
  const bookKeys = bookMembers.length;
  const readiness =
    members.length === 0
      ? t("create.rosterEmpty")
      : t("create.rosterReady", {
          withKey: bookKeys,
          total: members.length,
          verb: t(bookKeys === 1 ? "create.rosterHas" : "create.rosterHave"),
          min: MIN_MEMBERS_ON_CHAIN,
        });

  const readParams = (): CreateNatilleraParams => {
    const parsedMembers = parseKeyList(membersText, t("create.what.members"), lang);
    const order =
      orderText.trim() === ""
        ? parsedMembers
        : parseKeyList(orderText, t("create.what.order"), lang);
    const contribution = parseAda(contributionText, lang);
    const commissionBps = parsePercentToBps(commissionText, lang);
    validateCreateParams({ members: parsedMembers, order, contribution, commissionBps });
    return { members: parsedMembers, order, contribution, commissionBps };
  };

  const reason = (() => {
    if (!connected) return t("create.noWallet");
    if (!hasSeed) return t("create.noSeed");
    try {
      readParams();
      return null;
    } catch (error) {
      return errorMessage(error);
    }
  })();

  /** Fill the paste with the keys the roster really has, in the roster's order. */
  const useBookKeys = (): void => {
    setMembersText(bookMembers.map((member) => memberKeyHash(member)).join("\n"));
    setOrderText("");
  };

  return (
    <section className="card" aria-labelledby="create-heading">
      <header className="card-head">
        <h2 id="create-heading">{t("create.heading")}</h2>
        <p className="muted">{t("create.blurb")}</p>
      </header>

      <p className="muted small" role="status">
        {readiness}
      </p>
      {bookKeys >= MIN_MEMBERS_ON_CHAIN ? (
        <div className="row">
          <button type="button" className="ghost" onClick={useBookKeys} disabled={busy !== null}>
            {t("create.useBookKeys", { count: bookKeys })}
          </button>
          <span className="muted small">
            {t("create.bookOrder", {
              order: bookMembers
                .map((member, index) => `${String(index + 1)}. ${member.name}`)
                .join(" · "),
            })}
          </span>
        </div>
      ) : null}

      <label className="field">
        <span>{t("create.membersLabel")}</span>
        <textarea
          rows={3}
          value={membersText}
          placeholder={t("create.membersPlaceholder")}
          onChange={(event) => setMembersText(event.target.value)}
        />
      </label>
      <p className="muted small">
        {t("create.expected", { expected: expectedMembers })} {t("create.keysNote")}
        {memberCount !== null && memberCount !== expectedMembers
          ? t("create.countMismatch", { found: memberCount, expected: expectedMembers })
          : ""}
      </p>

      <label className="field">
        <span>{t("create.orderLabel")}</span>
        <textarea
          rows={2}
          value={orderText}
          placeholder={t("create.orderPlaceholder")}
          onChange={(event) => setOrderText(event.target.value)}
        />
      </label>

      <div className="row">
        <label className="field">
          <span>{t("create.contributionLabel")}</span>
          <input
            inputMode="decimal"
            value={contributionText}
            onChange={(event) => setContributionText(event.target.value)}
          />
        </label>
        <label className="field">
          <span>{t("create.commissionLabel")}</span>
          <input
            inputMode="decimal"
            value={commissionText}
            onChange={(event) => setCommissionText(event.target.value)}
          />
        </label>
      </div>
      <p className="muted small">
        {t("create.commissionCap", { percent: (Number(MAX_COMMISSION_BPS) / 100).toFixed(0) })}
      </p>

      <button
        type="button"
        disabled={reason !== null || busy !== null}
        onClick={() => void onCreate(readParams())}
      >
        {t("create.submit")}
      </button>
      <p className={reason === null ? "muted small" : "reason"}>
        {reason ?? t("create.help")}
      </p>
    </section>
  );
}
