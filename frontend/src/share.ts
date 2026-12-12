// The rulebook and the roster, in a URL fragment, so one family can send the
// document to another by WhatsApp.
//
// `localStorage` is one browser on one device; the audit found that the document
// never left it. This module serializes the two documents a family agrees on —
// the rulebook and the roster — into `#natillera=<base64url JSON>`, which a link
// carries without a backend and without putting anything in a query string a
// server would log. Loading validates exactly the way the JSON importer does:
// structural problems throw, impossible values are reported per field (and fall
// back to their default) and bad roster rows are reported per line. Nothing is
// dropped silently.
//
// The fragment is not signed and not secret: it is a document, not a credential.

import type { Lang } from "./i18n";
import { translate } from "./i18n";
import {
  parseReglamento,
  type Reglamento,
  type RejectedField,
} from "./reglamento";
import {
  memberKeyHash,
  validateMember,
  type Member,
} from "./members";

/** The fragment marker. Everything after it is our payload. */
export const SHARE_PREFIX = "#natillera=";

const FORMAT = "natillera-share";
const FORMAT_VERSION = 1;

/** One roster row the loader would not accept, with its line and reason. */
export type RejectedRow = { readonly line: number; readonly reason: string };

/** What a share link produced: the documents and everything it rejected. */
export type ShareLoad = {
  readonly reglamento: Reglamento;
  readonly members: Member[];
  readonly rejectedFields: readonly RejectedField[];
  readonly rejectedRows: readonly RejectedRow[];
};

/** UTF-8 text → base64url, without padding and without `+` or `/`. */
function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** base64url → UTF-8 text. Throws a sentence when the fragment is not base64url. */
function fromBase64Url(text: string, lang: Lang): string {
  const padded = text.replace(/-/g, "+").replace(/_/g, "/");
  const padding = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  let binary: string;
  try {
    binary = atob(padded + padding);
  } catch {
    throw new Error(translate(lang, "share.badBase64"));
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  try {
    return new TextDecoder().decode(bytes);
  } catch {
    throw new Error(translate(lang, "share.badBase64"));
  }
}

/** The `#natillera=…` fragment for these two documents. */
export function serializeShare(
  reglamento: Reglamento,
  members: readonly Member[],
): string {
  const document = {
    format: FORMAT,
    version: FORMAT_VERSION,
    reglamento,
    members: members.map((member) => ({
      name: member.name,
      cedula: member.cedula,
      phone: member.phone,
      ...(memberKeyHash(member) === "" ? {} : { keyHash: memberKeyHash(member) }),
    })),
  };
  return `${SHARE_PREFIX}${toBase64Url(JSON.stringify(document))}`;
}

/** A full, shareable URL: the page without its old fragment, plus the payload. */
export function shareUrl(
  href: string,
  reglamento: Reglamento,
  members: readonly Member[],
): string {
  const base = href.split("#")[0] ?? href;
  return `${base}${serializeShare(reglamento, members)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The payload of a pasted link, a bare fragment, or the bare base64url text. */
function payloadOf(text: string): string {
  const trimmed = text.trim();
  const marker = trimmed.indexOf(SHARE_PREFIX);
  if (marker >= 0) return trimmed.slice(marker + SHARE_PREFIX.length);
  return trimmed.startsWith("#") ? "" : trimmed;
}

/**
 * Read a share link. There is no half-accept: a link that is not ours, or whose
 * payload is not our document, throws the sentence that says why. Inside the
 * document, every rejected field and every rejected roster row is reported.
 */
export function parseShare(text: string, lang: Lang = "es"): ShareLoad {
  const payload = payloadOf(text);
  if (payload === "") throw new Error(translate(lang, "share.notShare"));
  const json = fromBase64Url(payload, lang);

  let document: unknown;
  try {
    document = JSON.parse(json);
  } catch {
    throw new Error(translate(lang, "share.badDocument"));
  }
  if (!isRecord(document) || document.format !== FORMAT) {
    throw new Error(translate(lang, "share.badDocument"));
  }
  if (document.version !== FORMAT_VERSION) {
    throw new Error(
      translate(lang, "reglamento.wrongVersion", {
        found: JSON.stringify(document.version),
        expected: FORMAT_VERSION,
      }),
    );
  }

  // The rulebook goes through the same importer as the JSON file: one validation
  // split (error blocks, warning never does) for both entry points.
  const parsed = parseReglamento(
    JSON.stringify({
      format: "natillera-reglamento",
      version: 1,
      reglamento: document.reglamento,
    }),
    lang,
  );

  const members: Member[] = [];
  const rejectedRows: RejectedRow[] = [];
  const rawMembers = Array.isArray(document.members) ? document.members : [];
  rawMembers.forEach((raw, index) => {
    if (!isRecord(raw)) {
      rejectedRows.push({
        line: index + 1,
        reason: translate(lang, "members.problem.name"),
      });
      return;
    }
    const candidate = {
      name: String(raw.name ?? "").trim(),
      cedula: String(raw.cedula ?? ""),
      phone: String(raw.phone ?? ""),
      keyHash: String(raw.keyHash ?? ""),
    };
    const problem = validateMember(candidate, members, lang);
    if (problem !== null) {
      rejectedRows.push({ line: index + 1, reason: problem });
      return;
    }
    const keyHash = memberKeyHash(candidate);
    members.push({
      name: candidate.name,
      cedula: candidate.cedula,
      phone: candidate.phone,
      ...(keyHash === "" ? {} : { keyHash }),
    });
  });

  return {
    reglamento: parsed.reglamento,
    members,
    rejectedFields: parsed.rejected,
    rejectedRows,
  };
}
