// The natillera's rulebook (docs/agent-administrador.md) as runtime data.
//
// One list — `REGLAMENTO_FIELDS` — describes every parameter: its group, label,
// unit, input kind, default, help text and validation. The editor renders that
// list and nothing else, so adding or removing a parameter is a one-entry change
// here and never a component edit.
//
// Two deliberate choices live behind this module:
//
//  * `error` means *impossible*, never *undesirable*. Only the on-chain contract
//    (contribution > 0, 0 <= commission <= 1000 bps, at least 3 members) or plain
//    arithmetic (a date that does not parse, a percentage outside 0..100) can
//    produce one. Everything legal or prudential — more than 20 members, an
//    interest rate above the declared usury rate, a fine larger than the
//    contribution — is a `warning`: it is shown inline and it never blocks
//    saving, because the owner asked for an app that does not restrict them.
//  * The usury rate is *user-entered* (`tasaUsuraReferencia`). It changes every
//    month and this app does not know it, so it is never hardcoded: the rulebook
//    compares against the number the family wrote down, and asks for it when it
//    is missing.
//
// Amounts are integer minor units (lovelace for the on-chain contribution, and
// the same unit for every other amount so there is one arithmetic). Percentages
// are integer basis points. No float ever holds money.

import { errorMessage, formatAda, formatBps } from "./format";
import { translate, type Lang, type MessageKey } from "./i18n";

/** A stored parameter value: what `localStorage` and the JSON export carry. */
export type ReglamentoValue = string | number | boolean;

/**
 * How the editor renders a value and how validation reads it.
 *
 * - `amount` — integer lovelace, shown in ADA
 * - `percent` — integer basis points, shown as a percentage
 * - `integer` — a plain whole number
 * - `date` — `YYYY-MM-DD`
 * - `select` — one of `options`
 * - `boolean` — a flag
 * - `text` — free text
 */
export type FieldKind = "amount" | "percent" | "integer" | "date" | "select" | "boolean" | "text";

/** The five blocks of the rulebook. */
export type GroupId = "grupo" | "plata" | "mora" | "prestamos" | "cierre";

/** The order the rulebook itself uses. */
export const GROUP_ORDER: readonly GroupId[] = ["grupo", "plata", "mora", "prestamos", "cierre"];

/** Dictionary keys for the five block headings (rendered in the active language). */
export const GROUP_LABELS: Readonly<Record<GroupId, MessageKey>> = {
  grupo: "group.grupo.label",
  plata: "group.plata.label",
  mora: "group.mora.label",
  prestamos: "group.prestamos.label",
  cierre: "group.cierre.label",
};

/**
 * The name of each step, short enough to read in a progress line. The wizard is
 * one step per block (the five steps of the rulebook) plus a final review, so
 * nobody faces the whole document at once.
 */
export const GROUP_STEP_TITLES: Readonly<Record<GroupId, MessageKey>> = {
  grupo: "group.grupo.step",
  plata: "group.plata.step",
  mora: "group.mora.step",
  prestamos: "group.prestamos.step",
  cierre: "group.cierre.step",
};

/**
 * How long a step honestly takes, in minutes, for somebody who has the data at
 * hand. Not a fake precision: the panel shows the sum of what is left and says
 * "faltan", so a wrong estimate is a small, visible inaccuracy rather than a
 * promise.
 */
export const GROUP_MINUTES: Readonly<Record<GroupId, number>> = {
  grupo: 2,
  plata: 2,
  mora: 1,
  prestamos: 2,
  cierre: 1,
};

/** The review screen is one more step after the five blocks. */
export const REVIEW_STEP_MINUTES = 1;

/** Five blocks plus the review: the number the progress line counts to. */
export const TOTAL_STEPS = GROUP_ORDER.length + 1;

/** Index of the review step, i.e. the last one. */
export const REVIEW_STEP_INDEX = TOTAL_STEPS - 1;

/**
 * Minutes left from a step onwards, review included. Used for the honest
 * "Paso 2 de 6 · faltan 3 minutos" line; 0 on the review step.
 */
