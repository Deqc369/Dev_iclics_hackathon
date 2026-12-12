// The roster, captured in bulk.
//
// In the real world the family already has the list: a WhatsApp message, an
// Excel sheet, a photo somebody retyped. Making them retype it one name at a
// time is where a natillera app loses them. So this module takes the paste,
// splits it the way a spreadsheet or a chat exports it, and reports a problem
// per line — with the line number, so the fix is one glance away. Nothing is
// dropped silently and nothing is corrected behind the user's back.

/**
 * One captured person. Cédula and phone are optional, the name is not.
 *
 * `keyHash` is the optional bridge to the chain: a 56-hex payment key hash. A
 * member without one is still a socio del libro (a real person, in the roster
 * and in the turn order the family keeps) but cannot be put in the datum, so
 * they cannot contribute or collect. Absent, not empty, when there is no key,
 * so the old hand-written roster documents keep reading as they did.
 */
export type Member = {
  readonly name: string;
  readonly cedula: string;
  readonly phone: string;
  readonly keyHash?: string;
};

/** One line of the paste, what was read from it, and what is wrong with it. */
export type MemberRow = {
  /** 1-based line number in the pasted text, so the problem points at it. */
  readonly line: number;
  readonly raw: string;
  readonly name: string;
  readonly cedula: string;
  readonly phone: string;
  /** The fourth column, when the line had one. */
  readonly keyHash?: string;
  /** The sentence to show, or `null` when the row can be saved. */
  readonly problem: string | null;
};

const NAME_MAX = 80;
const CEDULA_DIGITS = /^\d{5,15}$/;
const PHONE_DIGITS = /^\d{7,15}$/;
const KEY_HASH = /^[0-9a-f]{56}$/;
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
 * The payment key hash of a member as text: `""` when the person is a socio del
 * libro only. One reading of `keyHash` for the whole app, so "has a key" means
 * the same thing in the parser, the roster and the create form.
 */
export function memberKeyHash(member: { readonly keyHash?: string }): string {
  return (member.keyHash ?? "").trim().toLowerCase();
}

/** The members a natillera can be created from: the ones with a key. */
export function membersWithKeys(members: readonly Member[]): Member[] {
  return members.filter((member) => memberKeyHash(member) !== "");
}

/** How many keys make a natillera: the on-chain minimum, in one place. */
export const MIN_MEMBERS_ON_CHAIN = 3;

/** A member, with the key hash stored only when there is one. */
function memberOf(row: {
  readonly name: string;
  readonly cedula: string;
  readonly phone: string;
  readonly keyHash?: string;
}): Member {
  const keyHash = memberKeyHash(row);
  const member: Member = {
    name: row.name.trim(),
    cedula: row.cedula,
    phone: row.phone,
  };
  return keyHash === "" ? member : { ...member, keyHash };
}

/**
 * One row against the rules of a roster. `others` are the people already on the
 * list, because a repeated name cannot be told apart in the turn order.
 */
export function validateMember(
  row: {
    readonly name: string;
    readonly cedula: string;
    readonly phone: string;
    readonly keyHash?: string;
  },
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
  const keyHash = memberKeyHash(row);
  if (keyHash !== "" && !KEY_HASH.test(keyHash)) {
    return (
      `La llave de ${name} debe ser un key hash de 56 caracteres hexadecimales ` +
      "(28 bytes), sin prefijo. Si todavía no la tiene, deje la cuarta columna vacía: " +
      "queda como socio del libro."
    );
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
    const keyHash = (cells[3] ?? "").trim();
    let problem = validateMember({ name, cedula, phone, keyHash }, accepted);
    if (problem === null && cells.length > 4) {
      problem =
        "Sobran columnas: use Nombre, cédula, teléfono, llave — en ese orden y separados " +
        "por coma, punto y coma o tabulación.";
    }
    rows.push({
      line: index + 1,
      raw,
      name: name.trim(),
      cedula,
      phone,
      ...(keyHash === "" ? {} : { keyHash }),
      problem,
    });
    if (problem === null) accepted.push(memberOf({ name, cedula, phone, keyHash }));
  }
  return rows;
}

/** The rows that can be saved, in the unit the roster is stored in. */
export function acceptedMembers(rows: readonly MemberRow[]): Member[] {
  return rows
    .filter((row) => row.problem === null)
    .map((row) => memberOf(row));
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
        ? { name: entry, cedula: "", phone: "", keyHash: "" }
        : typeof entry === "object" && entry !== null
          ? {
              name: String((entry as Record<string, unknown>).name ?? ""),
              cedula: String((entry as Record<string, unknown>).cedula ?? ""),
              phone: String((entry as Record<string, unknown>).phone ?? ""),
              keyHash: String((entry as Record<string, unknown>).keyHash ?? ""),
            }
          : { name: "", cedula: "", phone: "", keyHash: "" };
    if (validateMember(candidate, members) !== null) continue;
    members.push(memberOf(candidate));
  }
  return members;
}

/**
 * An integer in `[0, upper)`, uniformly, from the browser's own CSPRNG.
 *
 * `crypto.getRandomValues` is the only randomness this app trusts for a turn
 * order: two families must not be able to guess each other's draw, and a
 * `Math.random()` seeded `sort` is the classic way to make that guessable. The
 * rejection loop discards the values that would make a modulo biased.
 */
export function cryptoRandomBelow(upper: number): number {
  if (!Number.isSafeInteger(upper) || upper <= 0) {
    throw new Error(`Cannot draw a number below ${String(upper)}.`);
  }
  if (upper === 1) return 0;
  const webCrypto = (globalThis as { crypto?: Crypto }).crypto;
  if (webCrypto === undefined || typeof webCrypto.getRandomValues !== "function") {
    throw new Error(
      "Este navegador no ofrece crypto.getRandomValues, que es de donde sale el sorteo. " +
        "Actualice el navegador para poder sortear los turnos.",
    );
  }
  const limit = Math.floor(0x1_0000_0000 / upper) * upper;
  const buffer = new Uint32Array(1);
  for (;;) {
    webCrypto.getRandomValues(buffer);
    const value = buffer[0] ?? 0;
    if (value < limit) return value % upper;
  }
}

/**
 * The drawn turn order: a permutation of exactly the members that have a key,
 * in Fisher-Yates. A member with no key cannot be in the on-chain order (the
 * validator reads `members`), so the draw never pretends to place them.
 *
 * `randomBelow` is injectable so the test can pin a draw without weakening the
 * default: the app always passes `crypto.getRandomValues`.
 */
export function drawTurnOrder(
  members: readonly Member[],
  randomBelow: (upper: number) => number = cryptoRandomBelow,
): Member[] {
  const drawn = [...membersWithKeys(members)];
  for (let index = drawn.length - 1; index > 0; index -= 1) {
    const swapWith = randomBelow(index + 1);
    const held = drawn[index] as Member;
    drawn[index] = drawn[swapWith] as Member;
    drawn[swapWith] = held;
  }
  return drawn;
}

/**
 * The roster with the drawn order stored in it: the drawn members first, in the
 * order drawn, then the socios del libro in the order they already had. The
 * roster order *is* the turn order (the create form takes it when no explicit
 * order is pasted), so storing the draw is reordering the roster.
 */
export function applyDrawnOrder(
  members: readonly Member[],
  drawn: readonly Member[],
): Member[] {
  const drawnNames = new Set(drawn.map((member) => member.name));
  const keyless = members.filter(
    (member) => memberKeyHash(member) === "" && !drawnNames.has(member.name),
  );
  return [...drawn, ...keyless];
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
