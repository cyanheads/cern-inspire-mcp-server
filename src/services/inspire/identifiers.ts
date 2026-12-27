/**
 * @fileoverview Paper and author identifier handling for INSPIRE: the one-to-one
 * normalizations the tool schemas run in their preprocess, the arXiv version
 * strip they share with the literature query rewrite, the paper pattern
 * their refinement checks (kept out of the advertised JSON Schema), the HEPData
 * record numbers a paper input can name instead of a paper, and the
 * classification that routes an identifier to the INSPIRE query form that
 * matches it.
 * @module services/inspire/identifiers
 */

/** How a paper identifier was resolved to an INSPIRE recid. */
export type PaperIdKind = 'recid' | 'arxiv' | 'doi' | 'texkey';

const RECID = /^\d{1,9}$/;
const NEW_ARXIV = /^\d{4}\.\d{4,5}$/;
const OLD_ARXIV = /^[a-z-]+(?:\.[A-Z]{2})?\/\d{7}$/;
/** A DOI; `*` and `?` are refused, since INSPIRE reads them in a `doi:` clause as wildcards. */
const DOI = /^10\.\d{4,9}\/[^\s*?]+$/;
/** An INSPIRE texkey (`Author:YYYYxx` or `Author:YYYYxxx`); spaces, `'`, `+`, and `*` are allowed, never a leading `arXiv ` prefix. */
const TEXKEY = /^(?![Aa][Rr][Xx][Ii][Vv]\s)[^\s":/\\()]+(?: [^\s":/\\()]+)*:\d{4}[a-z]{2,3}$/;

/** A normalized paper identifier: recid, new or old arXiv ID, DOI without `*` or `?`, or INSPIRE texkey. */
export const PAPER_ID_PATTERN =
  /^(?:\d{1,9}|\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}|10\.\d{4,9}\/[^\s*?]+|(?![Aa][Rr][Xx][Ii][Vv]\s)[^\s":/\\()]+(?: [^\s":/\\()]+)*:\d{4}[a-z]{2,3})$/;

/** True when `id` is a normalized arXiv identifier (new or old style). */
const isArxiv = (id: string): boolean => NEW_ARXIV.test(id) || OLD_ARXIV.test(id);

/** True when `id` matches the INSPIRE texkey shape. */
export function isTexkey(id: string): boolean {
  return TEXKEY.test(id);
}

/** Strips optional `texkey:` / `texkey ` prefix and matching outer `"..."` when the inner value is a texkey. */
function unwrapTexkey(id: string): string | undefined {
  const prefixed = /^texkey(?::\s*|\s+)(.+)$/i.exec(id);
  const body = prefixed?.[1] ?? id;
  const unquoted =
    body.length >= 2 && body.startsWith('"') && body.endsWith('"') ? body.slice(1, -1) : body;
  return TEXKEY.test(unquoted) ? unquoted : undefined;
}

/** A whole new- or old-style arXiv ID with a version suffix, in any case (`1207.7214V2`, `HEP-TH/9711200v3`). */
const VERSIONED_ARXIV = /^(\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})v\d+$/i;

/** Unicode dashes (U+2010–U+2015, U+2212) normalized to ASCII `-` only in guarded identifier shapes. */
const UNICODE_DASH = /[\u2010-\u2015\u2212]/g;
const normalizeDashes = (text: string) => text.replace(UNICODE_DASH, '-');
/** An old-style arXiv ID (archive in any case, uppercase subject class if any, optional version). */
const OLD_ARXIV_DASHED = /^[A-Za-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:[vV]\d+)?$/;

function normalizeOldArxivDashes(id: string): string {
  const ascii = normalizeDashes(id);
  return OLD_ARXIV_DASHED.test(ascii) ? ascii : id;
}

function normalizeArxivBody(raw: string): string {
  const unversioned = stripArxivVersion(normalizeOldArxivDashes(raw));
  return unversioned.replace(/^[A-Za-z-]+(?=(?:\.[A-Za-z]{2})?\/\d{7}$)/, (archive) =>
    archive.toLowerCase(),
  );
}