export function minutesLeftFrom(stepIndex: number): number {
  if (stepIndex >= REVIEW_STEP_INDEX) return 0;
  let total = 0;
  for (let index = Math.max(0, stepIndex); index < GROUP_ORDER.length; index += 1) {
    const group = GROUP_ORDER[index];
    if (group !== undefined) total += GROUP_MINUTES[group];
  }
  return total + REVIEW_STEP_MINUTES;
}

/** A `select` choice: a stable machine value and the dictionary key of its label. */
export type FieldOption = { readonly value: string; readonly label: MessageKey };

/** One parameter of the rulebook. */
export type FieldSpec = {
  readonly id: string;
  readonly group: GroupId;
  /** Dictionary key for the label; render it through `fieldLabel`. */
  readonly label: MessageKey;
  /** Dictionary key for the help text; render it through `fieldHelp`. */
  readonly help: MessageKey;
  readonly kind: FieldKind;
  /** Dictionary key for the display unit ("socios", "días", …), when there is one. */
  readonly unit?: MessageKey;
  /** `select` only: each label is a dictionary key. */
  readonly options?: readonly FieldOption[];
  readonly defaultValue: ReglamentoValue;
  /** `integer` only, inclusive. */
  readonly min?: number;
  readonly max?: number;
  /** `percent` only: the ceiling in basis points (defaults to 10000 = 100%). */
  readonly maxBps?: number;
};

/**
 * Every parameter of the rulebook. This array is the whole schema: the editor,
 * the defaults, the stored JSON and the import validation are all derived from
 * it.
 */
