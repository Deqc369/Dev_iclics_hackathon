import type { LoadedNatillera } from "../chain";
import { commissionOf, payoutOf, roundPotOf } from "@natillera/core";

import { roundAlert } from "../alerts";
import { formatAda, formatBps, shortKey } from "../format";
import { useT } from "../i18nReact";

type Props = {
  loaded: LoadedNatillera;
  keyHash: string | null;
};

/** Everything the datum says, laid out to be read without a decoder. */
export function StatePanel({ loaded, keyHash }: Props) {
  const t = useT();
  const { state, lovelace } = loaded;
  const memberCount = state.members.length;
  const finished = state.round > BigInt(memberCount);
  const turn = finished ? null : (state.order[Number(state.round - 1n)] ?? null);
  const commission = commissionOf(state.contribution, memberCount, state.commissionBps);
  const payout = payoutOf(state.contribution, memberCount, state.commissionBps);
  const paidThisRound = state.contributed.length;
  const alert = roundAlert(state);
  const alertTime =
    alert.kind === "none"
      ? ""
      : alert.unit === "menos"
        ? t("state.alert.lessThanHour")
        : `${alert.count} ${t(`unit.${alert.unit}`)}`;

  return (
    <section className="card" aria-labelledby="state-heading">
      <header className="card-head">
        <h2 id="state-heading">{t("state.heading")}</h2>
        <p className="muted">{t("state.blurb")}</p>
      </header>

      {/* The one thing the facts below cannot say on their own: a round whose
          deadline passed can be cancelled, and the clock on the open round is
          the only event this club has to watch. Nothing to show when the round
          is complete or the natillera is finished. */}
      {alert.kind === "none" ? null : (
        <div className={alert.kind === "expired" ? "banner warn" : "banner"} role="status">
          <p>
            {alert.kind === "expired"
              ? t("state.alert.expired", { time: alertTime })
              : t("state.alert.ahead", { time: alertTime })}
          </p>
        </div>
      )}

      <dl className="facts">
        <div>
          <dt>{t("state.organizer")}</dt>
          <dd title={state.organizer}>
            {shortKey(state.organizer)}
            {keyHash === state.organizer ? <span className="tag you">{t("state.tagYou")}</span> : null}
          </dd>
        </div>
        <div>
          <dt>{t("state.round")}</dt>
          <dd>
            {finished
              ? t("state.roundFinished")
              : t("state.roundOf", { round: state.round.toString(), count: memberCount })}
          </dd>
        </div>
        <div>
          <dt>{t("state.contribution")}</dt>
          <dd>{t("state.contributionValue", { amount: formatAda(state.contribution) })}</dd>
        </div>
        <div>
          <dt>{t("state.commission")}</dt>
          <dd>
            {formatBps(state.commissionBps)}{" "}
            <span className="muted">
              {t("state.commissionThisRound", { amount: formatAda(commission) })}
            </span>
          </dd>
        </div>
        <div>
          <dt>{t("state.whoseTurn")}</dt>
          <dd title={turn ?? undefined}>
            {turn === null ? t("state.none") : shortKey(turn)}
            {turn !== null && turn === keyHash ? <span className="tag you">{t("state.tagYou")}</span> : null}
          </dd>
        </div>
        <div>
          <dt>{t("state.collects")}</dt>
          <dd>
            {formatAda(payout)}{" "}
            <span className="muted">{t("state.potOf", { amount: formatAda(roundPotOf(state)) })}</span>
          </dd>
        </div>
        <div>
          <dt>{t("state.pot")}</dt>
          <dd>{formatAda(lovelace)}</dd>
        </div>
        <div>
          <dt>{t("state.paidThisRound")}</dt>
          <dd>{t("state.paidCount", { paid: paidThisRound, count: memberCount })}</dd>
        </div>
      </dl>

      <table className="members">
        <caption className="muted">{t("state.membersCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("state.col.turn")}</th>
            <th scope="col">{t("state.col.member")}</th>
            <th scope="col">{t("state.col.paid")}</th>
            <th scope="col">{t("state.col.collected")}</th>
          </tr>
        </thead>
        <tbody>
          {state.members.map((member) => {
            const position = state.order.indexOf(member);
            const isTurn = turn !== null && member === turn;
            const hasPaid = state.contributed.includes(member);
            const hasCollected = state.collected.includes(member);
            return (
              <tr key={member} className={isTurn ? "is-turn" : undefined}>
                <td>{position < 0 ? t("state.none") : position + 1}</td>
                <td title={member}>
                  {shortKey(member)}
                  {member === keyHash ? <span className="tag you">{t("state.tagYou")}</span> : null}
                  {member === state.organizer ? <span className="tag">{t("state.tagOrganizer")}</span> : null}
                </td>
                <td>
                  {hasPaid ? (
                    <span className="yes">{t("common.yes")}</span>
                  ) : (
                    <span className="no">{t("common.no")}</span>
                  )}
                </td>
                <td>
                  {hasCollected ? (
                    <span className="yes">{t("common.yes")}</span>
                  ) : (
                    <span className="no">{t("common.no")}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="muted small">
        {t("state.turnOrder", {
          order: state.order.map((member) => shortKey(member, 6, 4)).join(" → "),
        })}
      </p>
    </section>
  );
}