const ARXIV_DOI = /^10\.48550\/arxiv\.(.+)$/i;

/**
 * The normalized arXiv ID carried by an arXiv DataCite DOI (`10.48550/arXiv.<id>`,
 * case-insensitive, past trailing prose punctuation, version suffix stripped),
 * or `undefined` for any other DOI or malformed suffix.
 */
export function arxivIdFromArxivDoi(doi: string): string | undefined {
  const match = ARXIV_DOI.exec(doi.replace(TRAILING_PROSE_PUNCTUATION, ''));
  if (!match?.[1]) return;
  const candidate = normalizeArxivBody(match[1]);
  return classifyPaperId(candidate) === 'arxiv' ? candidate : undefined;
}

/**
 * The arXiv ID without its version suffix (`v2` or `V2`), the rest kept as
 * written; any other string, a prefixed or embedded ID included, unchanged.
 * INSPIRE indexes arXiv IDs without a version, so `1207.7214v2` matches nothing.
 */
export function stripArxivVersion(id: string): string {
  return id.replace(VERSIONED_ARXIV, '$1');
}

/** A numbered hepdata.net record page, scheme optional; the `ins<recid>` form is a paper and is mapped instead. */
const HEPDATA_RECORD_URL = /^(?:https?:\/\/)?(?:www\.)?hepdata\.net\/record\/(\d+)\/?(?:[?#].*)?$/i;
/** A HEPData record DOI, or one of its version (`.vK`) or table (`.vK/tJ`) DOIs. */
const HEPDATA_DOI = /^10\.17182\/hepdata\.(\d+)(?:\.v\d+(?:\/t\d+)?)?$/i;
/** Prose punctuation after a DOI (`.`, `,`, `;`, `:`, `)`, `]`), which INSPIRE's `doi:` match passes over. */
const TRAILING_PROSE_PUNCTUATION = /[.,;:)\]]+$/;

/**
 * The HEPData record number a numbered hepdata.net record URL or a HEPData DOI
 * names, without leading zeros; `undefined` for anything else. A DOI is read past
 * trailing prose punctuation, as the paper resolve reads it. Such an identifier
 * names the data, not a paper, so the paper input routes it to the HEPData search
 * rather than reading the number as a recid.
 */
export function hepdataRecordNumber(id: string): string | undefined {
  const number = (HEPDATA_RECORD_URL.exec(id) ??
    HEPDATA_DOI.exec(id.replace(TRAILING_PROSE_PUNCTUATION, '')))?.[1];
  return number?.replace(/^0+(?=\d)/, '');
}

/**
 * Reduces the accepted spellings of a paper identifier to its bare form: trims,
 * maps arxiv.org (`/abs/`, `/pdf/`, `/html/`, stripping `?query` and `#fragment`),
 * doi.org, inspirehep.net literature, and hepdata.net `record/ins<recid>` URLs to
 * the identifier they carry (a numbered `record/<n>` URL names a HEPData record,
 * not a paper, and is not mapped), strips `arXiv:` / `doi:` / `texkey:` prefixes
 * (and any space after them), spaced `arXiv <id>` / `texkey <key>` and matching
 * outer `"..."` when the remainder has that shape (leaving a leading `'` as in
 * `'tHooft:1973jz` intact), and HEPData's `ins` prefix, normalizes Unicode dashes
 * in old-style arXiv IDs, drops an arXiv version suffix in either case
 * (`stripArxivVersion`), and lower-cases an old-style arXiv archive
 * (`HEP-TH/9711200` → `hep-th/9711200`, the subject class of `math.AG/0601001`
 * kept as written). Every mapping is one-to-one; anything else passes through
 * for the pattern refinement to reject.
 */
