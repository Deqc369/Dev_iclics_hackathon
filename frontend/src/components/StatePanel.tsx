import type { LoadedNatillera } from "../chain";
import { commissionOf, payoutOf, roundPotOf } from "@natillera/core";

import { formatAda, formatBps, shortKey } from "../format";

type Props = {
  loaded: LoadedNatillera;
  keyHash: string | null;
};

/** Everything the datum says, laid out to be read without a decoder. */
export function StatePanel({ loaded, keyHash }: Props) {
  const { state, lovelace } = loaded;
  const memberCount = state.members.length;
  const finished = state.round > BigInt(memberCount);
  const turn = finished ? null : (state.order[Number(state.round - 1n)] ?? null);
  const commission = commissionOf(state.contribution, memberCount, state.commissionBps);
  const payout = payoutOf(state.contribution, memberCount, state.commissionBps);
  const paidThisRound = state.contributed.length;

  return (
    <section className="card" aria-labelledby="state-heading">
      <header className="card-head">
        <h2 id="state-heading">Natillera state</h2>
        <p className="muted">
          Read from the state UTxO at the validator address. Everything here is public.
        </p>
      </header>

      <dl className="facts">
        <div>
          <dt>Organizer</dt>
          <dd title={state.organizer}>
            {shortKey(state.organizer)}
            {keyHash === state.organizer ? <span className="tag you">you</span> : null}
          </dd>
        </div>
        <div>
          <dt>Round</dt>
          <dd>
            {finished ? "finished" : `${state.round.toString()} of ${memberCount}`}
          </dd>
        </div>
        <div>
          <dt>Contribution</dt>
          <dd>{formatAda(state.contribution)} per member, per round</dd>
        </div>
        <div>
          <dt>Commission</dt>
          <dd>
            {formatBps(state.commissionBps)}{" "}
            <span className="muted">({formatAda(commission)} this round)</span>
          </dd>
        </div>
        <div>
          <dt>Whose turn</dt>
          <dd title={turn ?? undefined}>
            {turn === null ? "—" : shortKey(turn)}
            {turn !== null && turn === keyHash ? <span className="tag you">you</span> : null}
          </dd>
        </div>
        <div>
          <dt>Collects this round</dt>
          <dd>
            {formatAda(payout)}{" "}
            <span className="muted">of a {formatAda(roundPotOf(state))} pot</span>
          </dd>
        </div>
        <div>
          <dt>Pot at the validator</dt>
          <dd>{formatAda(lovelace)}</dd>
        </div>
        <div>
          <dt>Paid this round</dt>
          <dd>
            {paidThisRound} of {memberCount} members
          </dd>
        </div>
      </dl>

      <table className="members">
        <caption className="muted">
          Members, their turn, and — for this round — who has paid and who has collected.
        </caption>
        <thead>
          <tr>
            <th scope="col">Turn</th>
            <th scope="col">Member key hash</th>
            <th scope="col">Paid this round</th>
            <th scope="col">Collected</th>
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
                <td>{position < 0 ? "—" : position + 1}</td>
                <td title={member}>
                  {shortKey(member)}
                  {member === keyHash ? <span className="tag you">you</span> : null}
                  {member === state.organizer ? <span className="tag">organizer</span> : null}
                </td>
                <td>{hasPaid ? <span className="yes">yes</span> : <span className="no">no</span>}</td>
                <td>
                  {hasCollected ? <span className="yes">yes</span> : <span className="no">no</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      <p className="muted small">
        Turn order: {state.order.map((member) => shortKey(member, 6, 4)).join(" → ")}
      </p>
    </section>
  );
}