export const REGLAMENTO_FIELDS = [
  // --- Grupo -------------------------------------------------------------
  {
    id: "socios",
    group: "grupo",
    label: "field.socios.label",
    help: "field.socios.help",
    kind: "integer",
    unit: "unit.socios",
    defaultValue: 10,
    min: 1,
  },
  {
    id: "quienApruebaPrestamos",
    group: "grupo",
    label: "field.quienApruebaPrestamos.label",
    help: "field.quienApruebaPrestamos.help",
    kind: "select",
    options: [
      { value: "administrador", label: "option.administrador" },
      { value: "tesorero", label: "option.tesorero" },
      { value: "asamblea", label: "option.asamblea" },
    ],
    defaultValue: "administrador",
  },
  {
    id: "revisorActivo",
    group: "grupo",
    label: "field.revisorActivo.label",
    help: "field.revisorActivo.help",
    kind: "boolean",
    defaultValue: false,
  },

  // --- Plata -------------------------------------------------------------
  {
    id: "cuota",
    group: "plata",
    label: "field.cuota.label",
    help: "field.cuota.help",
    kind: "amount",
    unit: "unit.cop",
    defaultValue: 10_000_000,
  },
  {
    id: "frecuencia",
    group: "plata",
    label: "field.frecuencia.label",
    help: "field.frecuencia.help",
    kind: "select",
    options: [
      { value: "semanal", label: "option.semanal" },
      { value: "quincenal", label: "option.quincenal" },
      { value: "mensual", label: "option.mensual" },
    ],
    defaultValue: "quincenal",
  },
  {
    id: "diaDePago",
    group: "plata",
    label: "field.diaDePago.label",
    help: "field.diaDePago.help",
    kind: "integer",
    unit: "unit.dia",
    defaultValue: 15,
    min: 1,
    max: 31,
  },
  {
    id: "modalidad",
    group: "plata",
    label: "field.modalidad.label",
    help: "field.modalidad.help",
    kind: "select",
    options: [
      { value: "rotativa", label: "option.rotativa" },
      { value: "ahorro_devolucion", label: "option.ahorro_devolucion" },
    ],
    defaultValue: "rotativa",
  },
  {
    id: "comisionBps",
    group: "plata",
    label: "field.comisionBps.label",
    help: "field.comisionBps.help",
    kind: "percent",
    unit: "unit.percent",
    defaultValue: 0,
    maxBps: 1000,
  },
  {
    id: "permiteAportesExtraordinarios",
    group: "plata",
    label: "field.permiteAportesExtraordinarios.label",
    help: "field.permiteAportesExtraordinarios.help",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "recaudoExtraPublico",
    group: "plata",
    label: "field.recaudoExtraPublico.label",
    help: "field.recaudoExtraPublico.help",
    kind: "boolean",
    defaultValue: false,
  },

  // --- Mora --------------------------------------------------------------
  {
    id: "multaPorDia",
    group: "mora",
    label: "field.multaPorDia.label",
    help: "field.multaPorDia.help",
    kind: "amount",
    unit: "unit.cop",
    defaultValue: 0,
  },
  {
    id: "multaPorcentajeCuota",
    group: "mora",
    label: "field.multaPorcentajeCuota.label",
    help: "field.multaPorcentajeCuota.help",
    kind: "percent",
    unit: "unit.percent",
    defaultValue: 0,
  },
  {
    id: "diasDeGracia",
    group: "mora",
    label: "field.diasDeGracia.label",
    help: "field.diasDeGracia.help",
    kind: "integer",
    unit: "unit.dias",
    defaultValue: 3,
    min: 0,
  },

  // --- Préstamos ---------------------------------------------------------
  {
    id: "prestamosHabilitados",
    group: "prestamos",
    label: "field.prestamosHabilitados.label",
    help: "field.prestamosHabilitados.help",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "limitePrestamo",
    group: "prestamos",
    label: "field.limitePrestamo.label",
    help: "field.limitePrestamo.help",
    kind: "select",
    options: [
      { value: "ahorro", label: "option.ahorro" },
      { value: "doble_ahorro", label: "option.doble_ahorro" },
      { value: "monto_fijo", label: "option.monto_fijo" },
    ],
    defaultValue: "ahorro",
  },
  {
    id: "limiteFijo",
    group: "prestamos",
    label: "field.limiteFijo.label",
    help: "field.limiteFijo.help",
    kind: "amount",
    unit: "unit.cop",
    defaultValue: 0,
  },
  {
    id: "tasaInteresMensual",
    group: "prestamos",
    label: "field.tasaInteresMensual.label",
    help: "field.tasaInteresMensual.help",
    kind: "percent",
    unit: "unit.percent",
    defaultValue: 0,
  },
  {
    id: "tasaUsuraReferencia",
    group: "prestamos",
    label: "field.tasaUsuraReferencia.label",
    help: "field.tasaUsuraReferencia.help",
    kind: "percent",
    unit: "unit.percent",
    defaultValue: 0,
  },
  {
    id: "prestamosAExternosConFiador",
    group: "prestamos",
    label: "field.prestamosAExternosConFiador.label",
    help: "field.prestamosAExternosConFiador.help",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "plazoMeses",
    group: "prestamos",
    label: "field.plazoMeses.label",
    help: "field.plazoMeses.help",
    kind: "integer",
    unit: "unit.meses",
    defaultValue: 6,
    min: 1,
  },

  // --- Cierre ------------------------------------------------------------
  {
    id: "fechaInicio",
    group: "cierre",
    label: "field.fechaInicio.label",
    help: "field.fechaInicio.help",
    kind: "date",
    defaultValue: "2026-02-01",
  },
  {
    id: "fechaCierre",
    group: "cierre",
    label: "field.fechaCierre.label",
    help: "field.fechaCierre.help",
    kind: "date",
    defaultValue: "2026-12-15",
  },
  {
    id: "repartoUtilidades",
    group: "cierre",
    label: "field.repartoUtilidades.label",
    help: "field.repartoUtilidades.help",
    kind: "select",
    options: [
      { value: "equitativo", label: "option.equitativo" },
      { value: "proporcional_ahorro", label: "option.proporcional_ahorro" },
    ],
    defaultValue: "equitativo",
  },
  {
    id: "permiteRetiroAnticipado",
    group: "cierre",
    label: "field.permiteRetiroAnticipado.label",
    help: "field.permiteRetiroAnticipado.help",
    kind: "boolean",
    defaultValue: true,
  },
] as const satisfies readonly FieldSpec[];

/** Every parameter id, derived from the schema (never listed twice). */
export type FieldId = (typeof REGLAMENTO_FIELDS)[number]["id"];

/** The full rulebook: every parameter id has a value. */
export type Reglamento = Record<FieldId, ReglamentoValue>;

/** How serious a validation issue is: `error` blocks, `warning` does not. */
export type Severity = "error" | "warning";

/** One thing validation found, tied to the field that caused it. */
export type Issue = {
  readonly fieldId: FieldId;
  readonly severity: Severity;
  readonly message: string;
};