export function normalizePaperId(raw: string): string {
  const id = raw.trim();
  const arxivUrl =
    /^https?:\/\/(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/([^?#]+?)(?:\.pdf)?\/?(?:[?#].*)?$/i.exec(
      id,
    );
  if (arxivUrl?.[1]) {
    const candidate = normalizeArxivBody(arxivUrl[1]);
    return isArxiv(candidate) ? candidate : id;
  }
  const arxivPrefixed = /^arxiv(?::\s*|\s+)(.+)$/i.exec(id);
  if (arxivPrefixed?.[1]) {
    const candidate = normalizeArxivBody(arxivPrefixed[1]);
    return isArxiv(candidate) ? candidate : id;
  }
  const doiStripped = id.replace(/^doi:\s*/i, '').replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '');
  if (doiStripped !== id) {
    return DOI.test(doiStripped) ? doiStripped : id;
  }
  const inspireUrl =
    /^https?:\/\/(?:www\.)?inspirehep\.net\/(?:api\/)?literature\/(\d+)\/?(?:[?#].*)?$/i.exec(id);
  if (inspireUrl?.[1]) return inspireUrl[1];
  const hepdataUrl = /^https?:\/\/(?:www\.)?hepdata\.net\/record\/ins(\d+)\/?(?:[?#].*)?$/i.exec(
    id,
  );
  if (hepdataUrl?.[1]) return hepdataUrl[1];
  const insPrefixed = /^ins(\d+)$/i.exec(id);
  if (insPrefixed?.[1]) return insPrefixed[1];
  const texkey = unwrapTexkey(id);
  if (texkey !== undefined) return texkey;
  return normalizeArxivBody(id);
}

/** Classifies a normalized paper identifier; `undefined` when it matches no form. */
export function classifyPaperId(id: string): PaperIdKind | undefined {
  if (RECID.test(id)) return 'recid';
  if (isArxiv(id)) return 'arxiv';
  if (DOI.test(id)) return 'doi';
  if (TEXKEY.test(id)) return 'texkey';
  return;
}

/**
 * The form an arXiv ID, DOI, or texkey is compared in when checking that a record
 * carries the identifier asked for: arXiv IDs and DOIs are lower-cased, an
 * old-style arXiv subject class is dropped (`math.AG/0601001` is `math/0601001`,
 * the class is not part of the ID), and a DOI's trailing prose punctuation is
 * dropped (`.`, `,`, `;`, `:`, `)`, `]`), which INSPIRE's `doi:` match also
 * passes over. Texkeys are case-sensitive in INSPIRE and stay verbatim.
 */
export function paperIdKey(kind: Exclude<PaperIdKind, 'recid'>, id: string): string {
  if (kind === 'texkey') return id;
  const lower = id.toLowerCase();
  return kind === 'arxiv'
    ? lower.replace(/^([a-z-]+)\.[a-z]{2}(?=\/)/, '$1')
    : lower.replace(TRAILING_PROSE_PUNCTUATION, '');
}

/** How an author query was routed: one of the identifier forms, or a free-text name. */
export type AuthorMatch = 'orcid' | 'inspire_id' | 'bai' | 'recid' | 'name';

const ORCID = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;
const INSPIRE_ID = /^INSPIRE-\d{8}$/;
const BAI = /^[A-Za-z][A-Za-z'-]*(?:\.[A-Za-z'-]+)*\.\d+$/;

/**
 * Normalizes an author identifier: trims, reduces an orcid.org URL to the bare iD,
 * normalizes Unicode dashes (U+2010–U+2015, U+2212) only when the result is an
 * ORCID or INSPIRE ID, upper-cases an ORCID checksum `x`, and upper-cases an
 * `inspire-` prefix. Names and BAIs are left as written.
 */
export function normalizeAuthorId(raw: string): string {
  const id = raw.trim().replace(/^https?:\/\/(?:www\.)?orcid\.org\/(\S+?)\/?$/i, '$1');
  const ascii = normalizeDashes(id);
  if (/^\d{4}-\d{4}-\d{4}-\d{3}[\dXx]$/.test(ascii)) {
    return ascii.endsWith('x') ? `${ascii.slice(0, -1)}X` : ascii;
  }
  if (/^inspire-\d{8}$/i.test(ascii)) {
    return `INSPIRE-${ascii.slice(8)}`;
  }
  return id;
}

/** An author query routed to the INSPIRE `/authors` query string that matches it. */
export interface AuthorRoute {
  matchedAs: AuthorMatch;
  /** The `q` value sent to `/api/authors`. */
  q: string;
}

/**
 * Routes a normalized author query, first match wins: ORCID, INSPIRE ID, and BAI
 * → `ids.value:<id>` (exact, case-sensitive); a recid → `control_number:<n>`;
 * anything else is a free-text name sent as written.
 */
export function routeAuthorQuery(query: string): AuthorRoute {
  if (ORCID.test(query)) return { matchedAs: 'orcid', q: `ids.value:${query}` };
  if (INSPIRE_ID.test(query)) return { matchedAs: 'inspire_id', q: `ids.value:${query}` };
  if (BAI.test(query)) return { matchedAs: 'bai', q: `ids.value:${query}` };
  const recid = controlNumber(query);
  if (recid) return { matchedAs: 'recid', q: `control_number:${recid}` };
  return { matchedAs: 'name', q: query };
}

/** True when a search query is a recid: one to nine digits, nothing else. */
export function isRecid(query: string): boolean {
  return RECID.test(query);
}

/** The exact-name field an institution or experiment search matches case-sensitively. */
export type ExactNameField = 'legacy_ICN' | 'legacy_name';

/** One parsed entry from a multi-entry exact-name or recid `OR` query. */
export type ExactListEntry =
  | { clause: string; kind: 'name'; value: string }
  | { clause: string; kind: 'recid'; value: string };

/** The result of preparing an institution or experiment search query for INSPIRE. */
export type PreparedEntityQuery =
  | { kind: 'recid'; q: string }
  | { entries: ExactListEntry[]; kind: 'exact_list'; q: string }
  | { foldedQuery: string; kind: 'folded'; q: string }
  | { kind: 'separated'; q: string }
  | { kind: 'passthrough'; q: string; fallback?: string };

const SPECIAL_LATIN = new Map<string, string>([
  ['ø', 'o'],
  ['Ø', 'O'],
  ['ł', 'l'],
  ['Ł', 'L'],
  ['đ', 'd'],
  ['Đ', 'D'],
  ['ß', 'ss'],
  ['ẞ', 'SS'],
  ['æ', 'ae'],
  ['Æ', 'AE'],
  ['œ', 'oe'],
  ['Œ', 'OE'],
  ['ı', 'i'],
  ['ð', 'd'],
  ['Ð', 'D'],
  ['þ', 'th'],
  ['Þ', 'TH'],
]);

const COMBINING_MARKS = /\p{M}+/gu;
/**
 * Latin letters that can change under folding (ASCII letters followed by combining
 * marks, or non-ASCII Latin letters with any trailing combining marks) plus curly
 * single quotes `‘`/`’`. Plain ASCII letters and every non-Latin script are skipped.
 */
const FOLDABLE_LATIN = /[A-Za-z]\p{M}+|(?:(?![A-Za-z])\p{Script=Latin})\p{M}*|[\u2018\u2019]/gu;
const CONTROL_NUMBER = /^control_number\s*:\s*(?:"(\d{1,9})"|(\d{1,9}))$/;

/** Numeric equivalents of an exact record lookup in the non-literature collections. */
export function controlNumber(query: string): string | undefined {
  const match = CONTROL_NUMBER.exec(query);
  const digits = isRecid(query) ? query : (match?.[1] ?? match?.[2]);
  return digits?.replace(/^0+(?=\d)/, '');
}

/**
 * Folds Latin diacritics, special Latin letters (`ø/Ø`, `ł/Ł`, `đ/Đ`, `ß/ẞ`,
 * `æ/Æ`, `œ/Œ`, `ı`, `ð/Ð`, `þ/Þ`), and curly apostrophes (`‘`/`’`) to ASCII
 * while leaving Cyrillic, Greek, CJK, kana, Hangul, and all other non-Latin
 * characters byte-identical.
 */
export function foldLatinAccents(text: string): string {
  return text.replace(FOLDABLE_LATIN, (span) => {
    if (span === '\u2018' || span === '\u2019') return "'";
    const stripped = span.normalize('NFD').replace(COMBINING_MARKS, '');
    return SPECIAL_LATIN.get(stripped) ?? stripped;
  });
}

function hasBalancedParens(text: string): boolean {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      if (depth === 0) return false;
      depth--;
    }
  }
  return depth === 0;
}

/**
 * Linear-time scan splitting `query` on whitespace-delimited case-insensitive `or`
 * outside double quotes (honoring `\"` and `\\`). Returns `undefined` when there
 * is an unclosed double quote or no `or` separator outside quotes.
 */
function splitOnOrOutsideQuotes(query: string): string[] | undefined {
  const parts: string[] = [];
  let inQuote = false;
  let partStart = 0;
  for (let i = 0; i < query.length; i++) {
    const ch = query[i];
    if (inQuote) {
      if (ch === '\\') i++;
      else if (ch === '"') inQuote = false;
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      continue;
    }
    if (
      (ch === 'o' || ch === 'O') &&
      (query[i + 1] === 'r' || query[i + 1] === 'R') &&
      (i === 0 || /\s/.test(query.charAt(i - 1))) &&
      (i + 2 === query.length || /\s/.test(query.charAt(i + 2)))
    ) {
      parts.push(query.slice(partStart, i).trim());
      partStart = i + 2;
      i++;
    }
  }
  if (inQuote || parts.length === 0) return undefined;
  parts.push(query.slice(partStart).trim());
  return parts;
}

function parseExactClause(member: string, exactField: ExactNameField): ExactListEntry | undefined {
  const canonical = controlNumber(member);
  if (canonical) {
    return { kind: 'recid', value: canonical, clause: `control_number:${canonical}` };
  }
  const prefix = `${exactField}:"`;
  if (!member.startsWith(prefix) || !member.endsWith('"') || member.length <= prefix.length + 1) {
    return undefined;
  }
  let value = '';
  for (let i = prefix.length; i < member.length - 1; i++) {
    const ch = member[i];
    if (ch === '\\') {
      if (i + 1 >= member.length - 1) return undefined;
      const next = member[++i];
      value += next === '"' || next === '\\' ? next : `\\${next}`;
    } else if (ch === '"') {
      return undefined;
    } else {
      value += ch;
    }
  }
  if (value.trim().length === 0) return undefined;
  return { kind: 'name', value, clause: member };
}

/**
 * Simple keys in the institution and experiment schemas that could also be read as
 * words before a prose colon. Dotted and underscored selectors are always fields.
 */
const NAME_FIELDS = new Set([
  'accelerator',
  'addresses',
  'collaboration',
  'core',
  'deleted',
  'description',
  'experiment',
  'icn',
  'inactive',
  'institutions',
  'self',
  'urls',
]);

/** Preserve explicit Lucene syntax, especially regex terms, ranges and escaped separators. */
function isPlainName(query: string): boolean {
  return (
    !/["\\]|(?:^|[\s(])(?:\/\S|')/.test(query) &&
    !(query.includes('[') && /\sTO\s/i.test(query)) &&
    hasBalancedParens(query)
  );
}

function separatedName(query: string): string {
  const name = query
    .replace(/[[\]/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const folded = foldLatinAccents(name);
  return name === folded ? name : `(${name}) OR (${folded})`;
}

/** A colon is ambiguous. Search the literal first and consider prose only on a miss. */
function proseFallback(query: string): string | undefined {
  const colon = query.indexOf(':');
  if (colon <= 0 || query.lastIndexOf(':') !== colon || !/\s/.test(query.charAt(colon + 1))) return;
  const label = query.slice(0, colon).split(/\s+/).at(-1);
  if (!label || !/^\p{L}+$/u.test(label) || NAME_FIELDS.has(label.toLowerCase())) return;
  if (!query.slice(colon + 1).trim() || /\b(?:AND|OR|NOT)\b/i.test(query)) return;
  return separatedName(query.replaceAll(':', ' '));
}

/**
 * Prepares a post-quote-normalization institution or experiment query for INSPIRE:
 * 1. A bare recid (`^\d{1,9}$`) → `control_number:N`.
 * 2. A multi-entry `or`-separated list where every member is `${exactField}:"..."`,
 *    `control_number:N`, or a bare recid → bare recids rewritten to `control_number:N`
 *    and members joined with upper-case `OR`, returning parsed entry descriptors.
 * 3. Separate punctuation in plain names before searching for both accent forms.
 * 4. Keep field expressions intact. A possible prose colon gets a fallback on zero hits.
 */
export function prepareNamedSearchQuery(
  query: string,
  exactField: ExactNameField,
): PreparedEntityQuery {
  const recid = controlNumber(query);
  if (recid) {
    return { kind: 'recid', q: `control_number:${recid}` };
  }
  const parts = splitOnOrOutsideQuotes(query);
  if (parts !== undefined) {
    const entries: ExactListEntry[] = [];
    const clauses: string[] = [];
    let depth = 0;
    for (const part of parts) {
      // Parentheses may wrap whole OR lists or individual entries, never part of a name.
      let start = 0;
      let end = part.length;
      while (start < end && (part[start] === '(' || /\s/.test(part.charAt(start)))) {
        if (part[start++] === '(') depth++;
      }
      while (end > start && (part[end - 1] === ')' || /\s/.test(part.charAt(end - 1)))) {
        if (part[--end] === ')') depth--;
      }
      const parsed = parseExactClause(part.slice(start, end), exactField);
      if (!parsed || depth < 0) break;
      entries.push(parsed);
      clauses.push(part.slice(0, start) + parsed.clause + part.slice(end));
    }
    if (entries.length === parts.length && depth === 0) {
      return {
        kind: 'exact_list',
        q: clauses.join(' OR '),
        entries,
      };
    }
  }
  if (isPlainName(query)) {
    if (query.includes(':')) {
      const fallback = proseFallback(query);
      return fallback
        ? { kind: 'passthrough', q: query, fallback }
        : { kind: 'passthrough', q: query };
    }
    // A bracket followed by a group can be link text. Keep its boundaries for the escaped echo.
    if (!query.includes('](') && /[[\]/]/.test(query) && /[\p{L}\p{N}]/u.test(query)) {
      return { kind: 'separated', q: separatedName(query) };
    }
    const folded = foldLatinAccents(query);
    if (folded !== query) {
      return { kind: 'folded', q: `(${query}) OR (${folded})`, foldedQuery: folded };
    }
  }
  return { kind: 'passthrough', q: query };
}

/**
 * Entries from a multi-entry exact-list query that matched no record on the page,
 * compared case-sensitively against returned recids and exact names, deduplicated
 * in input order.
 */
export function findMissingExactEntries(
  entries: readonly ExactListEntry[],
  returnedRecids: ReadonlySet<string>,
  returnedNames: ReadonlySet<string>,
): ExactListEntry[] {
  const seen = new Set<string>();
  const missing: ExactListEntry[] = [];
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.value}`;
    if (seen.has(key)) continue;
    const matched =
      entry.kind === 'recid' ? returnedRecids.has(entry.value) : returnedNames.has(entry.value);
    if (!matched) {
      seen.add(key);
      missing.push(entry);
    }
  }
  return missing;
}

/** True when the text carries an ORCID-shaped token (literature queries never match one). */
export function containsOrcid(text: string): boolean {
  return /(?:^|[^\d])\d{4}-\d{4}-\d{4}-\d{3}[\dXx](?![\d])/.test(text);
}
