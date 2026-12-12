// The audit trail, visible and exportable.
//
// The log is written by `audit.ts` and appended to, never edited. This panel only
// reads it: a collapsible list of who did what, when and why, plus the export.
// It says out loud that this is a book, not a chain.

import type { AuditAction, AuditEntry } from "../audit";
import type { MessageKey } from "../i18n";
import { useT } from "../i18nReact";
import { shortKey } from "../format";

const ACTION_LABEL: Readonly<Record<AuditAction, MessageKey>> = {
  rulebookSave: "audit.action.rulebookSave",
  seedLoad: "audit.action.seedLoad",
  create: "audit.action.create",
  contribute: "audit.action.contribute",
  collect: "audit.action.collect",
  reorder: "audit.action.reorder",
  close: "audit.action.close",
  share: "audit.action.share",
};

type Props = {
  entries: readonly AuditEntry[];
  onExport: () => void;
};

/** The append-only action log, one row per action. */
export function AuditPanel({ entries, onExport }: Props) {
  const t = useT();
  return (
    <section className="card" aria-labelledby="audit-heading">
      <header className="card-head">
        <h2 id="audit-heading">{t("audit.heading")}</h2>
        <p className="muted">{t("audit.blurb")}</p>
      </header>

      <details className="tools" open={false}>
        <summary>
          {t("audit.heading")} · {entries.length}
        </summary>
        {entries.length === 0 ? (
          <p className="muted small">{t("audit.empty")}</p>
        ) : (
          <table className="members">
            <thead>
              <tr>
                <th scope="col">{t("audit.col.when")}</th>
                <th scope="col">{t("audit.col.who")}</th>
                <th scope="col">{t("audit.col.what")}</th>
                <th scope="col">{t("audit.col.why")}</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id}>
                  <td title={entry.at}>{entry.at.replace("T", " ").slice(0, 19)}</td>
                  <td title={entry.actor === "" ? undefined : entry.actor}>
                    {entry.actor === "" ? (
                      <span className="muted small">{t("audit.anonymous")}</span>
                    ) : (
                      <code>{shortKey(entry.actor)}</code>
                    )}
                  </td>
                  <td>{t(ACTION_LABEL[entry.action])}</td>
                  <td>
                    {entry.detail}
                    {entry.reason === "" ? null : (
                      <span className="muted small"> — {entry.reason}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="row">
          <button type="button" className="ghost" onClick={onExport} disabled={entries.length === 0}>
            {t("audit.export")}
          </button>
        </div>
      </details>
    </section>
  );
}