/** What `validateReglamento` returns. Warnings never make `ok` false. */
export type ValidationResult = {
  readonly errors: readonly Issue[];
  readonly warnings: readonly Issue[];
  readonly ok: boolean;
};

/** Saving is allowed exactly when nothing is impossible. */
export function isSaveable(result: ValidationResult): boolean {
  return result.ok;
}

/** The `FieldSpec` for an id (the schema is exhaustive, so this never misses). */
export function fieldSpec(id: FieldId): FieldSpec {
  const found = REGLAMENTO_FIELDS.find((field) => field.id === id);
  if (found === undefined) throw new Error(`Unknown rulebook parameter "${id}".`);
  return found;
}

/** The label of a parameter in one language. */
export function fieldLabel(id: FieldId, lang: Lang = "es"): string {
  return translate(lang, fieldSpec(id).label);
}

/** The help text of a parameter in one language. */
export function fieldHelp(id: FieldId, lang: Lang = "es"): string {
  return translate(lang, fieldSpec(id).help);
}

/** A `select` option's label in one language. */
export function optionLabel(option: FieldOption, lang: Lang = "es"): string {
  return translate(lang, option.label);
}

/** The unit of a parameter in one language (`undefined` when it has none). */
export function unitLabel(spec: FieldSpec, lang: Lang = "es"): string | undefined {
  return spec.unit === undefined ? undefined : translate(lang, spec.unit);
}

/** The fields of one block, in schema order. */
export function fieldsOfGroup(group: GroupId): FieldSpec[] {
  return REGLAMENTO_FIELDS.filter((field) => field.group === group);
}

/** A fresh rulebook: the schema's defaults, and nothing else. */
export function defaultReglamento(): Reglamento {
  const values = {} as Reglamento;
  for (const field of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
    values[field.id as FieldId] = field.defaultValue;
  }
  return values;
}

/**
 * The rulebook a partially-known document describes: known values kept, absent
 * ones filled from the schema. Used by the importer once every entry has been
 * checked, so an old export still opens.
 */
function withDefaults(
  entries: readonly { id: FieldId; value: ReglamentoValue }[],
): Reglamento {
  const values = defaultReglamento();
  for (const entry of entries) values[entry.id] = entry.value;
  return values;
}

/** A number from the rulebook, or 0 when the stored value is not usable. */
function numberOf(values: Reglamento, id: FieldId): number {
  const value = values[id];
  return typeof value === "number" ? value : 0;
}

/** A string from the rulebook, or "" when the stored value is not usable. */
function textOf(values: Reglamento, id: FieldId): string {
  const value = values[id];
  return typeof value === "string" ? value : "";
}

/** A flag from the rulebook, or false when the stored value is not usable. */
function flagOf(values: Reglamento, id: FieldId): boolean {
  return values[id] === true;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** `"2026-02-31"` is not a date even though it matches the shape. */
function isRealDate(text: string): boolean {
  const match = DATE_PATTERN.exec(text);
  if (match === null) return false;
  const [, year = "", month = "", day = ""] = match;
  const utc = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  return (
    utc.getUTCFullYear() === Number(year) &&
    utc.getUTCMonth() === Number(month) - 1 &&
    utc.getUTCDate() === Number(day)
  );
}

/** The ceiling of a `percent` field in basis points. */
function maxBpsOf(spec: FieldSpec): number {
  return spec.maxBps ?? 10_000;
}

/**
 * One value against the rules its own `kind` implies. Returns the sentence to
 * show, or `null` when the value is usable. This is the generic layer: every
 * field gets it for free, and field-specific rules live in
 * `validateReglamento`.
 */
function valueProblem(spec: FieldSpec, raw: unknown, lang: Lang): string | null {
  const label = fieldLabel(spec.id as FieldId, lang);
  switch (spec.kind) {
    case "amount": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return translate(lang, "rule.amount.number", { label });
      }
      if (raw < 0) return translate(lang, "rule.amount.negative", { label });
      return null;
    }
    case "percent": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return translate(lang, "rule.percent.number", { label });
      }
      if (raw < 0 || raw > maxBpsOf(spec)) {
        return translate(lang, "rule.percent.range", {
          label,
          max: formatBps(BigInt(maxBpsOf(spec))),
        });
      }
      return null;
    }
    case "integer": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return translate(lang, "rule.integer.number", { label });
      }
      if (spec.min !== undefined && raw < spec.min) {
        return translate(lang, "rule.integer.min", { label, min: spec.min });
      }
      if (spec.max !== undefined && raw > spec.max) {
        return translate(lang, "rule.integer.max", { label, max: spec.max });
      }
      return null;
    }
    case "date": {
      if (typeof raw !== "string" || !isRealDate(raw.trim())) {
        return translate(lang, "rule.date.invalid", { label });
      }
      return null;
    }
    case "select": {
      const options = spec.options ?? [];
      if (typeof raw !== "string" || !options.some((option) => option.value === raw)) {
        const labels = options.map((option) => optionLabel(option, lang)).join(", ");
        return translate(lang, "rule.select.invalid", { label, options: labels });
      }
      return null;
    }
    case "boolean": {
      if (typeof raw !== "boolean") return translate(lang, "rule.boolean.invalid", { label });
      return null;
    }
    case "text": {
      if (typeof raw !== "string" || raw.trim() === "") {
        return translate(lang, "rule.text.empty", { label });
      }
      return null;
    }
  }
}

