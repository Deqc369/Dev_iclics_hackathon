#!/usr/bin/env node
/**
 * build-pitch.mjs — one source of truth, two decks.
 *
 *   docs/pitch.html        the English deck, hand-written, source of layout + keys
 *   docs/pitch.i18n.json   Spanish string for every key present in the English deck
 *   docs/pitch.es.html     generated: same layout, same CSS, Spanish strings
 *   docs/pitch.pdf         printed from docs/pitch.html
 *   docs/pitch.es.pdf      printed from docs/pitch.es.html
 *
 * Adding a string: put it in docs/pitch.html inside an element carrying
 * `data-i18n="<slide>.<name>"`, then add that key to `strings` in
 * docs/pitch.i18n.json. A key without a Spanish string fails this build.
 *
 * Usage: node tools/build-pitch.mjs [--html-only]
 */
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC_HTML = path.join(root, 'docs', 'pitch.html');
const DICT = path.join(root, 'docs', 'pitch.i18n.json');
const OUT_HTML = path.join(root, 'docs', 'pitch.es.html');
const SRC_PDF = path.join(root, 'docs', 'pitch.pdf');
const OUT_PDF = path.join(root, 'docs', 'pitch.es.pdf');
const HTML_ONLY = process.argv.includes('--html-only');

const rel = (p) => path.relative(root, p).split(path.sep).join('/');
const die = (msg) => {
  console.error(msg);
  process.exit(1);
};

// ---------------------------------------------------------------- read inputs

if (!existsSync(SRC_HTML)) die(`build-pitch: missing source deck ${rel(SRC_HTML)}`);
if (!existsSync(DICT)) die(`build-pitch: missing dictionary ${rel(DICT)}`);

const sourceHtml = readFileSync(SRC_HTML, 'utf8');
const dict = JSON.parse(readFileSync(DICT, 'utf8'));
const strings = dict.strings ?? {};
if (typeof strings !== 'object' || Array.isArray(strings)) {
  die(`build-pitch: ${rel(DICT)} must contain a "strings" object`);
}

// ------------------------------------------------------- locate keyed elements

const OPEN_TAG = /<([a-zA-Z][\w:-]*)([^<>]*?)data-i18n="([^"]+)"([^<>]*?)>/g;
const SECTION = /<section class="slide\b/g;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** Index of the slide (1-based) that contains offset `at`. */
function slideOf(at) {
  let count = 0;
  SECTION.lastIndex = 0;
  for (let m; (m = SECTION.exec(sourceHtml)); ) {
    if (m.index > at) break;
    count += 1;
  }
  return count;
}

/** Offset of the closing tag that matches an opening <tag> whose content starts at `from`. */
function closeOf(tag, from) {
  if (VOID.has(tag.toLowerCase())) return from; // no content to replace
  const re = new RegExp(`<(/?)${tag}(?=[\\s/>])[^<>]*>`, 'gi');
  re.lastIndex = from;
  let depth = 0;
  for (let m; (m = re.exec(sourceHtml)); ) {
    if (m[1] === '/') {
      if (depth === 0) return m.index;
      depth -= 1;
    } else if (!m[0].endsWith('/>')) {
      depth += 1;
    }
  }
  return -1;
}

const edits = [];
const foundKeys = [];
for (let m; (m = OPEN_TAG.exec(sourceHtml)); ) {
  const tag = m[1];
  const key = m[3];
  const contentStart = m.index + m[0].length;
  const contentEnd = closeOf(tag, contentStart);
  if (contentEnd < 0) {
    die(`build-pitch: unbalanced <${tag}> for key "${key}" (slide ${slideOf(m.index) || 'none'}) in ${rel(SRC_HTML)}`);
  }
  edits.push({ key, tag, start: contentStart, end: contentEnd, slide: slideOf(m.index) });
  foundKeys.push(key);
}

if (edits.length === 0) die(`build-pitch: no data-i18n keys found in ${rel(SRC_HTML)}`);

// ------------------------------------------------------------- check the keys

