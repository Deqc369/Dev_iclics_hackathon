import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

import { errorMessage, formatAda, shortKey } from "../format";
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
  fieldSpec,
  fieldsOfGroup,
  formatFieldInput,
  formatFieldValue,
  isSaveable,
  minutesLeftFrom,
  parseReglamento,
  saveReglamento,
  serializeReglamento,
  validateReglamento,
  type FieldId,
  type FieldSpec,
  type GroupId,
  type Reglamento,
  type ReglamentoValue,
  type RejectedField,
} from "../reglamento";

/** What an import did, shown above the wizard until the next one. */
type ImportStatus =
  | { kind: "applied"; rejected: readonly RejectedField[] }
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
  const index = GROUP_ORDER.indexOf(fieldSpec(id).group);
  return index === -1 ? 0 : index;
}

/** "1 minuto" / "3 minutos" — the estimate is honest, so it is spelled out. */
function minutesText(minutes: number): string {
  if (minutes === 0) return "últimos toques";
  return minutes === 1 ? "falta 1 minuto" : `faltan ${minutes} minutos`;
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
  const result = validateReglamento(reglamento);
  const errorCount = result.errors.length;

  return (
    <section className="card" aria-labelledby="reglamento-summary-heading">
      <header className="card-head">
        <h2 id="reglamento-summary-heading">Reglamento</h2>
        <p className="muted">
          El reglamento de la natillera, guardado en este navegador. No vive en la cadena:
          la cadena solo lleva socios, cuota, comisión y orden de turnos.
        </p>
      </header>

      <dl className="facts">
        {SUMMARY_FIELDS.map((id) => (
          <div key={id}>
            <dt>{fieldSpec(id).label}</dt>
            <dd>{formatFieldValue(id, reglamento[id])}</dd>
          </div>
        ))}
      </dl>

      {errorCount > 0 ? (
        <div className="banner danger" role="alert">
          <p>
            {errorCount === 1
              ? "Hay un valor que la cadena no puede aceptar."
              : `Hay ${errorCount} valores que la cadena no puede aceptar.`}{" "}
            El reglamento no se guarda hasta corregirlos.
          </p>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="banner warn" role="status">
          <p className="small">Advertencias — legales o prudenciales. No impiden guardar:</p>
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
        Llenar el reglamento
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
 * pasted in bulk, and a review in the family's own words before anything is
 * stored.
 */
export function ReglamentoPanel({
  reglamento,
  seed,
  onChange,
  onMembersChange,
  onClose,
}: {
  reglamento: Reglamento;
  seed: string | null;
  onChange: (next: Reglamento) => void;
  /** Reports every accepted roster change, so the create form's line is live. */
  onMembersChange?: (members: Member[]) => void;
  onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  /** Text of the fields the user has touched, so a half-typed value survives. */
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [inputProblems, setInputProblems] = useState<Record<string, string>>({});
  const [rateText, setRateText] = useState("");
  const [rateProblem, setRateProblem] = useState<string | null>(null);
  const [members, setMembers] = useState<Member[]>(() => loadMembers(seed));
  const [pasteText, setPasteText] = useState("");
  const [pendingRows, setPendingRows] = useState<MemberRow[] | null>(null);
  const [savedLine, setSavedLine] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  /** The sequence the last draw produced, in the order it was drawn. */
  const [drawnLine, setDrawnLine] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [importText, setImportText] = useState("");
  const [focusTarget, setFocusTarget] = useState<FieldId | "rate" | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** Nothing is written until the user actually changes something. */
  const touched = useRef(false);

  /** The rate as a number, or `null` while the field is empty or unusable. */
  const rate: bigint | null = useMemo(() => {
    try {
      return parseRate(rateText);
    } catch {
      return null;
    }
  }, [rateText]);

  const result = validateReglamento(reglamento);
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
      const stamp = new Date().toLocaleTimeString("es-CO", {
        hour: "2-digit",
        minute: "2-digit",
      });
      try {
        saveReglamento(seed, reglamento);
        saveMembers(seed, members);
        if (rate !== null) saveRate(rate);
        setSavedLine(`Borrador guardado en este navegador · ${stamp}`);
      } catch (saveError) {
        setSavedLine(`No se pudo guardar el borrador: ${errorMessage(saveError)}`);
      }
    }, 500);
    return () => clearTimeout(timer);
  }, [reglamento, members, rate, seed]);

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
      const parsed = parseReglamento(text);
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
          ? `Reglamento guardado en este navegador, con ${members.length} socios en la lista.`
          : "Reglamento guardado en este navegador.",
      );
    } catch (saveError) {
      setStatus(`No se pudo guardar: ${errorMessage(saveError)}`);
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
    setStatus("Reglamento exportado como reglamento-natillera.json.");
  };

  const reset = (): void => {
    setTexts({});
    setInputProblems({});
    setImportStatus(null);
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
      setStatus(
        "No hay ningún socio con llave en la lista: sin llaves no hay turnos que sortear. " +
          "Pegue las llaves en la cuarta columna.",
      );
      return;
    }
    setDrawnLine(
      drawn.map((member, index) => `${String(index + 1)}. ${member.name}`).join(" · "),
    );
    setStatus(
      drawn.length < MIN_MEMBERS_ON_CHAIN
        ? `Sorteamos ${String(drawn.length)} socio(s) con llave. Una natillera necesita al menos ` +
            `${String(MIN_MEMBERS_ON_CHAIN)} socios con llave.`
        : "Orden sorteado y guardado en la lista: la lista quedó en el orden de los turnos.",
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
        const problem = validateMember(edited, [...members, ...others]);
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
    setPendingRows(parseMembers(pasteText));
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
        ? "Se agregó 1 socio a la lista."
        : `Se agregaron ${clean.length} socios a la lista.`,
    );
  };

  const group = GROUP_ORDER[step];
  const isReview = step === REVIEW_STEP_INDEX;
  const groupOfStep: GroupId | null = group ?? null;
  const stepTitle = isReview ? "Revisión" : groupOfStep === null ? "" : GROUP_STEP_TITLES[groupOfStep];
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
        <h2 id="reglamento-heading">Reglamento de la natillera</h2>
        <p className="muted">
          Cinco pasos cortos y una revisión final. Puede devolverse cuando quiera: nada de lo
          que escriba se pierde.
        </p>
      </header>

      <div className="progress">
        <p className="step-counter" aria-live="polite">
          <strong>
            Paso {step + 1} de {TOTAL_STEPS}
          </strong>{" "}
          · {minutesText(minutes)}
        </p>
        <ol className="step-dots" aria-label="Pasos del reglamento">
          {GROUP_ORDER.map((id, index) => (
            <li
              key={id}
              className={index === step ? "step-dot current" : index < step ? "step-dot done" : "step-dot"}
              aria-current={index === step ? "step" : undefined}
            >
              <button type="button" className="step-jump" onClick={() => goTo(index)}>
                <span aria-hidden="true">{index + 1}</span>
                <span className="step-name">{GROUP_STEP_TITLES[id]}</span>
              </button>
            </li>
          ))}
          <li
            className={isReview ? "step-dot current" : "step-dot"}
            aria-current={isReview ? "step" : undefined}
          >
            <button type="button" className="step-jump" onClick={() => goTo(REVIEW_STEP_INDEX)}>
              <span aria-hidden="true">{TOTAL_STEPS}</span>
              <span className="step-name">Revisión</span>
            </button>
          </li>
        </ol>
        <h3 className="step-title">
          {isReview ? "Revisión — así queda su natillera" : `${String(step + 1)}. ${stepTitle}`}
        </h3>
        <p className="muted small">
          {isReview
            ? "Lea esto en voz alta: si suena a la natillera que quiere, guárdela."
            : `${groupOfStep === null ? "" : `${GROUP_LABELS[groupOfStep]}. `}Este paso toma unos ${GROUP_MINUTES[groupOfStep ?? "grupo"]} minutos. Escriba lo que sepa; puede volver.`}
        </p>
      </div>

      {importStatus === null ? null : importStatus.kind === "failed" ? (
        <div className="banner danger" role="alert">
          <p>{importStatus.message}</p>
        </div>
      ) : (
        <div className="banner ok" role="status">
          <p>
            Reglamento importado.
            {importStatus.rejected.length === 0
              ? " Todos sus valores se aceptaron."
              : ` Se ignoraron ${importStatus.rejected.length} valor(es):`}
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
                  <span>Tasa de cambio: pesos por 1 ADA</span>
                  <input
                    id="reglamento-tasa"
                    inputMode="numeric"
                    value={rateText}
                    placeholder="4.500"
                    onChange={(event) => {
                      setRateText(event.target.value);
                      try {
                        parseRate(event.target.value);
                        setRateProblem(null);
                      } catch (rateError) {
                        setRateProblem(errorMessage(rateError));
                      }
                    }}
                  />
                </label>
                <p className="muted small">
                  {rate === null
                    ? "Escríbala usted: la tasa cambia y esta app no la inventa. Con ella pasamos sus pesos a ADA, que es lo que guarda la cadena."
                    : `Con 1 ADA a ${formatCop(rate)} pesos, así se ven los montos de este paso.`}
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
                <legend>{GROUP_LABELS[groupOfStep]}</legend>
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
            Anterior
          </button>
          <button type="submit">
            {isReview ? "Guardar el reglamento" : "Siguiente"}
          </button>
          <button type="button" className="ghost" onClick={onClose}>
            Cerrar
          </button>
        </div>
      </form>

      <p className={isSaveable(result) ? "muted small" : "reason"} role="status">
        {isSaveable(result)
          ? savedLine ?? "Se guarda solo mientras escribe: no hay botón que se pueda olvidar."
          : "Hay valores que la cadena no puede aceptar. Se marcan en rojo en su paso; las advertencias no impiden guardar."}
      </p>
      {status === null ? null : <p className="muted small">{status}</p>}

      {isReview ? (
        <details className="tools">
          <summary>Más opciones del reglamento</summary>
          <div className="row">
            <button type="button" className="ghost" onClick={exportJson} disabled={!isSaveable(result)}>
              Exportar JSON
            </button>
            <button type="button" className="ghost" onClick={() => fileInput.current?.click()}>
              Importar archivo JSON
            </button>
            <button type="button" className="ghost" onClick={reset}>
              Volver a los valores por defecto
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
            <span>O pegue aquí un reglamento exportado</span>
            <textarea
              rows={4}
              value={importText}
              spellCheck={false}
              placeholder='{"format":"natillera-reglamento","version":1,"reglamento":{…}}'
              onChange={(event) => setImportText(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="ghost"
            disabled={importText.trim() === ""}
            onClick={() => importFrom(importText)}
          >
            Importar desde el texto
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
  const id = `reglamento-${spec.id}`;
  const amount = spec.kind === "amount";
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
        onProblem(
          "Escriba primero la tasa de cambio (pesos por 1 ADA): sin ella no se puede pasar esta cifra a ADA.",
        );
        return;
      }
      const lovelace = copToLovelace(cop, rate);
      if (lovelace > BigInt(Number.MAX_SAFE_INTEGER)) {
        onProblem(`${spec.label}: el monto es demasiado grande para la cadena.`);
        return;
      }
      onProblem(null);
      onCommit(Number(lovelace));
      return;
    }
    try {
      onText(raw);
      onProblem(null);
      onCommit(parseInput(spec, raw));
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
          <span>{spec.label}</span>
        </label>
      ) : (
        <label className="field" htmlFor={id}>
          <span>{spec.label}</span>
          {spec.kind === "select" ? (
            <select
              id={id}
              value={String(value)}
              aria-describedby={describedBy}
              onChange={(event) => onCommit(event.target.value)}
            >
              {(spec.options ?? []).map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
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
              placeholder={amount ? "45.000" : spec.unit === undefined ? undefined : spec.unit}
              onChange={(event) => commitText(event.target.value)}
            />
          )}
        </label>
      )}

      {amount ? <AmountHint lovelace={numberOf(value)} rate={rate} /> : null}

      <p className="muted small" id={`${id}-ayuda`}>
        {spec.help}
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
  if (rate === null) {
    return (
      <p className="muted small amount-hint">
        Guardado: {formatAda(BigInt(lovelace))}. Escriba la tasa de cambio para verlo y
        editarlo en pesos.
      </p>
    );
  }
  return (
    <p className="amount-hint" aria-live="polite">
      = <strong>{formatAda(BigInt(lovelace))}</strong>{" "}
      <span className="muted small">({formatCop(BigInt(lovelace))} lovelace)</span>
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
  const clean = pendingRows?.filter((row) => row.problem === null).length ?? 0;
  const broken = (pendingRows?.length ?? 0) - clean;
  const withKeys = membersWithKeys(members).length;

  return (
    <div className="roster">
      <label className="field" htmlFor="reglamento-lista">
        <span>Pegue la lista de socios</span>
        <textarea
          id="reglamento-lista"
          rows={5}
          value={pasteText}
          spellCheck={false}
          placeholder={
            "Un nombre por línea, o Nombre, cédula, teléfono, llave\n" +
            "Ana Gómez, 12345678, 3001234567, 4f6b… (56 hex)\n" +
            "Beto Ruiz; 87654321; 3109876543"
          }
          onChange={(event) => onPasteText(event.target.value)}
        />
      </label>
      <p className="muted small">
        Sirve lo que ya tiene: una línea por persona, o las columnas separadas por coma,
        punto y coma o tabulación (así se pega desde Excel o WhatsApp). La cuarta columna es
        la llave del socio: 56 caracteres hexadecimales. Un socio sin llave queda como socio
        del libro y no puede usarse en la cadena.
      </p>
      <div className="row">
        <button type="button" onClick={onRead} disabled={pasteText.trim() === ""}>
          Leer la lista
        </button>
        {pendingRows === null ? null : (
          <>
            <button type="button" onClick={onAdd} disabled={clean === 0}>
              Agregar {clean === 1 ? "1 socio" : `${clean} socios`}
            </button>
            <button type="button" className="ghost" onClick={onDropPending}>
              Descartar el texto
            </button>
          </>
        )}
      </div>

      {pendingRows === null ? null : pendingRows.length === 0 ? (
        <p className="reason">No se leyó ningún socio: revise que cada línea tenga un nombre.</p>
      ) : (
        <>
          <p className="muted small">
            {clean === 1 ? "1 socio listo para agregar" : `${clean} socios listos para agregar`}
            {broken === 0 ? "." : `; ${broken} con algo por corregir.`}
          </p>
          <table className="members">
            <caption className="muted small">Lo que se entendió de su lista</caption>
            <thead>
              <tr>
                <th scope="col">Línea</th>
                <th scope="col">Nombre</th>
                <th scope="col">Cédula</th>
                <th scope="col">Teléfono</th>
                <th scope="col">Llave (56 hex)</th>
                <th scope="col">Estado</th>
              </tr>
            </thead>
            <tbody>
              {pendingRows.map((row) => (
                <tr key={row.line} className={row.problem === null ? "" : "row-problem"}>
                  <td>{row.line}</td>
                  <td>
                    <input
                      aria-label={`Nombre de la línea ${String(row.line)}`}
                      value={row.name}
                      onChange={(event) => onEditRow(row.line, { name: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Cédula de la línea ${String(row.line)}`}
                      inputMode="numeric"
                      value={row.cedula}
                      onChange={(event) => onEditRow(row.line, { cedula: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Teléfono de la línea ${String(row.line)}`}
                      inputMode="tel"
                      value={row.phone}
                      onChange={(event) => onEditRow(row.line, { phone: event.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      aria-label={`Llave de la línea ${String(row.line)}`}
                      spellCheck={false}
                      value={row.keyHash ?? ""}
                      placeholder="opcional"
                      onChange={(event) => onEditRow(row.line, { keyHash: event.target.value })}
                    />
                  </td>
                  <td>
                    {row.problem === null ? (
                      <span className="yes">Listo</span>
                    ) : (
                      <>
                        <span className="issue error">{row.problem}</span>{" "}
                        <button type="button" className="ghost small-button" onClick={() => onDropRow(row.line)}>
                          Quitar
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
        Socios en la lista: {members.length}
        {" · "}con llave: {withKeys}
      </h4>
      <div className="row">
        <button type="button" className="ghost" onClick={onDraw} disabled={withKeys === 0}>
          Sortear el orden de los turnos
        </button>
        <span className="muted small">
          Solo entran al sorteo los socios con llave: el orden de los turnos es una regla que
          el contrato sí verifica.
        </span>
      </div>
      {drawnLine === null ? null : (
        <p className="muted small" role="status">
          Orden sorteado: {drawnLine}
        </p>
      )}
      {members.length === 0 ? (
        <p className="muted small">Todavía no hay socios. Pegue la lista o escriba el número abajo.</p>
      ) : (
        <table className="members">
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">Nombre</th>
              <th scope="col">Cédula</th>
              <th scope="col">Teléfono</th>
              <th scope="col">Llave</th>
              <th scope="col">Orden</th>
            </tr>
          </thead>
          <tbody>
            {members.map((member, index) => {
              const keyHash = memberKeyHash(member);
              return (
                <tr key={`${member.name}:${String(index)}`}>
                  <td>{index + 1}</td>
                  <td>{member.name}</td>
                  <td>{member.cedula === "" ? "—" : member.cedula}</td>
                  <td>{member.phone === "" ? "—" : member.phone}</td>
                  <td title={keyHash === "" ? undefined : keyHash}>
                    {keyHash === "" ? (
                      <span className="muted small">Sin llave (socio del libro)</span>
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
                      Quitar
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
  const socios = numberOf(reglamento.socios);
  const cuota = numberOf(reglamento.cuota);
  const pozo = BigInt(cuota) * BigInt(socios);
  const multaPorDia = numberOf(reglamento.multaPorDia);
  const multaPorcentaje = numberOf(reglamento.multaPorcentajeCuota);
  const diasDeGracia = numberOf(reglamento.diasDeGracia);
  const prestamos = reglamento.prestamosHabilitados === true;

  const pesos = (lovelace: bigint): string =>
    rate === null ? formatAda(lovelace) : `${formatCop(lovelaceToCop(lovelace, rate))} pesos`;

  const mora =
    multaPorDia > 0
      ? `${pesos(BigInt(multaPorDia))} por cada día de atraso, después de ${String(diasDeGracia)} día(s) de gracia`
      : multaPorcentaje > 0
        ? `${formatFieldValue("multaPorcentajeCuota", multaPorcentaje)} de la cuota, después de ${String(diasDeGracia)} día(s) de gracia`
        : "Sin multa por mora";

  const prestamo = prestamos
    ? `Sí: ${selectLabel("limitePrestamo", reglamento.limitePrestamo)}, a ${
        reglamento.tasaInteresMensual === 0
          ? "sin interés"
          : `${formatFieldValue("tasaInteresMensual", reglamento.tasaInteresMensual)} mensual`
      }`
    : "No: el pozo solo se reparte por turnos";

  const frecuencia = selectLabel("frecuencia", reglamento.frecuencia).toLowerCase();

  return (
    <div className="review">
      <dl className="facts review-facts">
        <div>
          <dt>Socios</dt>
          <dd>
            {members.length > 0
              ? `${String(members.length)} (${members.slice(0, 3).map((member) => member.name).join(", ")}${members.length > 3 ? "…" : ""})`
              : String(socios)}
          </dd>
        </div>
        <div>
          <dt>Cuota por socio, por ronda</dt>
          <dd>
            {pesos(BigInt(cuota))}
            {rate === null ? null : <span className="muted small"> ({formatAda(BigInt(cuota))})</span>}
          </dd>
        </div>
        <div>
          <dt>Pozo de cada ronda</dt>
          <dd>
            {pesos(pozo)}
            {rate === null ? null : <span className="muted small"> ({formatAda(pozo)})</span>}
          </dd>
        </div>
        <div>
          <dt>Cada cuánto se paga</dt>
          <dd>
            {selectLabel("frecuencia", reglamento.frecuencia)}, día{" "}
            {String(numberOf(reglamento.diaDePago))} de cada mes
          </dd>
        </div>
        <div>
          <dt>Turno</dt>
          <dd>
            {selectLabel("modalidad", reglamento.modalidad)}: un socio se lleva el pozo por
            ronda
          </dd>
        </div>
        <div>
          <dt>Mora</dt>
          <dd>{mora}</dd>
        </div>
        <div>
          <dt>Comisión del organizador</dt>
          <dd>{formatFieldValue("comisionBps", reglamento.comisionBps)} del pozo</dd>
        </div>
        <div>
          <dt>Préstamos</dt>
          <dd>{prestamo}</dd>
        </div>
        <div>
          <dt>Tasa de usura que usted declaró</dt>
          <dd>{formatFieldValue("tasaUsuraReferencia", reglamento.tasaUsuraReferencia)}</dd>
        </div>
        <div>
          <dt>Ciclo</dt>
          <dd>
            Del {String(reglamento.fechaInicio)} al {String(reglamento.fechaCierre)}
          </dd>
        </div>
        <div>
          <dt>Reparto de utilidades</dt>
          <dd>{selectLabel("repartoUtilidades", reglamento.repartoUtilidades)}</dd>
        </div>
        <div>
          <dt>Retiro anticipado</dt>
          <dd>
            {reglamento.permiteRetiroAnticipado === true
              ? "Sí, con paz y salvo del deudor si el socio es fiador"
              : "No se permite"}
          </dd>
        </div>
        <div>
          <dt>Tasa de cambio usada</dt>
          <dd>
            {rate === null
              ? "Sin tasa: los montos se leen en ADA"
              : `1 ADA = ${formatCop(rate)} pesos`}
          </dd>
        </div>
      </dl>
      <p className="muted small">
        La cuota se paga {frecuencia}; la cadena guarda la cuota y la comisión, y el resto es
        el acuerdo del grupo.
      </p>

      {result.errors.length > 0 ? (
        <div className="banner danger" role="alert">
          <p>
            Falta corregir {result.errors.length === 1 ? "un valor" : `${String(result.errors.length)} valores`}{" "}
            antes de guardar:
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
                  Corregir
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="banner warn" role="status">
          <p className="small">
            Advertencias — legales o prudenciales. No impiden guardar; decida usted si las
            acepta:
          </p>
          <ul className="issues">
            {result.warnings.map((issue) => (
              <li key={`${issue.fieldId}:${issue.message}`} className="issue warn">
                {issue.message}{" "}
                <button
                  type="button"
                  className="ghost small-button"
                  onClick={() => onGoToField(issue.fieldId)}
                >
                  Revisar
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted small">Sin advertencias: el reglamento está completo y es posible.</p>
      )}
    </div>
  );
}

/** The Spanish label of a `select` value, or the raw value if it is unknown. */
function selectLabel(id: FieldId, value: ReglamentoValue): string {
  const options = fieldSpec(id).options ?? [];
  return options.find((option) => option.value === value)?.label ?? String(value);
}

/**
 * Text → stored value for the controls that are not amounts. Amounts never come
 * through here: they are converted from pesos in `RuleField` and stored as
 * lovelace. This keeps the lovelace integer rule intact for every other source
 * (import, defaults, the off-chain library).
 */
function parseInput(spec: FieldSpec, text: string): ReglamentoValue {
  switch (spec.kind) {
    case "percent": {
      const trimmed = text.trim();
      if (trimmed === "") return 0;
      const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(trimmed);
      if (match === null) {
        throw new Error(`${spec.label}: escriba un porcentaje, por ejemplo 2,5.`);
      }
      const [, whole = "0", fraction = ""] = match;
      return Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0")));
    }
    case "integer": {
      const trimmed = text.trim();
      if (trimmed === "") {
        throw new Error(`${spec.label}: escriba un número entero.`);
      }
      if (!/^\d+$/.test(trimmed)) {
        throw new Error(`${spec.label}: escriba un número entero, sin signos ni decimales.`);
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