function error(fieldId: FieldId, message: string): Issue {
  return { fieldId, severity: "error", message };
}

function warning(fieldId: FieldId, message: string): Issue {
  return { fieldId, severity: "warning", message };
}

/**
 * The whole rulebook against all its rules.
 *
 * `errors` are values the contract or arithmetic cannot accept. `warnings` are
 * legal-or-prudential advice: visible, never blocking.
 */
export function validateReglamento(values: Reglamento, lang: Lang = "es"): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  for (const spec of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
    const id = spec.id as FieldId;
    const stored: unknown = (values as Record<string, unknown>)[id];
    if (stored === undefined) {
      errors.push(error(id, translate(lang, "rule.missing", { label: fieldLabel(id, lang) })));
      continue;
    }    const problem = valueProblem(spec, stored, lang);
    if (problem !== null) errors.push(error(id, problem));
  }

  const socios = numberOf(values, "socios");
  const cuota = numberOf(values, "cuota");
  const multaPorDia = numberOf(values, "multaPorDia");
  const multaPorcentajeCuota = numberOf(values, "multaPorcentajeCuota");
  const diasDeGracia = numberOf(values, "diasDeGracia");
  const tasa = numberOf(values, "tasaInteresMensual");
  const usura = numberOf(values, "tasaUsuraReferencia");
  const inicio = textOf(values, "fechaInicio").trim();
  const cierre = textOf(values, "fechaCierre").trim();

  // --- errors: the contract itself, or arithmetic -------------------------
  // `contribution > 0` and `length(members) >= 3` are checked by the validator
  // on chain (spec/natillera.md, Create), so they cannot be warnings here.
  if (Number.isSafeInteger(cuota) && cuota <= 0) {
    errors.push(
      error("cuota", translate(lang, "rule.cuota.positive")),
    );
  }
  if (Number.isSafeInteger(socios) && socios > 0 && socios < 3) {
    errors.push(
      error("socios", translate(lang, "rule.socios.min")),
    );
  }

  // --- warnings: legal and prudential, never blocking ---------------------
  if (socios > 20) {
    warnings.push(
      warning("socios", translate(lang, "warn.socios.many")),
    );
  }
  if (textOf(values, "modalidad") === "ahorro_devolucion") {
    warnings.push(
      warning("modalidad", translate(lang, "warn.modalidad.ahorro")),
    );
  }
  if (flagOf(values, "recaudoExtraPublico")) {
    warnings.push(
      warning("recaudoExtraPublico", translate(lang, "warn.recaudo.public")),
    );
  }
  if (multaPorDia > 0 && cuota > 0 && multaPorDia > cuota) {
    warnings.push(
      warning("multaPorDia", translate(lang, "warn.multa.greater")),
    );
  }
  if (multaPorDia > 0 && multaPorcentajeCuota > 0) {
    warnings.push(
      warning("multaPorcentajeCuota", translate(lang, "warn.multa.both")),
    );
  }
  if (diasDeGracia > 30) {
    warnings.push(
      warning("diasDeGracia", translate(lang, "warn.gracia.many")),
    );
  }
  if (tasa > 0 && usura === 0) {
    warnings.push(
      warning("tasaUsuraReferencia", translate(lang, "warn.usura.missing")),
    );
  }
  if (usura > 0 && tasa > usura) {
    warnings.push(
      warning(
        "tasaInteresMensual",
        translate(lang, "warn.tasa.over", {
          rate: formatBps(BigInt(tasa)),
          usury: formatBps(BigInt(usura)),
        }),
      ),
    );
  }
  if (isRealDate(inicio) && isRealDate(cierre) && cierre < inicio) {
    warnings.push(
      warning("fechaCierre", translate(lang, "warn.fecha.order")),
    );
  }

  return { errors, warnings, ok: errors.length === 0 };
}

