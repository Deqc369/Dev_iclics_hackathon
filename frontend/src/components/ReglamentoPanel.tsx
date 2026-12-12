import { useRef, useState } from "react";

import { errorMessage, parseAda, parsePercentToBps } from "../format";
import {
  GROUP_LABELS,
  GROUP_ORDER,
  defaultReglamento,
  fieldSpec,
  fieldsOfGroup,
  formatFieldInput,
  formatFieldValue,
  isSaveable,
  parseReglamento,
  saveReglamento,
  serializeReglamento,
  validateReglamento,
  type FieldId,
  type FieldSpec,
  type Reglamento,
  type ReglamentoValue,
  type RejectedField,
} from "../reglamento";

/** What an import did, shown above the editor until the next one. */
type ImportStatus =
  | { kind: "applied"; rejected: readonly RejectedField[] }
  | { kind: "failed"; message: string };

/** The fields worth a line in the summary, in reading order. */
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

/**
 * The compact view of the active rulebook, with its warnings. It never edits:
 * it is what the family reads to agree on the document, plus the way into the
 * full panel.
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
              ? "Hay un valor que el contrato no puede aceptar."
              : `Hay ${errorCount} valores que el contrato no puede aceptar.`}{" "}
            El reglamento no se guarda hasta corregirlos.
          </p>
        </div>
      ) : null}

      {result.warnings.length > 0 ? (
        <div className="banner warn" role="status">
          <p className="small">
            Advertencias — legales o prudenciales. No impiden guardar:
          </p>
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
        Editar el reglamento
      </button>
    </section>
  );
}

/**
 * The rulebook editor: every control is rendered from `REGLAMENTO_FIELDS`, so a
 * new parameter is a one-entry change in `reglamento.ts`. Grouped in the five
 * blocks of the rulebook, with the errors and warnings inline.
 */