const missing = [...new Set(foundKeys)].filter((k) => !Object.hasOwn(strings, k));
if (missing.length > 0) {
  const lines = missing.map((key) => {
    const slide = edits.find((e) => e.key === key).slide;
    return `  key "${key}" (slide ${slide}) is in ${rel(SRC_HTML)} but has no Spanish string in ${rel(DICT)}`;
  });
  die(
    [
      `build-pitch: FAILED — ${missing.length} key(s) missing from the Spanish dictionary.`,
      ...lines,
      'No file was written. Add the missing entries to "strings" in docs/pitch.i18n.json.',
    ].join('\n'),
  );
}

const unused = Object.keys(strings).filter((k) => !foundKeys.includes(k));
if (unused.length > 0) {
  console.warn(`build-pitch: warning — ${unused.length} key(s) in ${rel(DICT)} are not used by ${rel(SRC_HTML)}: ${unused.join(', ')}`);
}

// ------------------------------------------------------------- build the deck

let out = sourceHtml;
for (const edit of edits.sort((a, b) => b.start - a.start)) {
  out = out.slice(0, edit.start) + strings[edit.key] + out.slice(edit.end);
}

const eol = sourceHtml.includes('\r\n') ? '\r\n' : '\n';
const header =
  [
    '<!-- GENERATED FILE — do not edit by hand.',
    `     Source: ${rel(SRC_HTML)} + ${rel(DICT)}`,
    '     Rebuild: node tools/build-pitch.mjs -->',
  ].join(eol) + eol;
const DOCTYPE = /<!DOCTYPE html>[^\S\r\n]*(\r?\n)?/i;
if (!DOCTYPE.test(sourceHtml)) die(`build-pitch: no <!DOCTYPE html> in ${rel(SRC_HTML)}`);
out = out.replace(DOCTYPE, (m) => m + header);
out = out.replace(/<html lang="[^"]*">/i, '<html lang="es">');

if (!out.includes('GENERATED FILE')) die('build-pitch: could not attach the generated-file header');
if (!out.includes('<html lang="es">')) die('build-pitch: could not set lang="es" on the Spanish deck');

writeFileSync(OUT_HTML, out, 'utf8');

console.log(`build-pitch: ${edits.length} keys translated (${[...new Set(foundKeys)].length} unique, ${dict.locale ?? 'es'})`);
console.log(`  keyed in   ${rel(SRC_HTML)}`);
console.log(`  dictionary ${rel(DICT)}`);
console.log(`  written    ${rel(OUT_HTML)}`);

// ------------------------------------------------------------------ print PDFs

if (HTML_ONLY) {
  console.log('build-pitch: --html-only, PDFs not printed');
  process.exit(0);
}

const chrome = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean).find((p) => existsSync(p));

if (!chrome) {
  console.warn('build-pitch: warning — Chrome not found (set CHROME_PATH); PDFs were not printed');
  console.log(`  kept       ${rel(OUT_HTML)}`);
  process.exit(0);
}

const profile = path.join(tmpdir(), 'pi-chrome-pdf');
mkdirSync(profile, { recursive: true });

for (const [html, pdf] of [[SRC_HTML, SRC_PDF], [OUT_HTML, OUT_PDF]]) {
  rmSync(pdf, { force: true });
  try {
    execFileSync(
      chrome,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-pdf-header-footer',
        `--user-data-dir=${profile}`,
        `--print-to-pdf=${pdf}`,
        pathToFileURL(html).href,
      ],
      { stdio: 'pipe', timeout: 180_000 },
    );
  } catch (err) {
    die(`build-pitch: Chrome failed to print ${rel(html)} → ${rel(pdf)}\n${err.stderr ?? err.message}`);
  }
  if (!existsSync(pdf)) die(`build-pitch: Chrome did not write ${rel(pdf)}`);
  const bytes = statSync(pdf).size;
  console.log(`  printed    ${rel(pdf)} (${(bytes / 1024).toFixed(1)} KiB)`);
}
