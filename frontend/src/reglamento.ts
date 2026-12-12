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

/** Spanish headings for the five blocks (the users are Colombian families). */
export const GROUP_LABELS: Readonly<Record<GroupId, string>> = {
  grupo: "Grupo — socios y roles",
  plata: "Plata — cuota, frecuencia y modalidad",
  mora: "Mora — multa y días de gracia",
  prestamos: "Préstamos — habilitado, límite, tasa y externos",
  cierre: "Cierre — liquidación y retiro anticipado",
};

/**
 * The name of each step, short enough to read in a progress line. The wizard is
 * one step per block (the five steps of the rulebook) plus a final review, so
 * nobody faces the whole document at once.
 */
export const GROUP_STEP_TITLES: Readonly<Record<GroupId, string>> = {
  grupo: "Socios",
  plata: "Cuota y pozo",
  mora: "Mora",
  prestamos: "Préstamos",
  cierre: "Cierre",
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

/** A `select` choice: a stable machine value and its Spanish label. */
export type FieldOption = { readonly value: string; readonly label: string };

/** One parameter of the rulebook. */
export type FieldSpec = {
  readonly id: string;
  readonly group: GroupId;
  readonly label: string;
  readonly help: string;
  readonly kind: FieldKind;
  /** Display unit appended to the formatted value ("ADA", "%", "socios", …). */
  readonly unit?: string;
  /** `select` only. */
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
    label: "Número de socios",
    help:
      "Cuántas personas forman la natillera. El contrato exige al menos 3; " +
      "pasado 20 el reglamento habla de captación masiva.",
    kind: "integer",
    unit: "socios",
    defaultValue: 10,
    min: 1,
  },
  {
    id: "quienApruebaPrestamos",
    group: "grupo",
    label: "Quién aprueba los préstamos",
    help: "Elija quién autoriza un préstamo: el administrador, el tesorero o la asamblea completa. Así nadie presta la plata del pozo por su cuenta.",
    kind: "select",
    options: [
      { value: "administrador", label: "Administrador" },
      { value: "tesorero", label: "Tesorero" },
      { value: "asamblea", label: "Asamblea" },
    ],
    defaultValue: "administrador",
  },
  {
    id: "revisorActivo",
    group: "grupo",
    label: "¿Hay un revisor que audita?",
    help: "Un socio que ve todos los movimientos y no maneja plata.",
    kind: "boolean",
    defaultValue: false,
  },

  // --- Plata -------------------------------------------------------------
  {
    id: "cuota",
    group: "plata",
    label: "Cuota por socio, por ronda",
    help:
      "Lo que aporta cada socio en cada ronda: es la base de todo el pozo, así que " +
      "debe ser mayor que cero. La escribe en pesos y se guarda en lovelace, la " +
      "unidad de la cadena.",
    kind: "amount",
    unit: "COP",
    defaultValue: 10_000_000,
  },
  {
    id: "frecuencia",
    group: "plata",
    label: "Frecuencia de pago",
    help: "Cada cuánto se paga la cuota. Es calendario del grupo, no una regla de la cadena.",
    kind: "select",
    options: [
      { value: "semanal", label: "Semanal" },
      { value: "quincenal", label: "Quincenal" },
      { value: "mensual", label: "Mensual" },
    ],
    defaultValue: "quincenal",
  },
  {
    id: "diaDePago",
    group: "plata",
    label: "Día de pago",
    help: "Día del mes en que vence la cuota (1 a 31): el día en que la familia se reúne o consigna.",
    kind: "integer",
    unit: "día",
    defaultValue: 15,
    min: 1,
    max: 31,
  },
  {
    id: "modalidad",
    group: "plata",
    label: "Modalidad",
    help:
      "Rotativa es la que corre en la cadena: cada ronda un socio se lleva el pozo. " +
      "Ahorro con devolución todavía no está en la cadena; queda como libro contable.",
    kind: "select",
    options: [
      { value: "rotativa", label: "Rotativa (turnos)" },
      { value: "ahorro_devolucion", label: "Ahorro con devolución" },
    ],
    defaultValue: "rotativa",
  },
  {
    id: "comisionBps",
    group: "plata",
    label: "Comisión del organizador",
    help:
      "Porcentaje del pozo que se lleva quien organiza. La cadena la limita a 10% " +
      "(1000 puntos básicos) y queda fija al crear la natillera.",
    kind: "percent",
    unit: "%",
    defaultValue: 0,
    maxBps: 1000,
  },
  {
    id: "permiteAportesExtraordinarios",
    group: "plata",
    label: "¿Se permiten aportes extraordinarios?",
    help:
      "Ahorro voluntario aparte de la cuota: se registra aparte y entra en la " +
      "liquidación, sin voto adicional.",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "recaudoExtraPublico",
    group: "plata",
    label: "¿El recaudo extra se abre al público?",
    help: "Rifas, bingos o ventas por fuera del grupo. Se registran aparte de las cuotas.",
    kind: "boolean",
    defaultValue: false,
  },

  // --- Mora --------------------------------------------------------------
  {
    id: "multaPorDia",
    group: "mora",
    label: "Multa por día de mora",
    help:
      "Monto fijo por cada día de atraso, en pesos. Cero significa que la mora no " +
      "tiene multa fija.",
    kind: "amount",
    unit: "COP",
    defaultValue: 0,
  },
  {
    id: "multaPorcentajeCuota",
    group: "mora",
    label: "Multa como porcentaje de la cuota",
    help:
      "La otra forma de cobrar la mora: un porcentaje de la cuota. Deje en cero la " +
      "que no use, para que la familia sepa cuál aplica.",
    kind: "percent",
    unit: "%",
    defaultValue: 0,
  },
  {
    id: "diasDeGracia",
    group: "mora",
    label: "Días de gracia",
    help: "Días que pasan después del vencimiento antes de cobrar la mora.",
    kind: "integer",
    unit: "días",
    defaultValue: 3,
    min: 0,
  },

  // --- Préstamos ---------------------------------------------------------
  {
    id: "prestamosHabilitados",
    group: "prestamos",
    label: "¿El reglamento permite préstamos?",
    help: "Si está apagado, el fondo solo se reparte en turnos y no se presta.",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "limitePrestamo",
    group: "prestamos",
    label: "Límite del préstamo",
    help:
      "Hasta cuánto puede pedir un socio: hasta su ahorro, hasta el doble, o un " +
      "monto fijo que apruebe la asamblea.",
    kind: "select",
    options: [
      { value: "ahorro", label: "Hasta el ahorro" },
      { value: "doble_ahorro", label: "Hasta el doble del ahorro" },
      { value: "monto_fijo", label: "Un monto fijo" },
    ],
    defaultValue: "ahorro",
  },
  {
    id: "limiteFijo",
    group: "prestamos",
    label: "Monto fijo del límite",
    help:
      "Solo aplica cuando el límite es un monto fijo, en pesos. Déjelo en cero " +
      "cuando no aplique.",
    kind: "amount",
    unit: "COP",
    defaultValue: 0,
  },
  {
    id: "tasaInteresMensual",
    group: "prestamos",
    label: "Tasa de interés mensual",
    help:
      "La tasa que cobra la natillera por un préstamo. La usura la certifica la " +
      "Superfinanciera cada mes y esta app no la conoce: se compara contra la que " +
      "escriba abajo.",
    kind: "percent",
    unit: "%",
    defaultValue: 0,
  },
  {
    id: "tasaUsuraReferencia",
    group: "prestamos",
    label: "Tasa de usura vigente que declara el grupo",
    help:
      "Escríbala usted: cambia cada mes y la app no la conoce. Con este número el " +
      "reglamento le avisa si la tasa de interés se pasa.",
    kind: "percent",
    unit: "%",
    defaultValue: 0,
  },
  {
    id: "prestamosAExternosConFiador",
    group: "prestamos",
    label: "¿Se presta a externos con fiador?",
    help: "Un préstamo a alguien que no es socio, siempre con un socio que responda.",
    kind: "boolean",
    defaultValue: false,
  },
  {
    id: "plazoMeses",
    group: "prestamos",
    label: "Plazo máximo",
    help: "Meses que tiene un socio para pagar un préstamo, contados desde que lo recibe.",
    kind: "integer",
    unit: "meses",
    defaultValue: 6,
    min: 1,
  },

  // --- Cierre ------------------------------------------------------------
  {
    id: "fechaInicio",
    group: "cierre",
    label: "Inicio del ciclo",
    help: "Primer día de la natillera, en formato AAAA-MM-DD (por ejemplo 2026-02-01).",
    kind: "date",
    defaultValue: "2026-02-01",
  },
  {
    id: "fechaCierre",
    group: "cierre",
    label: "Fecha de liquidación",
    help:
      "El día del cierre y reparto del pozo, en formato AAAA-MM-DD. Después de esa " +
      "fecha cada socio queda con su paz y salvo.",
    kind: "date",
    defaultValue: "2026-12-15",
  },
  {
    id: "repartoUtilidades",
    group: "cierre",
    label: "Reparto de utilidades",
    help:
      "Cómo se reparte lo que sobra al cerrar: por partes iguales entre quienes " +
      "cumplieron, o en proporción a lo que cada uno ahorró.",
    kind: "select",
    options: [
      { value: "equitativo", label: "Equitativo entre los que cumplieron" },
      { value: "proporcional_ahorro", label: "Proporcional al ahorro" },
    ],
    defaultValue: "equitativo",
  },
  {
    id: "permiteRetiroAnticipado",
    group: "cierre",
    label: "¿Se permite el retiro anticipado?",
    help:
      "Derecho al capital ahorrado, sin utilidades ni intereses, y con paz y salvo " +
      "del deudor si el socio es fiador.",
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
function valueProblem(spec: FieldSpec, raw: unknown): string | null {
  const label = spec.label;
  switch (spec.kind) {
    case "amount": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return `${label}: escriba un monto en pesos, sin decimales.`;
      }
      if (raw < 0) return `${label}: un monto no puede ser negativo.`;
      return null;
    }
    case "percent": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return `${label}: escriba un porcentaje con máximo dos decimales (por ejemplo 2,5).`;
      }
      if (raw < 0 || raw > maxBpsOf(spec)) {
        return `${label}: debe quedar entre 0% y ${formatBps(BigInt(maxBpsOf(spec)))}: más que eso no cabe en el reglamento.`;
      }
      return null;
    }
    case "integer": {
      if (typeof raw !== "number" || !Number.isSafeInteger(raw)) {
        return `${label}: escriba un número entero, sin signos ni decimales.`;
      }
      if (spec.min !== undefined && raw < spec.min) {
        return `${label}: debe ser ${spec.min} o más.`;
      }
      if (spec.max !== undefined && raw > spec.max) {
        return `${label}: debe ser ${spec.max} o menos.`;
      }
      return null;
    }
    case "date": {
      if (typeof raw !== "string" || !isRealDate(raw.trim())) {
        return `${label}: escriba una fecha real en formato AAAA-MM-DD (por ejemplo 2026-02-01).`;
      }
      return null;
    }
    case "select": {
      const options = spec.options ?? [];
      if (typeof raw !== "string" || !options.some((option) => option.value === raw)) {
        const labels = options.map((option) => option.label).join(", ");
        return `${label}: elija una de estas opciones: ${labels}.`;
      }
      return null;
    }
    case "boolean": {
      if (typeof raw !== "boolean") return `${label}: responda sí o no.`;
      return null;
    }
    case "text": {
      if (typeof raw !== "string" || raw.trim() === "") {
        return `${label}: no puede quedar vacío.`;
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
export function validateReglamento(values: Reglamento): ValidationResult {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];

  for (const spec of REGLAMENTO_FIELDS as readonly FieldSpec[]) {
    const id = spec.id as FieldId;
    const stored: unknown = (values as Record<string, unknown>)[id];
    if (stored === undefined) {
      errors.push(error(id, `${spec.label}: falta el valor.`));
      continue;
    }    const problem = valueProblem(spec, stored);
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
      error("cuota", "La cuota debe ser mayor que cero: es la base de todo el pozo."),
    );
  }
  if (Number.isSafeInteger(socios) && socios > 0 && socios < 3) {
    errors.push(
      error("socios", "La natillera necesita al menos 3 socios: con menos no hay turnos que repartir."),
    );
  }

  // --- warnings: legal and prudential, never blocking ---------------------
  if (socios > 20) {
    warnings.push(
      warning(
        "socios",
        "Más de 20 socios: el reglamento habla de captación masiva. Si el grupo se " +
          "abre a desconocidos, conviene revisarlo con un contador o un abogado.",
      ),
    );
  }
  if (textOf(values, "modalidad") === "ahorro_devolucion") {
    warnings.push(
      warning(
        "modalidad",
        "La modalidad de ahorro con devolución no está en la cadena: hoy la cadena " +
          "solo hace natillera rotativa. El reglamento queda como libro contable.",
      ),
    );
  }
  if (flagOf(values, "recaudoExtraPublico")) {
    warnings.push(
      warning(
        "recaudoExtraPublico",
        "Una rifa o bingo abierto al público puede requerir permiso de Coljuegos. " +
          "Registre ese recaudo aparte de las cuotas.",
      ),
    );
  }
  if (multaPorDia > 0 && cuota > 0 && multaPorDia > cuota) {
    warnings.push(
      warning(
        "multaPorDia",
        "La mora por día cuesta más que la cuota: confirme que la asamblea lo aprobó.",
      ),
    );
  }
  if (multaPorDia > 0 && multaPorcentajeCuota > 0) {
    warnings.push(
      warning(
        "multaPorcentajeCuota",
        "El reglamento multa por día o como porcentaje de la cuota, no las dos: " +
          "confirme cuál aplica y deje la otra en cero.",
      ),
    );
  }
  if (diasDeGracia > 30) {
    warnings.push(
      warning(
        "diasDeGracia",
        "Más de 30 días de gracia: un socio podría pasar más de un mes sin aportar al pozo.",
      ),
    );
  }
  if (tasa > 0 && usura === 0) {
    warnings.push(
      warning(
        "tasaUsuraReferencia",
        "No ha escrito la tasa de usura vigente. La app no la conoce ni la inventa: " +
          "escríbala para poder avisarle si la tasa de interés se pasa.",
      ),
    );
  }
  if (usura > 0 && tasa > usura) {
    warnings.push(
      warning(
        "tasaInteresMensual",
        `La tasa mensual (${formatBps(BigInt(tasa))}) supera la usura que usted declaró ` +
          `(${formatBps(BigInt(usura))}). La usura la certifica la Superfinanciera cada ` +
          "mes: confírmela antes de prestar.",
      ),
    );
  }
  if (isRealDate(inicio) && isRealDate(cierre) && cierre < inicio) {
    warnings.push(
      warning(
        "fechaCierre",
        "La fecha de liquidación es anterior al inicio de la natillera: el pozo quedaría " +
          "cerrado antes de empezar.",
      ),
    );
  }

  return { errors, warnings, ok: errors.length === 0 };
}

