/** @fileoverview Quote- and regex-aware tokens shared by the literature query rewrites. */

import { isTexkey } from './identifiers.js';

/** A token's source span, and the first colon outside quotes or a regex. */
export interface QueryToken {
  colon: number;
  end: number;
  start: number;
}

/** Date operators already behave as text without a date (D-branes, dE/dx). */
export const DATE_FIELDS = new Set(
  'date d year date-added dadd da date-earliest de date-updated dupd du journal-year jy'.split(' '),
);

/** INSPIRE field aliases, including its space-style operators. */
export const QUERY_FIELDS = new Set(
  (
    'abstract address affiliation affil aff af institution inst affid affiliation-id author au a name ' +
    'author-count authorcount ac cat caption cite c reference citedby citedbyexcludingselfcites citedbyx ' +
    'citedexcludingselfcites cx collaboration cn cnum control_number recid country cc doi bb bull eprint arxiv ' +
    'exact-author exactauthor ea experiment exp fc field-code first-author firstauthor fa fulltext ft irn ' +
    'coden journal j published_in volume vol keyword keywords kw k primarch rawref citation jour-vol-page jvp ' +
    'refersto referstoexcludingselfcites referstox reportnumber report-num report rept rn r subject title ti t ' +
    'texkey cited topcit topcite type-code type tc ty scl ps collection'
  )
    .split(' ')
    .concat([...DATE_FIELDS]),
);

/** Within an unquoted DOI atom, parentheses and quotes are identifier characters. */
export const DOI_PREFIX = /^(?:[a-z._-]+:)*10\.\d{4,9}\//i;
const FIELD_NAME_BEFORE_COLON = /^[a-z_][a-z0-9_.-]*$/i;

/** Quote a literal once for the INSPIRE query grammar. */
export function quoteQueryValue(value: string): string {
  return `"${value.replace(/["\\]/g, '\\$&')}"`;
}

const isBoolOp = (word: string) => word === 'and' || word === 'or' || word === 'not';

/**
 * When `query[index]` is a `'` that opens a valid single-quoted span — at a token
 * start (`index === tokenStart`) or directly after `:`, and closed by the next
 * unescaped `'` (honoring `\` escapes) followed by whitespace, `)`, or end of
 * query — returns the index of that closing `'`. Otherwise returns `-1`, leaving
 * apostrophes in names, titles, and texkeys as ordinary characters.
 *
 * Bails (`-1`) if the candidate span contains an unescaped `"`, opens on a texkey
 * token (e.g. `'tHooft:1973jz`), or crosses an unquoted clause boundary after
 * whitespace (a recognized or valued `field:` selector, or a boolean operator
 * followed by a recognized `QUERY_FIELDS` short operator).
 *
 * Strictly O(n) across a scan: every failed lookahead stops at or before the first
 * unescaped `'`, and every eligible opener is itself unescaped, so failed lookahead
 * spans are pairwise disjoint.
 */
export function singleQuoteEnd(query: string, index: number, tokenStart: number): number {
  if (query[index] !== "'" || (index !== tokenStart && query[index - 1] !== ':')) return -1;
  let wordStart = -1;
  let wordCount = 0;
  let prevWasBool = false;
  let wordColon = -1;

  const finishWord = (end: number): boolean => {
    if (wordStart < 0 || wordStart >= end) return true;
    const raw = query.slice(wordStart, end);
    if (wordCount === 0 && wordColon >= 0 && isTexkey(query.slice(index, end))) {
      return false;
    }
    if (wordCount > 0 && wordColon >= 0) {
      let prefixStart = wordStart;
      while (prefixStart < wordColon && query[prefixStart] === '(') prefixStart++;
      const prefix = query.slice(prefixStart, wordColon);
      if (
        QUERY_FIELDS.has(prefix.toLowerCase()) ||
        (wordColon + 1 < end && FIELD_NAME_BEFORE_COLON.test(prefix))
      ) {
        return false;
      }
    }
    let bareStart = wordStart;
    while (bareStart < end && query[bareStart] === '(') bareStart++;
    const lower = (bareStart === wordStart ? raw : query.slice(bareStart, end)).toLowerCase();
    if (prevWasBool && QUERY_FIELDS.has(lower)) return false;
    prevWasBool = isBoolOp(lower);
    wordCount++;
    wordStart = -1;
    wordColon = -1;
    return true;
  };

  for (let j = index + 1; j < query.length; j++) {
    const c = query.charAt(j);
    if (c === '\\') {
      if (wordStart < 0) wordStart = j;
      j++;
    } else if (c === '"') {
      return -1;
    } else if (c === "'") {
      if (!finishWord(j)) return -1;
      const next = query[j + 1];
      return next === undefined || next === ')' || /\s/.test(next) ? j : -1;
    } else if (/\s/.test(c)) {
      if (!finishWord(j)) return -1;
    } else {
      if (wordStart < 0) wordStart = j;
      if (c === ':' && wordColon < 0) wordColon = j;
    }
  }
  return -1;
}

/** Paired parentheses inside whitespace-free atoms. Built lazily for an unquoted DOI. */
function atomParentheses(query: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const starts: number[] = [];
  for (let i = 0; i < query.length; i++) {
    const c = query.charAt(i);
    if (c === '(') starts.push(i);
    else if (c === ')') {
      const start = starts.pop();
      if (start !== undefined) pairs.set(start, i + 1);
    } else if (/\s/.test(c)) {
      starts.length = 0;
    }
  }
  return pairs;
}

/** Walk source spans without parsing or interpreting their Boolean grammar. */
export function* queryTokens(query: string): Generator<QueryToken> {
  let parentheses: Map<number, number> | undefined;
  let i = 0;
  while (i < query.length) {
    const char = query.charAt(i);
    if (/\s/.test(char)) {
      i++;
      continue;
    }
    if (char === '(' || char === ')') {
      yield { start: i, end: i + 1, colon: -1 };
      i++;
      continue;
    }
    const start = i;
    let colon = -1;
    let doi: boolean | undefined;
    while (i < query.length) {
      const c = query.charAt(i);
      if (c === '(') {
        doi ??= DOI_PREFIX.test(query.slice(start, i));
        if (!doi) break;
        parentheses ??= atomParentheses(query);
        const end = parentheses.get(i);
        if (end === undefined) break;
        i = end;
      } else if (c === ')' || /\s/.test(c)) {
        break;
      } else if (c === '"' || (c === '/' && (i === start || query[i - 1] === ':'))) {
        doi ??= DOI_PREFIX.test(query.slice(start, i));
        if (doi) {
          i++;
          continue;
        }
        for (i++; i < query.length && query[i] !== c; i++) {
          if (query[i] === '\\') i++;
        }
        i++;
      } else if (c === "'") {
        const end = singleQuoteEnd(query, i, start);
        i = end >= 0 ? end + 1 : i + 1;
      } else {
        if (c === ':' && colon < 0) colon = i;
        i++;
      }
    }
    i = Math.min(i, query.length);
    yield { start, end: i, colon };
  }
}
