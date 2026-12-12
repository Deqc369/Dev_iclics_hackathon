// The roster, captured in bulk.
//
// In the real world the family already has the list: a WhatsApp message, an
// Excel sheet, a photo somebody retyped. Making them retype it one name at a
// time is where a natillera app loses them. So this module takes the paste,
// splits it the way a spreadsheet or a chat exports it, and reports a problem
// per line — with the line number, so the fix is one glance away. Nothing is
// dropped silently and nothing is corrected behind the user's back.

/** One captured person. Cédula and phone are optional, the name is not. */
export type Member = {
  readonly name: string;
  readonly cedula: string;
  readonly phone: string;
};

/** One line of the paste, what was read from it, and what is wrong with it. */
export type MemberRow = {
  /** 1-based line number in the pasted text, so the problem points at it. */
  readonly line: number;
  readonly raw: string;
  readonly name: string;
  readonly cedula: string;
  readonly phone: string;
  /** The sentence to show, or `null` when the row can be saved. */
  readonly problem: string | null;
};

const NAME_MAX = 80;
const CEDULA_DIGITS = /^\d{5,15}$/;
const PHONE_DIGITS = /^\d{7,15}$/;
const HEADER_NAME = /^nombre$/i;

/** Lowercase, without accents, single-spaced: what "the same person" means here. */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** Cédulas and phones arrive with dots, spaces and dashes; keep the digits. */
function digitsOf(text: string): string {
  return text.replace(/[\s.\-()+]/g, "");
}

/**
 * One row against the rules of a roster. `others` are the people already on the
 * list, because a repeated name cannot be told apart in the turn order.
 */
export function validateMember(
  row: { readonly name: string; readonly cedula: string; readonly phone: string },
  others: readonly { readonly name: string }[],
): string | null {
  const name = row.name.trim();
  if (name === "") {
    return "Falta el nombre: es lo único obligatorio de cada socio.";
  }
  if (name.length > NAME_MAX) {
    return `El nombre ocupa ${name.length} caracteres y el máximo es ${NAME_MAX}: escriba el nombre como lo llama la familia.`;
  }
  if (row.cedula.trim() !== "" && !CEDULA_DIGITS.test(digitsOf(row.cedula))) {
    return `La cédula de ${name} debe ser solo números, entre 5 y 15 dígitos (puede dejarla vacía).`;
  }
  if (row.phone.trim() !== "" && !PHONE_DIGITS.test(digitsOf(row.phone))) {
    return `El teléfono de ${name} debe tener entre 7 y 15 dígitos; puede dejarlo vacío.`;
  }
  const normalized = normalizeName(name);
  const repeated = others.some((other) => normalizeName(other.name) === normalized);
  if (repeated) {
    return `Ya hay un socio llamado ${name}: un nombre repetido no se distingue a la hora del turno.`;
  }
  return null;
}

function stripQuotes(cell: string): string {
  return cell.replace(/^"(.*)"$/, "$1").trim();
}

/**
 * The cells of one pasted line. A tab wins (that is what Excel and Sheets put
 * between columns), then `;` (the `;`-separated paste some locales produce),
 * then `,` — the shape the placeholder suggests.
 */
function cellsOf(raw: string): string[] {
  if (raw.includes("\t")) return raw.split("\t").map(stripQuotes);
  if (raw.includes(";")) return raw.split(";").map(stripQuotes);
  return raw.split(",").map(stripQuotes);
}

/**
 * A paste → one row per line, in the order it was pasted.
 *
 * Blank lines are skipped (they carry no person), header lines such as
 * `Nombre, cédula, teléfono` are skipped (they carry no person either), and every
 * other line becomes a row with either a clean set of fields or the sentence
 * that explains what to fix.
 */
export function parseMembers(text: string): MemberRow[] {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const rows: MemberRow[] = [];
  const accepted: Member[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    if (raw.trim() === "") continue;
    const cells = cellsOf(raw);
    const name = cells[0] ?? "";
    if (HEADER_NAME.test(name.trim())) continue;

    const cedula = cells[1] ?? "";
    const phone = cells[2] ?? "";
    let problem = validateMember({ name, cedula, phone }, accepted);
    if (problem === null && cells.length > 3) {
      problem =
        "Sobran columnas: use Nombre, cédula, teléfono — en ese orden y separados por coma, " +
        "punto y coma o tabulación.";
    }
    rows.push({ line: index + 1, raw, name: name.trim(), cedula, phone, problem });
    if (problem === null) accepted.push({ name: name.trim(), cedula, phone });
  }
  return rows;
}

/** The rows that can be saved, in the unit the roster is stored in. */
export function acceptedMembers(rows: readonly MemberRow[]): Member[] {
  return rows
    .filter((row) => row.problem === null)
    .map((row) => ({ name: row.name, cedula: row.cedula, phone: row.phone }));
}

// --- Persistence ---------------------------------------------------------

const STORAGE_KEY = "natillera.socios.v1";

/** The browser storage surface this module needs (tests pass a fake). */
export type MemberStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
};

/** One roster per natillera, keyed by its seed UTxO; one when there is no seed. */
export function membersStorageKey(seed: string | null | undefined): string {
  const trimmed = (seed ?? "").trim();
  return trimmed === "" ? STORAGE_KEY : `${STORAGE_KEY}:${trimmed}`;
}

function defaultStorage(): MemberStorage | null {
  const store = (globalThis as { localStorage?: MemberStorage }).localStorage;
  return store ?? null;
}

/** Read the roster; a corrupt document is an empty roster, never a crash. */
export function loadMembers(
  seed?: string | null,
  storage: MemberStorage | null = defaultStorage(),
): Member[] {
  if (storage === null) return [];
  let raw: string | null = null;
  try {
    raw = storage.getItem(membersStorageKey(seed));
  } catch {
    return [];
  }
  if (raw === null) return [];
  let document: unknown;
  try {
    document = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(document)) return [];
  const members: Member[] = [];
  for (const entry of document) {
    const candidate =
      typeof entry === "string"
        ? { name: entry, cedula: "", phone: "" }
        : typeof entry === "object" && entry !== null
          ? {
              name: String((entry as Record<string, unknown>).name ?? ""),
              cedula: String((entry as Record<string, unknown>).cedula ?? ""),
              phone: String((entry as Record<string, unknown>).phone ?? ""),
            }
          : { name: "", cedula: "", phone: "" };
    if (validateMember(candidate, members) !== null) continue;
    members.push({ name: candidate.name.trim(), cedula: candidate.cedula, phone: candidate.phone });
  }
  return members;
}

/** Store the roster; a browser without storage keeps it for this visit only. */
export function saveMembers(
  seed: string | null | undefined,
  members: readonly Member[],
  storage: MemberStorage | null = defaultStorage(),
): void {
  if (storage === null) return;
  try {
    storage.setItem(membersStorageKey(seed), JSON.stringify(members));
  } catch {
    // Same as above: the draft survives in memory for this visit.
  }
}