export function ReglamentoPanel({
  reglamento,
  seed,
  onChange,
  onClose,
}: {
  reglamento: Reglamento;
  seed: string | null;
  onChange: (next: Reglamento) => void;
  onClose: () => void;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [inputProblems, setInputProblems] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<ImportStatus | null>(null);
  const [importText, setImportText] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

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

  /** Commit one edited value; an unparseable text stays a draft with a hint. */
  const commit = (spec: FieldSpec, text: string): void => {
    let parsed: ReglamentoValue;
    try {
      parsed = parseInput(spec, text);
    } catch (parseError) {
      setDrafts((current) => ({ ...current, [spec.id]: text }));
      setInputProblems((current) => ({ ...current, [spec.id]: errorMessage(parseError) }));
      return;
    }
    setDrafts((current) => ({ ...current, [spec.id]: text }));
    setInputProblems((current) => {
      const next = { ...current };
      delete next[spec.id];
      return next;
    });
    setStatus(null);
    onChange({ ...reglamento, [spec.id as FieldId]: parsed });
  };

  /** Replace the whole rulebook from pasted or uploaded JSON. */
  const importFrom = (text: string): void => {
    try {
      const parsed = parseReglamento(text);
      setDrafts({});
      setInputProblems({});
      onChange(parsed.reglamento);
      setImportStatus({ kind: "applied", rejected: parsed.rejected });
      setStatus(null);
    } catch (parseError) {
      setImportStatus({ kind: "failed", message: errorMessage(parseError) });
    }
  };

  const save = (): void => {
    try {
      saveReglamento(seed, reglamento);
      setStatus("Reglamento guardado en este navegador.");
    } catch (saveError) {
      setStatus(`No se pudo guardar: ${errorMessage(saveError)}`);
    }
  };

  const exportJson = (): void => {
    const blob = new Blob([serializeReglamento(reglamento)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "reglamento-natillera.json";
    anchor.click();
    URL.revokeObjectURL(url);
    setStatus("Reglamento exportado como reglamento-natillera.json.");
  };

  const reset = (): void => {
    setDrafts({});
    setInputProblems({});
    setImportStatus(null);
    setStatus(null);
    onChange(defaultReglamento());
  };

  return (
    <section className="card" aria-labelledby="reglamento-heading">
      <header className="card-head">
        <h2 id="reglamento-heading">Reglamento de la natillera</h2>
        <p className="muted">
          Cada regla es un dato: la pantalla se arma de esta lista. Un error es algo que el
          contrato no puede aceptar; una advertencia es un aviso legal o prudencial y no
          impide guardar. Los montos se escriben en ADA y se guardan en lovelace; los
          porcentajes, en puntos básicos.
        </p>
      </header>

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

      {GROUP_ORDER.map((group) => (
        <fieldset className="group" key={group}>
          <legend>{GROUP_LABELS[group]}</legend>
          <div className="group-body">
            {fieldsOfGroup(group).map((spec) => {
              const id = spec.id as FieldId;
              const errors = errorsByField.get(id) ?? [];
              const warnings = warningsByField.get(id) ?? [];
              const localProblem = inputProblems[id];
              return (
                <div className="rule" key={id}>
                  <label className="field">
                    <span>{spec.label}</span>
                    {renderInput(spec, reglamento[id], drafts[id], commit)}
                  </label>
                  <p className="muted small">{spec.help}</p>
                  {localProblem === undefined ? null : (
                    <p className="issue error">{localProblem}</p>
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
            })}
          </div>
        </fieldset>
      ))}

      <div className="row">
        <button type="button" onClick={save} disabled={!isSaveable(result)}>
          Guardar en este navegador
        </button>
        <button type="button" className="ghost" onClick={exportJson} disabled={!isSaveable(result)}>
          Exportar JSON
        </button>
        <button
          type="button"
          className="ghost"
          onClick={() => fileInput.current?.click()}
        >
          Importar archivo JSON
        </button>
        <button type="button" className="ghost" onClick={reset}>
          Volver a los valores por defecto
        </button>
        <button type="button" className="ghost" onClick={onClose}>
          Cerrar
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
        <span>O pega aquí un reglamento exportado</span>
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

      <p className={isSaveable(result) ? "muted small" : "reason"}>
        {isSaveable(result)
          ? "Los valores con advertencia se guardan igual: la app avisa, no restringe."
          : "Corrige los errores (en rojo) para guardar o exportar. Las advertencias no bloquean."}
      </p>
      {status === null ? null : <p className="muted small">{status}</p>}
    </section>
  );
}

/**
 * An editable control for one field. Every branch is driven by `spec.kind`, so
 * the panel has no per-parameter code.
 */
function renderInput(
  spec: FieldSpec,
  value: ReglamentoValue,
  draft: string | undefined,
  commit: (spec: FieldSpec, text: string) => void,
) {
  const id = spec.id;
  if (spec.kind === "boolean") {
    return (
      <input
        type="checkbox"
        checked={value === true}
        aria-label={spec.label}
        onChange={(event) =>
          commit(spec, event.target.checked ? "true" : "false")
        }
      />
    );
  }
  if (spec.kind === "select") {
    return (
      <select
        value={String(value)}
        onChange={(event) => commit(spec, event.target.value)}
      >
        {(spec.options ?? []).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  }
  const text = draft ?? formatFieldInput(id as FieldId, value);
  const unit = spec.unit === undefined ? "" : ` (${spec.unit})`;
  return (
    <input
      value={text}
      spellCheck={false}
      inputMode={spec.kind === "amount" || spec.kind === "percent" ? "decimal" : "numeric"}
      placeholder={unit.trim()}
      onChange={(event) => commit(spec, event.target.value)}
    />
  );
}

/**
 * Text → stored value for the editable controls. Amounts go through the
 * existing ADA parser and percentages through the existing basis-point parser,
 * so a value the rulebook stores is exactly what the rest of the app expects.
 */
function parseInput(spec: FieldSpec, text: string): ReglamentoValue {
  switch (spec.kind) {
    case "amount": {
      const lovelace = parseAda(text);
      if (lovelace > BigInt(Number.MAX_SAFE_INTEGER)) {
        throw new Error(`${spec.label}: el monto es demasiado grande.`);
      }
      return Number(lovelace);
    }
    case "percent":
      return Number(parsePercentToBps(text));
    case "integer": {
      const trimmed = text.trim();
      if (!/^\d+$/.test(trimmed)) {
        throw new Error(`${spec.label}: escribe un número entero, sin signos ni decimales.`);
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