/** The sentence to show for one value, in the field's own unit. */
export function formatFieldValue(id: FieldId, value: ReglamentoValue): string {
  const spec = fieldSpec(id);
  switch (spec.kind) {
    case "amount":
      return typeof value === "number" ? formatAda(BigInt(value)) : String(value);
    case "percent":
      return typeof value === "number" ? formatBps(BigInt(value)) : String(value);
    case "boolean":
      return value === true ? "Sí" : "No";
    case "select": {
      const option = spec.options?.find((candidate) => candidate.value === value);
      return option?.label ?? String(value);
    }
    default:
      return spec.unit === undefined ? String(value) : `${String(value)} ${spec.unit}`;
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
    throw new Error(
      "Este navegador no expone localStorage: el reglamento no se puede guardar aquí.",
    );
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
): LoadResult {
  let raw: string | null = null;
  try {
    raw = storage.getItem(storageKey(seed)) ?? storage.getItem(STORAGE_KEY);
  } catch (storageError) {
    return {
      reglamento: defaultReglamento(),
      problem: `No pude leer el reglamento guardado: ${errorMessage(storageError)}`,
      restored: false,
    };
  }
  if (raw === null) return { reglamento: defaultReglamento(), problem: null, restored: false };
  try {
    const parsed = parseReglamento(raw);
    const rejected =
      parsed.rejected.length === 0
        ? ""
        : ` Se ignoraron ${parsed.rejected.length} valor(es) inválido(s): ` +
          parsed.rejected.map((entry) => entry.fieldId).join(", ") + ".";
    return {
      reglamento: parsed.reglamento,
      problem: rejected === "" ? null : rejected.trim(),
      restored: true,
    };
  } catch (parseError) {
    return {
      reglamento: defaultReglamento(),
      problem:
        "No pude leer el reglamento guardado en este navegador y usé los valores por " +
        `defecto: ${errorMessage(parseError)}`,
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
export function parseReglamento(text: string): ParseResult {
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    throw new Error(
      "El archivo importado no es JSON válido: revisa que sea el archivo que exportó " +
        "la app, sin cortarlo ni pegarlo a medias.",
    );
  }
  if (!isRecord(document)) {
    throw new Error(
      "El archivo importado no es un reglamento: debe ser un objeto JSON con la clave " +
        '"reglamento".',
    );
  }
  if (document.format !== undefined && document.format !== FORMAT) {
    const found = typeof document.format === "string" ? document.format : typeof document.format;
    throw new Error(
      `El formato del archivo es "${found}", no "${FORMAT}". Importa un reglamento ` +
        "exportado por esta app.",
    );
  }
  if (document.version !== undefined && document.version !== FORMAT_VERSION) {
    throw new Error(
      `La versión del archivo es ${jsonText(document.version)} y esta app lee la ` +
        `${FORMAT_VERSION}.`,
    );
  }
  const body = document.reglamento;
  if (!isRecord(body)) {
    throw new Error(
      'El archivo no trae el reglamento: falta la clave "reglamento" con los parámetros.',
    );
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
    const problem = valueProblem(spec, raw);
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
      reason: `"${key}" no es un parámetro del reglamento; se ignoró.`,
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
