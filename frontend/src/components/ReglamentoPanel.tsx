import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { errorMessage, formatAda, shortKey } from "../format";
import { translate, type MessageKey } from "../i18n";
import { useLang, useT } from "../i18nReact";
import {
  copToLovelace,
  formatCop,
  lovelaceToCop,
  parseRate,
  saveRate,
} from "../money";
import {
  applyDrawnOrder,
  drawTurnOrder,
  loadMembers,
  memberKeyHash,
  membersWithKeys,
  parseMembers,
  saveMembers,
  validateMember,
  MIN_MEMBERS_ON_CHAIN,
  type Member,
  type MemberRow,
} from "../members";
import {
  GROUP_LABELS,
  GROUP_MINUTES,
  GROUP_ORDER,
  GROUP_STEP_TITLES,
  REVIEW_STEP_INDEX,
  TOTAL_STEPS,
  defaultReglamento,
  fieldHelp,
  fieldLabel,
  fieldsOfGroup,
  formatFieldInput,
  formatFieldValue,
  isSaveable,
  minutesLeftFrom,
  optionLabel,
  parseReglamento,
  saveReglamento,
  serializeReglamento,
  unitLabel,
  validateReglamento,
  type FieldId,
  type FieldSpec,
  type GroupId,
  type Reglamento,
  type ReglamentoValue,
  type RejectedField,
} from "../reglamento";
import { parseShare, shareUrl } from "../share";

type Translate = (key: MessageKey, params?: Readonly<Record<string, string | number>>) => string;

/** What an import did, shown above the wizard until the next one. */
type ImportStatus =
  | { kind: "applied"; rejected: readonly RejectedField[] }
  | { kind: "failed"; message: string };

/** What a share link did, shown above the wizard until the next one. */
type ShareStatus =
  | { kind: "applied"; members: number; rejected: readonly string[] }
  | { kind: "failed"; message: string };

/** The fields worth a line on the review screen, in the order a family says them. */
const SUMMARY_FIELDS: readonly FieldId[] = [
  "socios",
  "cuota",
  "frecuencia",
  "modalidad",
  "comisionBps",
  "diasDeGracia",
  "prestamosHabilitados",
  "tasaInteresMensual",
  "fechaCierre",
];

/** The step a field lives in, so an error can send the user back to it. */
function stepOfField(id: FieldId): number {
  const index = GROUP_ORDER.indexOf(fieldOfGroup(id));
  return index === -1 ? 0 : index;
}

function fieldOfGroup(id: FieldId): GroupId {
  const group = GROUP_ORDER.find((candidate) =>
    fieldsOfGroup(candidate).some((spec) => spec.id === id),
  );
  return group ?? "grupo";
}

/** "1 minuto" / "3 minutos" — the estimate is honest, so it is spelled out. */
function minutesText(minutes: number, t: Translate): string {
  if (minutes === 0) return t("reglamento.minutes.zero");
  return minutes === 1
    ? t("reglamento.minutes.one")
    : t("reglamento.minutes.many", { minutes });
}

/**
 * The compact view of the active rulebook. It never edits: it is what the family
 * reads to agree on the document, plus the way into the five-step capture.
 */
