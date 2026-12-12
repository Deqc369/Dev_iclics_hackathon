// What the page keeps where, said out loud.
//
// The rulebook has 24 parameters, and the contract enforces 3 of them. Saying
// that only in the README would be a footnote nobody reads, so it is a block in
// the app, next to the rulebook it is talking about.

import { useT } from "../i18nReact";

/** The compact, honest split: what the chain reads and what only the book does. */
export function ChainBookPanel() {
  const t = useT();
  return (
    <section className="card" aria-labelledby="chain-book-heading">
      <header className="card-head">
        <h2 id="chain-book-heading">{t("chainBook.heading")}</h2>
        <p className="muted">{t("chainBook.blurb")}</p>
      </header>

      <div className="row">
        <div className="grow">
          <h3 className="roster-title">{t("chainBook.chainTitle")}</h3>
          <ul className="issues">
            <li className="issue">{t("chainBook.chainMembers")}</li>
            <li className="issue">{t("chainBook.chainContribution")}</li>
            <li className="issue">{t("chainBook.chainCommission")}</li>
          </ul>
        </div>
        <div className="grow">
          <h3 className="roster-title">{t("chainBook.bookTitle")}</h3>
          <ul className="issues">
            <li className="issue">{t("chainBook.bookParams")}</li>
            <li className="issue">{t("chainBook.bookNames")}</li>
            <li className="issue">{t("chainBook.bookEnforce")}</li>
          </ul>
        </div>
      </div>

      <p className="muted small">{t("chainBook.orderNote")}</p>
    </section>
  );
}