/** The sentence to show for one value, in the field's own unit. */
export function formatFieldValue(
  id: FieldId,
  value: ReglamentoValue,
  lang: Lang = "es",
): string {
  const spec = fieldSpec(id);
  switch (spec.kind) {
    case "amount":
      return typeof value === "number" ? formatAda(BigInt(value)) : String(value);
    case "percent":
      return typeof value === "number" ? formatBps(BigInt(value)) : String(value);
    case "boolean":
      return value === true ? translate(lang, "common.yes") : translate(lang, "common.no");
    case "select": {
      const option = spec.options?.find((candidate) => candidate.value === value);
      return option === undefined ? String(value) : optionLabel(option, lang);
    }
    default: {
      const unit = unitLabel(spec, lang);
      return unit === undefined ? String(value) : `${String(value)} ${unit}`;
    }
  }
}

/**
 * The text an editable control starts with: the same value without its unit,
 * and percentages as a percentage (not basis points). `formatFieldValue` is the
 * read-only form; this is the input form.
 */
export function formatFieldInput(id: FieldId, value: ReglamentoValue): string {
  const spec = fieldSpec(id);
  switch (spec.kind) {
    case "amount":
      return typeof value === "number"
        ? formatAda(BigInt(value)).replace(" ADA", "")
        : String(value);
    case "percent":
      return typeof value === "number" ? percentText(value) : String(value);
    default:
      return String(value);
  }
}