export function ReglamentoSummary({
  reglamento,
  onEdit,
}: {
  reglamento: Reglamento;
  onEdit: () => void;
}) {
  const t = useT();
  const lang = useLang();
  const result = validateReglamento(reglamento, lang);
  const errorCount = result.errors.length;

  return (
    <section className="card" aria-labelledby="reglamento-summary-heading">
      <header className="card-head">
        <h2 id="reglamento-summary-heading">{t("reglamento.summaryHeading")}</h2>
        <p className="muted">{t("reglamento.summaryBlurb")}</p>
      </header>

      <dl className="facts">
        {SUMMARY_FIELDS.map((id) => (
          <div key={id}>
            <dt>{fieldLabel(id, lang)}</dt>
            <dd>{formatFieldValue(id, reglamento[id], lang)}</dd>
          </div>
        ))}
      </dl>

      {errorCount > 0 ? (
        <div className="banner danger" role="alert">
          <p>
            {errorCount === 1
              ? t("reglamento.errorOne")
              : t("reglamento.errorMany", { count: errorCount })}{" "}
            {t("reglamento.errorBlocks")}
          </p>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="banner warn" role="status">
          <p className="small">{t("reglamento.warningsTitle")}</p>
          <ul className="issues">
            {result.warnings.map((issue) => (
              <li key={`${issue.fieldId}:${issue.message}`} className="issue warn">
                {issue.message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <button type="button" className="ghost" onClick={onEdit}>
        {t("reglamento.fill")}
      </button>
    </section>
  );
}

/**
 * The rulebook capture, in five steps plus a review.
 *
 * Every control is rendered from `REGLAMENTO_FIELDS`: a new parameter is a
 * one-entry change in `reglamento.ts` and lands in the right step on its own.
 * What this component adds is the shape of the conversation — one block at a
 * time, a progress line that says how much is left, money in pesos, the roster
 * pasted in bulk, a share link, and a review in the family's own words.
 */
export function ReglamentoPanel({
  reglamento,
  seed,
  onChange,
  onMembersChange,
  onClose,
  onSaved,
}: {
  reglamento: Reglamento;
  seed: string | null;
  onChange: (next: Reglamento) => void;
  /** Reports every accepted roster change, so the create form's line is live. */
  onMembersChange?: (members: Member[]) => void;
  onClose: () => void;
  /** Reports a completed save so the page can add its audit entry. */
  onSaved?: (members: readonly Member[]) => void;
}) {
  const t = useT();
  const lang = useLang();
  const [step, setStep] = useState(0);
  /** Text of the fields the user has touched, so a half-typed value survives. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [inputProblems, setInputProblems] = useState<Record<string, string>>({});
  const [rateText, setRateText] = useState("");
  const [rateProblem, setRateProblem] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>(() => loadMembers(seed, undefined, lang));
  const [pasteText, setPasteText] = useState("");
  const [pendingRows, setPendingRows] = useState<MemberRow[] | null>(null);
  const [savedLine, setSavedLine] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  /** The sequence the last draw produced, in the order it was drawn. */
  const [drawnLine, setDrawnLine] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [importText, setImportText] = useState("");
  const [shareStatus, setShareStatus] = useState<ShareStatus | null>(null);
  const [shareLink, setShareLink] = useState("");
  const [shareText, setShareText] = useState("");
  const [focusTarget, setFocusTarget] = useState<FieldId | "rate" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** Nothing is written until the user actually changes something. */
  const touched = useRef(false);

  /** The rate as a number, or `null` while the field is empty or unusable. */
  const rate: bigint | null = useMemo(() => {
    try {
      return parseRate(rateText, lang);
    } catch {
      return null;
    }
  }, [rateText, lang]);

  const result = validateReglamento(reglamento, lang);
  const errorsByField = new Map<string, string[]>();
  for (const issue of result.errors) {
    errorsByField.set(issue.fieldId, [...(errorsByField.get(issue.fieldId) ?? []), issue.message]);
  }
  const warningsByField = new Map<string, string[]>();
  for (const issue of result.warnings) {
    warningsByField.set(issue.fieldId, [
      ...(warningsByField.get(issue.fieldId) ?? []),
      issue.message,
    ]);
  }

  // A new rate changes what every peso field means, so the typed pesos are
  // rebuilt from the lovelace that is actually stored.
  useEffect(() => {
    setTexts({});
  }, [rate]);

  // Autosave: the draft is written while they type, not only on "guardar".
  useEffect(() => {
    if (!touched.current) return;
    const timer = setTimeout(() => {
      const stamp = new Date().toLocaleTimeString(
        lang === "es" ? "es-CO" : "en-US",
        { hour: "2-digit", minute: "2-digit" },
      );
      try {
        saveReglamento(seed, reglamento);
        saveMembers(seed, members);
        if (rate !== null) saveRate(rate);
        setSavedLine(t("reglamento.draftSaved", { time: stamp }));
      } catch (saveError) {
        setSavedLine(t("reglamento.draftFailed", { error: errorMessage(saveError) }));
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [reglamento, members, rate, seed, lang, t]);

  // Focus lands on the first problem after a failed save or a jump to a step.
  useEffect(() => {
    if (focusTarget === null) return;
    const element = document.getElementById(
      focusTarget === "rate" ? "reglamento-tasa" : `reglamento-${focusTarget}`,
    );
    if (element === null) return;
    element.focus();
    element.scrollIntoView({ block: "center", behavior: "smooth" });
    setFocusTarget(null);
  }, [focusTarget, step]);

  const commit = (spec: FieldSpec, next: ReglamentoValue): void => {
    touched.current = true;
    setStatus(null);
    onChange({ ...reglamento, [spec.id as FieldId]: next });
  };

  const setText = (id: string, text: string): void => {
    touched.current = true;
    setTexts((current) => ({ ...current, [id]: text }));
  };

  const setProblem = (id: string, problem: string | null): void => {
    setInputProblems((current) => {
      const next = { ...current };
      if (problem === null) delete next[id];
      else next[id] = problem;
      return next;
    });
  };

  /** Replace the whole rulebook from pasted or uploaded JSON. */
  const importFrom = (text: string): void => {
    try {
      const parsed = parseReglamento(text, lang);
      setTexts({});
      setInputProblems({});
      onChange(parsed.reglamento);
      setImportStatus({ kind: "applied", rejected: parsed.rejected });
      setStatus(null);
    } catch (parseError) {
      setImportStatus({ kind: "failed", message: errorMessage(parseError) });
    }
  };

  /** Write everything down now, and go to the first problem if there is one. */
  const save = (): void => {
    if (!isSaveable(result)) {
      const first = result.errors[0];
      if (first !== undefined) {
        setStep(stepOfField(first.fieldId));
        setFocusTarget(first.fieldId);
      }
      return;
    }
    try {
      saveReglamento(seed, reglamento);
      saveMembers(seed, members);
      if (rate !== null) saveRate(rate);
      setStatus(
        members.length > 0
          ? t("reglamento.savedWithMembers", { count: members.length })
          : t("reglamento.saved"),
      );
      onSaved?.(members);
    } catch (saveError) {
      setStatus(t("reglamento.saveFailed", { error: errorMessage(saveError) }));
    }
  };

  const exportJson = (): void => {
    const blob = new Blob([serializeReglamento(reglamento)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "reglamento-natillera.json";
    anchor.click();
    URL.revokeObjectURL(url);
    setStatus(t("reglamento.exported"));
  };

  const copyShareLink = (): void => {
    const link = shareUrl(window.location.href, reglamento, members);
    setShareLink(link);
    const clipboard = (navigator as { clipboard?: { writeText?: (text: string) => Promise<void> } })
      .clipboard;
    if (clipboard?.writeText === undefined) {
      setStatus(t("share.copyFailed"));
      return;
    }
    void clipboard
      .writeText(link)
      .then(() => setStatus(t("share.copied")))
      .catch(() => setStatus(t("share.copyFailed")));
  };

  /** Load a link a family sent: same validation as the JSON importer, plus rows. */
  const loadShare = (text: string): void => {
    try {
      const loaded = parseShare(text, lang);
      setTexts({});
      setInputProblems({});
      onChange(loaded.reglamento);
      setMembers(loaded.members);
      saveMembers(seed, loaded.members);
      onMembersChange?.(loaded.members);
      setShareStatus({
        kind: "applied",
        members: loaded.members.length,
        rejected: [
          ...loaded.rejectedFields.map(
            (entry) => `${entry.fieldId} — ${entry.reason}`,
          ),
          ...loaded.rejectedRows.map((entry) =>
            t("share.memberProblem", { line: entry.line, problem: entry.reason }),
          ),
        ],
      });
      setStatus(null);
    } catch (shareError) {
      setShareStatus({ kind: "failed", message: errorMessage(shareError) });
    }
  };

  const reset = (): void => {
    setTexts({});
    setInputProblems({});
    setImportStatus(null);
    setShareStatus(null);
    setStatus(null);
    setPendingRows(null);
    onChange(defaultReglamento());
  };

  /** The roster, and the member count that follows from it. */
  const applyRoster = (next: Member[]): void => {
    touched.current = true;
    setMembers(next);
    saveMembers(seed, next);
    onMembersChange?.(next);
    if (next.length > 0) onChange({ ...reglamento, socios: next.length });
  };

  /**
   * Draw the turn order from crypto.getRandomValues and store it in the roster:
   * only the members with a key can be in the on-chain order, so only they are
   * drawn, and the drawn sequence is shown as it came out.
   */
  const drawOrder = (): void => {
    let drawn: Member[];
    try {
      drawn = drawTurnOrder(members);
    } catch (drawError) {
      setStatus(errorMessage(drawError));
      return;
    }
    if (drawn.length === 0) {
      setStatus(t("roster.drawNone"));
      return;
    }
    setDrawnLine(
      drawn.map((member, index) => `${String(index + 1)}. ${member.name}`).join(" · "),
    );
    setStatus(
      drawn.length < MIN_MEMBERS_ON_CHAIN
        ? t("roster.drawShort", { drawn: drawn.length, min: MIN_MEMBERS_ON_CHAIN })
        : t("roster.drawSaved"),
    );
    applyRoster(applyDrawnOrder(members, drawn));
  };

  /** Re-check a row after the user edits it, against the rest of the preview. */
  const editPendingRow = (line: number, patch: Partial<Member>): void => {
    setPendingRows((current) => {
      if (current === null) return current;
      const others: Member[] = [];
      return current.map((row) => {
        if (row.line !== line) {
          if (row.problem === null) others.push(row);
          return row;
        }
        const edited = {
          line: row.line,
          raw: row.raw,
          name: patch.name ?? row.name,
          cedula: patch.cedula ?? row.cedula,
          phone: patch.phone ?? row.phone,
          keyHash: patch.keyHash ?? row.keyHash ?? "",
          problem: null,
        };
        const problem = validateMember(edited, [...members, ...others], lang);
        if (problem === null) others.push(edited);
        return { ...edited, problem };
      });
    });
  };

  const readPaste = (): void => {
    if (pasteText.trim() === "") {
      setPendingRows([]);
      return;
    }
    setPendingRows(parseMembers(pasteText, lang));
  };

  const addPending = (): void => {
    if (pendingRows === null) return;
    const clean = pendingRows.filter((row) => row.problem === null);
    const next = [
      ...members,
      ...clean.map((row) => ({
        name: row.name,
        cedula: row.cedula,
        phone: row.phone,
        ...((row.keyHash ?? "") === "" ? {} : { keyHash: memberKeyHash(row) }),
      })),
    ];
    applyRoster(next);
    setPendingRows(null);
    setPasteText("");
    setDrawnLine(null);
    setStatus(
      clean.length === 1
        ? t("roster.addedOne")
        : t("roster.addedMany", { count: clean.length }),
    );
  };

  const group = GROUP_ORDER[step];
  const isReview = step === REVIEW_STEP_INDEX;
  const groupOfStep: GroupId | null = group ?? null;
  const stepTitle = isReview
    ? t("group.review.step")
    : groupOfStep === null
      ? ""
      : t(GROUP_STEP_TITLES[groupOfStep]);
  const minutes = minutesLeftFrom(step);
  const hasAmountField =
    groupOfStep !== null && fieldsOfGroup(groupOfStep).some((spec) => spec.kind === "amount");

  const goTo = (next: number): void => {
    setStatus(null);
    setStep(Math.max(0, Math.min(REVIEW_STEP_INDEX, next)));
  };

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (isReview) {
      save();
      return;
    }
    goTo(step + 1);
  };

  return (
    <section className="card wizard" aria-labelledby="reglamento-heading">
      <header className="card-head">
        <h2 id="reglamento-heading">{t("reglamento.heading")}</h2>
        <p className="muted">{t("reglamento.blurb")}</p>
      </header>

      <div className="progress">
        <p className="step-counter" aria-live="polite">
          <strong>
            {t("reglamento.stepCounter", { step: step + 1, total: TOTAL_STEPS })}
          </strong>{" "}
          · {minutesText(minutes, t)}
        </p>
        <ol className="step-dots" aria-label={t("reglamento.stepsLabel")}>
          {GROUP_ORDER.map((id, index) => (
            <li
              key={id}
              className={index === step ? "step-dot current" : index < step ? "step-dot done" : "step-dot"}
              aria-current={index === step ? "step" : undefined}
            >
              <button type="button" className="step-jump" onClick={() => goTo(index)}>
                <span aria-hidden="true">{index + 1}</span>
                <span className="step-name">{t(GROUP_STEP_TITLES[id])}</span>
              </button>
            </li>
          ))}
          <li
            className={isReview ? "step-dot current" : "step-dot"}
            aria-current={isReview ? "step" : undefined}
          >
            <button type="button" className="step-jump" onClick={() => goTo(REVIEW_STEP_INDEX)}>
              <span aria-hidden="true">{TOTAL_STEPS}</span>
              <span className="step-name">{t("group.review.step")}</span>
            </button>
          </li>
        </ol>
        <h3 className="step-title">
          {isReview
            ? t("group.review.title")
            : t("reglamento.stepTitle", { step: step + 1, title: stepTitle })}
        </h3>
        <p className="muted small">
          {isReview
            ? t("reglamento.reviewBlurb")
            : t("reglamento.stepBlurb", {
                group: groupOfStep === null ? "" : t(GROUP_LABELS[groupOfStep]),
                minutes: GROUP_MINUTES[groupOfStep ?? "grupo"],
              })}
        </p>
      </div>

      {importStatus === null ? null : importStatus.kind === "failed" ? (
        <div className="banner danger" role="alert">
          <p>{importStatus.message}</p>
        </div>
      ) : (
        <div className="banner ok" role="status">
          <p>
            {t("reglamento.imported")}
            {importStatus.rejected.length === 0
              ? t("reglamento.importedAll")
              : t("reglamento.importedIgnored", { count: importStatus.rejected.length })}
          </p>
          {importStatus.rejected.length === 0 ? null : (
            <ul className="issues">
              {importStatus.rejected.map((entry) => (
                <li key={entry.fieldId} className="issue warn">
                  <code>{entry.fieldId}</code> — {entry.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {shareStatus === null ? null : shareStatus.kind === "failed" ? (
        <div className="banner danger" role="alert">
          <p>{shareStatus.message}</p>
        </div>
      ) : (
        <div className="banner ok" role="status">
          <p>
            {t("share.loaded", { members: shareStatus.members })}
            {shareStatus.rejected.length === 0
              ? ""
              : t("share.rejected", { count: shareStatus.rejected.length })}
          </p>
          {shareStatus.rejected.length === 0 ? null : (
            <ul className="issues">
              {shareStatus.rejected.map((reason) => (
                <li key={reason} className="issue warn">
                  {reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <form onSubmit={submit} noValidate>
        {isReview ? (
          <ReviewScreen
            reglamento={reglamento}
            rate={rate}
            members={members}
            result={result}
            onGoToField={(id) => {
              setStep(stepOfField(id));
              setFocusTarget(id);
            }}
          />
        ) : (
          <>
            {hasAmountField ? (
              <div className="rate-box">
                <label className="field field-inline" htmlFor="reglamento-tasa">
                  <span>{t("reglamento.rateLabel")}</span>
                  <input
                    id="reglamento-tasa"
                    inputMode="numeric"
                    value={rateText}
                    placeholder={t("reglamento.ratePlaceholder")}
                    onChange={(event) => {
                      setRateText(event.target.value);
                      try {
                        parseRate(event.target.value, lang);
                        setRateProblem(null);
                      } catch (rateError) {
                        setRateProblem(errorMessage(rateError));
                      }
                    }}
                  />
                </label>
                <p className="muted small">
                  {rate === null
                    ? t("reglamento.rateEmpty")
                    : t("reglamento.rateSet", { rate: formatCop(rate) })}
                </p>
                {rateProblem === null ? null : <p className="issue error">{rateProblem}</p>}
              </div>
            ) : null}

            {groupOfStep === "grupo" ? (
              <RosterCapture
                members={members}
                pasteText={pasteText}
                pendingRows={pendingRows}
                drawnLine={drawnLine}
                onPasteText={setPasteText}
                onRead={readPaste}
                onAdd={addPending}
                onDraw={drawOrder}
                onDropPending={() => {
                  setPendingRows(null);
                  setStatus(null);
                }}
                onEditRow={editPendingRow}
                onDropRow={(line) =>
                  setPendingRows((current) =>
                    current === null ? current : current.filter((row) => row.line !== line),
                  )
                }
                onRemoveMember={(index) => {
                  setDrawnLine(null);
                  applyRoster(members.filter((_, position) => position !== index));
                }}
              />
            ) : null}

            {groupOfStep === null ? null : (
              <fieldset className="group">
                <legend>{t(GROUP_LABELS[groupOfStep])}</legend>
                <div className="group-body">
                  {fieldsOfGroup(groupOfStep).map((spec) => {
                    const id = spec.id as FieldId;
                    return (
                      <RuleField
                        key={id}
                        spec={spec}
                        value={reglamento[id]}
                        text={texts[id]}
                        rate={rate}
                        errors={errorsByField.get(id) ?? []}
                        warnings={warningsByField.get(id) ?? []}
                        localProblem={inputProblems[id]}
                        onText={(text) => setText(id, text)}
                        onCommit={(value) => commit(spec, value)}
                        onProblem={(problem) => setProblem(id, problem)}
                      />
                    );
                  })}
                </div>
              </fieldset>
            )}
          </>
        )}

        <div className="wizard-nav">
          <button type="button" className="ghost" onClick={() => goTo(step - 1)} disabled={step === 0}>
            {t("reglamento.previous")}
          </button>
          <button type="submit">
            {isReview ? t("reglamento.save") : t("reglamento.next")}
          </button>
          <button type="button" className="ghost" onClick={onClose}>
            {t("reglamento.close")}
          </button>
        </div>
      </form>

      <p className={isSaveable(result) ? "muted small" : "reason"} role="status">
        {isSaveable(result)
          ? savedLine ?? t("reglamento.autosave")
          : t("reglamento.blocked")}
      </p>
      {status === null ? null : <p className="muted small">{status}</p>}

      {isReview ? (
        <details className="tools">
          <summary>{t("reglamento.tools")}</summary>
          <div className="row">
            <button type="button" className="ghost" onClick={exportJson} disabled={!isSaveable(result)}>
              {t("reglamento.export")}
            </button>
            <button type="button" className="ghost" onClick={() => fileInput.current?.click()}>
              {t("reglamento.importFile")}
            </button>
            <button type="button" className="ghost" onClick={reset}>
              {t("reglamento.reset")}
            </button>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="application/json,.json"
            className="hidden-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file === undefined) return;
              void file.text().then(importFrom);
              event.target.value = "";
            }}
          />
          <label className="field">
            <span>{t("reglamento.pasteLabel")}</span>
            <textarea
              rows={4}
              value={importText}
              spellCheck={false}
              placeholder={t("reglamento.pastePlaceholder")}
              onChange={(event) => setImportText(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="ghost"
            disabled={importText.trim() === ""}
            onClick={() => importFrom(importText)}
          >
            {t("reglamento.importText")}
          </button>

          <div className="row">
            <button type="button" className="ghost" onClick={copyShareLink}>
              {t("share.button")}
            </button>
          </div>
          <label className="field">
            <span>{t("share.label")}</span>
            <input
              readOnly
              value={shareLink}
              onFocus={(event) => event.currentTarget.select()}
              placeholder={t("share.label")}
            />
          </label>
          <label className="field">
            <span>{t("share.loadLabel")}</span>
            <input
              value={shareText}
              spellCheck={false}
              onChange={(event) => setShareText(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="ghost"
            disabled={shareText.trim() === ""}
            onClick={() => loadShare(shareText)}
          >
            {t("share.loadButton")}
          </button>
        </details>
      ) : null}
    </section>
  );
}

/**
 * One parameter. Amounts are captured in pesos with live thousands separators
 * and the ADA equivalent underneath — the value that gets stored is lovelace,
 * never the peso text.
 */
function RuleField({
  spec,
  value,
  text,
  rate,
  errors,
  warnings,
  localProblem,
  onText,
  onCommit,
  onProblem,
}: {
  spec: FieldSpec;
  value: ReglamentoValue;
  text: string | undefined;
  rate: bigint | null;
  errors: readonly string[];
  warnings: readonly string[];
  localProblem: string | undefined;
  onText: (text: string) => void;
  onCommit: (value: ReglamentoValue) => void;
  onProblem: (problem: string | null) => void;
}) {
  const t = useT();
  const lang = useLang();
  const id = `reglamento-${spec.id}`;
  const label = fieldLabel(spec.id as FieldId, lang);
  const amount = spec.kind === "amount";
  const unit = unitLabel(spec, lang);
  const shown =
    text ??
    (amount
      ? amountText(value, rate)
      : formatFieldInput(spec.id as FieldId, value));

  const commitText = (raw: string): void => {
    if (amount) {
      const digits = raw.replace(/[^\d]/g, "");
      const cop = digits === "" ? 0n : BigInt(digits);
      onText(formatCop(cop));
      if (rate === null) {
        onProblem(t("reglamento.rateFirst"));
        return;
      }
      const lovelace = copToLovelace(cop, rate, lang);
      if (lovelace > BigInt(Number.MAX_SAFE_INTEGER)) {
        onProblem(t("reglamento.amountTooBig", { label }));
        return;
      }
      onProblem(null);
      onCommit(Number(lovelace));
      return;
    }
    try {
      onText(raw);
      onProblem(null);
      onCommit(parseInput(spec, raw, lang));
    } catch (parseError) {
      onText(raw);
      onProblem(errorMessage(parseError));
    }
  };

  const describedBy = `${id}-ayuda${localProblem === undefined ? "" : ` ${id}-problema`}`;

  return (
    <div className="rule">
      {spec.kind === "boolean" ? (
        <label className="field field-check" htmlFor={id}>
          <input
            id={id}
            type="checkbox"
            checked={value === true}
            aria-describedby={describedBy}
            onChange={(event) => onCommit(event.target.checked)}
          />
          <span>{label}</span>
        </label>
      ) : (
        <label className="field" htmlFor={id}>
          <span>{label}</span>
          {spec.kind === "select" ? (
            <select
              id={id}
              value={String(value)}
              aria-describedby={describedBy}
              onChange={(event) => onCommit(event.target.value)}
            >
              {(spec.options ?? []).map((option) => (
                <option key={option.value} value={option.value}>
                  {optionLabel(option, lang)}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={id}
              value={shown}
              spellCheck={false}
              aria-describedby={describedBy}
              inputMode={
                amount ? "numeric" : spec.kind === "percent" ? "decimal" : spec.kind === "integer" ? "numeric" : undefined
              }
              placeholder={amount ? t("reglamento.amountPlaceholder") : unit}
              onChange={(event) => commitText(event.target.value)}
            />
          )}
        </label>
      )}

      {amount ? <AmountHint lovelace={numberOf(value)} rate={rate} /> : null}

      <p className="muted small" id={`${id}-ayuda`}>
        {fieldHelp(spec.id as FieldId, lang)}
      </p>
      {localProblem === undefined ? null : (
        <p className="issue error" id={`${id}-problema`}>
          {localProblem}
        </p>
      )}
      {errors.map((message) => (
        <p className="issue error" key={message}>
          {message}
        </p>
      ))}
      {warnings.map((message) => (
        <p className="issue warn" key={message}>
          {message}
        </p>
      ))}
    </div>
  );
}

/** The stored lovelace, as a number, or 0 when the field holds something else. */
function numberOf(value: ReglamentoValue): number {
  return typeof value === "number" ? value : 0;
}

/** `10.000.000` lovelace at 4.500 pesos per ADA → `"45.000"` pesos. */
function amountText(value: ReglamentoValue, rate: bigint | null): string {
  if (rate === null) return "";
  return formatCop(lovelaceToCop(BigInt(numberOf(value)), rate));
}

/** The money line under an amount field: pesos in, ADA and lovelace out. */
function AmountHint({ lovelace, rate }: { lovelace: number; rate: bigint | null }) {
  const t = useT();
  const lang = useLang();
  if (rate === null) {
    return (
      <p className="muted small amount-hint">
        {t("reglamento.rateHint", { amount: formatAda(BigInt(lovelace)) })}
      </p>
    );
  }
  return (
    <p className="amount-hint" aria-live="polite">
      = <strong>{formatAda(BigInt(lovelace))}</strong>{" "}
      <span className="muted small">
        ({formatCop(BigInt(lovelace))} {translate(lang, "reglamento.lovelace")})
      </span>
    </p>
  );
}

/**
 * The roster, in bulk. The family's list already exists somewhere; this takes
 * the paste, shows what it understood line by line, and lets a row be fixed or
 * dropped before it becomes a socio.
 */
function RosterCapture({
  members,
  pasteText,
  pendingRows,
  drawnLine,
  onPasteText,
  onRead,
  onAdd,
  onDraw,
  onDropPending,
  onEditRow,
  onDropRow,
  onRemoveMember,
}: {
  members: readonly Member[];
  pasteText: string;
  pendingRows: readonly MemberRow[] | null;
  /** The sequence the last draw produced, or null when nothing was drawn. */
  drawnLine: string | null;
  onPasteText: (text: string) => void;
  onRead: () => void;
  onAdd: () => void;
  onDraw: () => void;
  onDropPending: () => void;
  onEditRow: (line: number, patch: Partial<Member>) => void;
  onDropRow: (line: number) => void;
  onRemoveMember: (index: number) => void;
}) {
  const t = useT();
  const clean = pendingRows?.filter((row) => row.problem === null).length ?? 0;
  const broken = (pendingRows?.length ?? 0) - clean;
  const withKeys = membersWithKeys(members).length;

  return (
    <div className="roster">
      <label className="field" htmlFor="reglamento-lista">
        <span>{t("roster.pasteLabel")}</span>
        <textarea
          id="reglamento-lista"
          rows={5}
          value={pasteText}
          spellCheck={false}
          placeholder={t("roster.placeholder")}
          onChange={(event) => onPasteText(event.target.value)}
        />
      </label>
      <p className="muted small">{t("roster.help")}</p>
      <div className="row">
        <button type="button" onClick={onRead} disabled={pasteText.trim() === ""}>
          {t("roster.read")}
        </button>
        {pendingRows === null ? null : (
          <>
            <button type="button" onClick={onAdd} disabled={clean === 0}>
              {clean === 1 ? t("roster.addOne") : t("roster.addMany", { count: clean })}
            </button>
            <button type="button" className="ghost" onClick={onDropPending}>
              {t("roster.discard")}
            </button>
          </>
        )}
      </div>

      {pendingRows === null ? null : pendingRows.length === 0 ? (
        <p className="reason">{t("roster.emptyPaste")}</p>
      ) : (
        <>
          <p className="muted small">
            {clean === 1 ? t("roster.readyOne") : t("roster.readyMany", { count: clean })}
            {broken === 0 ? "." : t("roster.readyBroken", { count: broken })}
          </p>
          <table className="members">
            <caption className="muted small">{t("roster.previewCaption")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("roster.col.line")}</th>
                <th scope="col">{t("roster.col.name")}</th>
                <th scope="col">{t("roster.col.cedula")}</th>
                <th scope="col">{t("roster.col.phone")}</th>
                <th scope="col">{t("roster.col.key")}</th>
                <th scope="col">{t("roster.col.status")}</th>
              </tr>
            </thead>
            <tbody>
              {pendingRows.map((row) => (
                <tr key={row.line} className={row.problem === null ? "" : "row-problem"}>
                  <td>{row.line}</td>
                  <td>
                    <input
                      aria-label={t("roster.aria.name", { line: row.line })}
                      value={row.name}
                      onChange={(event) => onEditRow(row.line, { name: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={t("roster.aria.cedula", { line: row.line })}
                      inputMode="numeric"
                      value={row.cedula}
                      onChange={(event) => onEditRow(row.line, { cedula: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={t("roster.aria.phone", { line: row.line })}
                      inputMode="tel"
                      value={row.phone}
                      onChange={(event) => onEditRow(row.line, { phone: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={t("roster.aria.key", { line: row.line })}
                      spellCheck={false}
                      value={row.keyHash ?? ""}
                      placeholder={t("roster.optional")}
                      onChange={(event) => onEditRow(row.line, { keyHash: event.target.value })}
                    />
                  </td>
                  <td>
                    {row.problem === null ? (
                      <span className="yes">{t("roster.ready")}</span>
                    ) : (
                      <>
                        <span className="issue error">{row.problem}</span>{" "}
                        <button type="button" className="ghost small-button" onClick={() => onDropRow(row.line)}>
                          {t("roster.remove")}
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <h4 className="roster-title">
        {t("roster.listTitle", { total: members.length })}
        {" · "}
        {t("roster.listKeys", { withKey: withKeys })}
      </h4>
      <div className="row">
        <button type="button" className="ghost" onClick={onDraw} disabled={withKeys === 0}>
          {t("roster.draw")}
        </button>
        <span className="muted small">{t("roster.drawNote")}</span>
      </div>
      {drawnLine === null ? null : (
        <p className="muted small" role="status">
          {t("roster.drawn", { order: drawnLine })}
        </p>
      )}
      {members.length === 0 ? (
        <p className="muted small">{t("roster.noMembers")}</p>
      ) : (
        <table className="members">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">{t("roster.col.name")}</th>
              <th scope="col">{t("roster.col.cedula")}</th>
              <th scope="col">{t("roster.col.phone")}</th>
              <th scope="col">{t("roster.col.key")}</th>
              <th scope="col">{t("roster.col.order")}</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member, index) => {
              const keyHash = memberKeyHash(member);
              return (
                <tr key={`${member.name}:${String(index)}`}>
                  <td>{index + 1}</td>
                  <td>{member.name}</td>
                  <td>{member.cedula === "" ? t("state.none") : member.cedula}</td>
                  <td>{member.phone === "" ? t("state.none") : member.phone}</td>
                  <td title={keyHash === "" ? undefined : keyHash}>
                    {keyHash === "" ? (
                      <span className="muted small">{t("roster.noKey")}</span>
                    ) : (
                      <code>{shortKey(keyHash, 8, 6)}</code>
                    )}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ghost small-button"
                      onClick={() => onRemoveMember(index)}
                    >
                      {t("roster.remove")}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * The screen the family remembers: the whole rulebook said the way they say it,
 * with the warnings grouped at the end and one primary action.
 */
function ReviewScreen({
  reglamento,
  rate,
  members,
  result,
  onGoToField,
}: {
  reglamento: Reglamento;
  rate: bigint | null;
  members: readonly Member[];
  result: ReturnType<typeof validateReglamento>;
  onGoToField: (id: FieldId) => void;
}) {
  const t = useT();
  const lang = useLang();
  const socios = numberOf(reglamento.socios);
  const cuota = numberOf(reglamento.cuota);
  const pozo = BigInt(cuota) * BigInt(socios);
  const multaPorDia = numberOf(reglamento.multaPorDia);
  const multaPorcentaje = numberOf(reglamento.multaPorcentajeCuota);
  const diasDeGracia = numberOf(reglamento.diasDeGracia);
  const prestamos = reglamento.prestamosHabilitados === true;

  const pesos = (lovelace: bigint): string =>
    rate === null
      ? formatAda(lovelace)
      : `${formatCop(lovelaceToCop(lovelace, rate, lang))} ${t("review.pesos")}`;

  const mora =
    multaPorDia > 0
      ? t("review.moraFixed", {
          amount: pesos(BigInt(multaPorDia)),
          days: diasDeGracia,
        })
      : multaPorcentaje > 0
        ? t("review.moraPercent", {
            percent: formatFieldValue("multaPorcentajeCuota", multaPorcentaje, lang),
            days: diasDeGracia,
          })
        : t("review.moraNone");

  const prestamo = prestamos
    ? t("review.loanYes", {
        limit: selectLabel("limitePrestamo", reglamento.limitePrestamo, lang),
        rate:
          reglamento.tasaInteresMensual === 0
            ? t("review.loanNoInterest")
            : t("review.loanRate", {
                rate: formatFieldValue("tasaInteresMensual", reglamento.tasaInteresMensual, lang),
              }),
      })
    : t("review.loanNo");

  const frecuencia = selectLabel("frecuencia", reglamento.frecuencia, lang).toLowerCase();

  return (
    <div className="review">
      <dl className="facts review-facts">
        <div>
          <dt>{t("review.socios")}</dt>
          <dd>
            {members.length > 0
              ? `${String(members.length)} (${members.slice(0, 3).map((member) => member.name).join(", ")}${members.length > 3 ? "…" : ""})`
              : String(socios)}
          </dd>
        </div>
        <div>
          <dt>{t("review.cuota")}</dt>
          <dd>
            {pesos(BigInt(cuota))}
            {rate === null ? null : <span className="muted small"> ({formatAda(BigInt(cuota))})</span>}
          </dd>
        </div>
        <div>
          <dt>{t("review.pozo")}</dt>
          <dd>
            {pesos(pozo)}
            {rate === null ? null : <span className="muted small"> ({formatAda(pozo)})</span>}
          </dd>
        </div>
        <div>
          <dt>{t("review.frequency")}</dt>
          <dd>
            {t("review.frequencyValue", {
              frequency: selectLabel("frecuencia", reglamento.frecuencia, lang),
              day: numberOf(reglamento.diaDePago),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("review.turn")}</dt>
          <dd>
            {t("review.turnValue", {
              modality: selectLabel("modalidad", reglamento.modalidad, lang),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("review.mora")}</dt>
          <dd>{mora}</dd>
        </div>
        <div>
          <dt>{t("review.commission")}</dt>
          <dd>
            {t("review.commissionValue", {
              value: formatFieldValue("comisionBps", reglamento.comisionBps, lang),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("review.loans")}</dt>
          <dd>{prestamo}</dd>
        </div>
        <div>
          <dt>{t("review.usury")}</dt>
          <dd>{formatFieldValue("tasaUsuraReferencia", reglamento.tasaUsuraReferencia, lang)}</dd>
        </div>
        <div>
          <dt>{t("review.cycle")}</dt>
          <dd>
            {t("review.cycleValue", {
              start: String(reglamento.fechaInicio),
              end: String(reglamento.fechaCierre),
            })}
          </dd>
        </div>
        <div>
          <dt>{t("review.sharing")}</dt>
          <dd>{selectLabel("repartoUtilidades", reglamento.repartoUtilidades, lang)}</dd>
        </div>
        <div>
          <dt>{t("review.early")}</dt>
          <dd>
            {reglamento.permiteRetiroAnticipado === true ? t("review.earlyYes") : t("review.earlyNo")}
          </dd>
        </div>
        <div>
          <dt>{t("review.rate")}</dt>
          <dd>
            {rate === null
              ? t("review.rateNone")
              : t("review.rateValue", { rate: formatCop(rate) })}
          </dd>
        </div>
      </dl>
      <p className="muted small">{t("reglamento.reviewFooter", { frequency: frecuencia })}</p>

      {result.errors.length > 0 ? (
        <div className="banner danger" role="alert">
          <p>
            {t("reglamento.reviewErrors", {
              count:
                result.errors.length === 1
                  ? t("reglamento.reviewErrorOne")
                  : t("reglamento.reviewErrorMany", { count: result.errors.length }),
            })}
          </p>
          <ul className="issues">
            {result.errors.map((issue) => (
              <li key={`${issue.fieldId}:${issue.message}`} className="issue error">
                {issue.message}{" "}
                <button
                  type="button"
                  className="ghost small-button"
                  onClick={() => onGoToField(issue.fieldId)}
                >
                  {t("reglamento.errorPrefix")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="banner warn" role="status">
          <p className="small">{t("reglamento.reviewWarnings")}</p>
          <ul className="issues">
            {result.warnings.map((issue) => (
              <li key={`${issue.fieldId}:${issue.message}`} className="issue warn">
                {issue.message}{" "}
                <button
                  type="button"
                  className="ghost small-button"
                  onClick={() => onGoToField(issue.fieldId)}
                >
                  {t("reglamento.reviewPrefix")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted small">{t("reglamento.reviewNoWarnings")}</p>
      )}
    </div>
  );
}

/** A `select` value's label in one language, or the raw value if unknown. */
function selectLabel(id: FieldId, value: ReglamentoValue, lang: ReturnType<typeof useLang>): string {
  const options = fieldsOfGroup(fieldOfGroup(id))
    .find((spec) => spec.id === id)
    ?.options ?? [];
  const option = options.find((candidate) => candidate.value === value);
  return option === undefined ? String(value) : optionLabel(option, lang);
}

/**
 * Text → stored value for the controls that are not amounts. Amounts never come
 * through here: they are converted from pesos in `RuleField` and stored as
 * lovelace. This keeps the lovelace integer rule intact for every other source
 * (import, defaults, the off-chain library).
 */
function parseInput(
  spec: FieldSpec,
  text: string,
  lang: ReturnType<typeof useLang>,
): ReglamentoValue {
  const label = fieldLabel(spec.id as FieldId, lang);
  switch (spec.kind) {
    case "percent": {
      const trimmed = text.trim();
      if (trimmed === "") return 0;
      const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(trimmed);
      if (match === null) {
        throw new Error(translate(lang, "reglamento.parsePercent", { label }));
      }
      const [, whole = "0", fraction = ""] = match;
      return Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
    }
    case "integer": {
      const trimmed = text.trim();
      if (trimmed === "") {
        throw new Error(translate(lang, "reglamento.parseInteger", { label }));
      }
      if (!/^\d+$/.test(trimmed)) {
        throw new Error(translate(lang, "reglamento.parseIntegerDigits", { label }));
      }
      return Number(trimmed);
    }
    case "boolean":
      return text === "true";
    case "date":
      return text.trim();
    default:
      return text;
  }
}