/** `250` basis points → `"2.5"`, the text a percentage input holds. */
function percentText(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = Math.abs(basisPoints % 100);
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, "0")}`;
}

/** The warning sentences alone, for the compact summary. */
export function warningMessages(result: ValidationResult): string[] {
  return result.warnings.map((issue) => issue.message);
}

// --- Persistence ---------------------------------------------------------

const FORMAT = "natillera-reglamento";
const FORMAT_VERSION = 1;
const STORAGE_KEY = "natillera.reglamento.v1";

/** The browser storage surface this module needs (tests pass a fake). */
export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/**
 * The key the rulebook is stored under: one document per natillera, keyed by its
 * seed UTxO; a single key when no seed is set yet.
 */
export function storageKey(seed: string | null | undefined): string {
  const trimmed = (seed ?? "").trim();
  return trimmed === "" ? STORAGE_KEY : `${STORAGE_KEY}:${trimmed}`;
}

function defaultStorage(): StorageLike {
  const store = (globalThis as { localStorage?: StorageLike }).localStorage;
  if (store === undefined) {
    throw new Error(translate("es", "reglamento.storageUnavailable"));
  }
  return store;
}

/** Store the rulebook for this natillera. Throws when storage is unavailable. */
export function saveReglamento(
  seed: string | null | undefined,
  values: Reglamento,
  storage: StorageLike = defaultStorage(),
): void {
  storage.setItem(storageKey(seed), serializeReglamento(values));
}

/** What loading found: the rulebook to show, any readable problem, and whether
 * the values came from a previous visit (which the page says out loud). */
export type LoadResult = {
  readonly reglamento: Reglamento;
  readonly problem: string | null;
  readonly restored: boolean;
};

/**
 * Read the stored rulebook. A seed-specific document wins; the single key is the
 * fallback. A corrupt document is reported and the defaults are used, so the app
 * always opens.
 */
export function loadReglamento(
  seed?: string | null,
  storage: StorageLike = defaultStorage(),
  lang: Lang = "es",
): LoadResult {
  let raw: string | null = null;
  try {
    raw = storage.getItem(storageKey(seed)) ?? storage.getItem(STORAGE_KEY);
  } catch (storageError) {
    return {
      reglamento: defaultReglamento(),
      problem: translate(lang, "reglamento.loadStorage", { error: errorMessage(storageError) }),
      restored: false,
    };
  }
  if (raw === null) return { reglamento: defaultReglamento(), problem: null, restored: false };
  try {
    const parsed = parseReglamento(raw, lang);
    const rejected =
      parsed.rejected.length === 0
        ? null
        : translate(lang, "reglamento.loadIgnored", {
            count: parsed.rejected.length,
            fields: parsed.rejected.map((entry) => entry.fieldId).join(", "),
          });
    return {
      reglamento: parsed.reglamento,
      problem: rejected,
      restored: true,
    };
  } catch (parseError) {
    return {
      reglamento: defaultReglamento(),
      problem: translate(lang, "reglamento.loadCorrupt", { error: errorMessage(parseError) }),
      restored: false,
    };
  }
}

// --- Export and import ---------------------------------------------------

/** One entry the importer would not accept, with the reason in Spanish. */
export type RejectedField = { readonly fieldId: string; readonly reason: string };

/** What an import produced, and everything it did not accept. */
export type ParseResult = {
  readonly reglamento: Reglamento;
  readonly rejected: readonly RejectedField[];
  /** Ids the document did not mention; they came from the defaults. */
  readonly missing: readonly FieldId[];
};

/**
 * The portable document a family agrees on: a format tag, a version, and every
 * parameter as its stored value. Field order follows the schema, so two exports
 * of the same rulebook compare line by line.
 */
export function serializeReglamento(values: Reglamento): string {
  const body: Record<string, ReglamentoValue> = {};
  for (const spec of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
    const id = spec.id as FieldId;
    if (values[id] !== undefined) body[id] = values[id];
  }
  return JSON.stringify(
    {
      format: FORMAT,
      version: FORMAT_VERSION,
      note: "Reglamento de natillera, fuera de la cadena. Los montos van en lovelace y los porcentajes en puntos básicos.",
      reglamento: body,
    },
    null,
    2,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Read an exported rulebook. Structural problems (not JSON, not this format)
 * throw a sentence a person can act on; anything wrong inside the document is
 * reported per field in `rejected` and the field falls back to its default, so
 * an import never silently disappears.
 */
export function parseReglamento(text: string, lang: Lang = "es"): ParseResult {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error(translate(lang, "reglamento.notJson"));
  }
  if (!isRecord(document)) {
    throw new Error(translate(lang, "reglamento.notReglamento"));
  }
  if (document.format !== undefined && document.format !== FORMAT) {
    const found = typeof document.format === "string" ? document.format : typeof document.format;
    throw new Error(translate(lang, "reglamento.wrongFormat", { found, expected: FORMAT }));
  }
  if (document.version !== undefined && document.version !== FORMAT_VERSION) {
    throw new Error(
      translate(lang, "reglamento.wrongVersion", {
        found: jsonText(document.version),
        expected: FORMAT_VERSION,
      }),
    );
  }
  const body = document.reglamento;
  if (!isRecord(body)) {
    throw new Error(translate(lang, "reglamento.noBody"));
  }

  const known = new Set<string>(REGLAMENTO_FIELDS.map((field) => field.id));
  const rejected: RejectedField[] = [];
  const accepted: { id: FieldId; value: ReglamentoValue }[] = [];
  const missing: FieldId[] = [];

  for (const spec of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
    const id = spec.id as FieldId;
    if (!(id in body)) {
      missing.push(id);
      continue;
    }
    const raw = body[id];
    const problem = valueProblem(spec, raw, lang);
    if (problem !== null) {
      rejected.push({ fieldId: id, reason: problem });
      continue;
    }
    accepted.push({ id, value: raw as ReglamentoValue });
  }

  for (const key of Object.keys(body)) {
    if (known.has(key)) continue;
    rejected.push({
      fieldId: key,
      reason: translate(lang, "rule.unknownParameter", { key }),
    });
  }

  return { reglamento: withDefaults(accepted), rejected, missing };
}

/** A JSON value as text for an error message. */
function jsonText(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}
