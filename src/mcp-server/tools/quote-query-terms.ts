/**
 * @fileoverview Literal search terms in INSPIRE literature and HEPData queries.
 * @module mcp-server/tools/quote-query-terms
 */
import { classifyPaperId } from '@/services/inspire/identifiers.js';
import {
  DATE_FIELDS,
  QUERY_FIELDS,
  queryTokens,
  quoteQueryValue,
} from '@/services/inspire/query-tokens.js';
import { callerEcho } from '@/utils/render.js';

function isCompound(word: string): boolean {
  const split = word.search(/[-/]/);
  if (split <= 0 || split === word.length - 1 || /[\\'"*?<>]/.test(word)) return false;
  const prefix = word.slice(0, split);
  return QUERY_FIELDS.has(prefix) && !DATE_FIELDS.has(prefix);
}

/** Run on the final selection, after resolving any paper references. Only literature takes DOI selectors. */
export function quoteQueryTerms(query: string, collection: 'literature' | 'data') {
  const parts: string[] = [];
  let offset = 0;
  let field: 'doi' | 'other' | undefined;
  let depth = 0;
  let leading = true;
  let phrase: { operator: string; start: number; end: number } | undefined;
  const hints: string[] = [];

  const quote = (start: number, end: number) => {
    parts.push(query.slice(offset, start), quoteQueryValue(query.slice(start, end)));
    offset = end;
  };
  const finishPhrase = () => {
    if (phrase && phrase.end > phrase.start) {
      const text = callerEcho(query.slice(phrase.start, phrase.end));
      hints.push(
        `INSPIRE may read "${callerEcho(phrase.operator)}" as a field operator. For free text, try double quotes around "${text}".`,
      );
    }
    phrase = undefined;
  };

  for (const { start, end, colon } of queryTokens(query)) {
    const text = query.slice(start, end);
    if (depth > 0) {
      if (text === '(') depth++;
      if (text === ')') depth--;
      continue;
    }
    const word = text.toLowerCase();
    if (word === '(' || word === ')') {
      finishPhrase();
      // INSPIRE can reject a quoted value inside t:(...) even when the same standalone group works.
      if (word === '(' && field !== undefined) depth = 1;
      leading = word === '(' && depth === 0 && (leading || /[\s(]/.test(query.charAt(start - 1)));
      field = undefined;
      continue;
    }
    if (word === 'and' || word === 'or' || word === 'not') {
      finishPhrase();
      if (word === 'not' && field !== undefined) continue;
      leading = true;
      field = undefined;
      continue;
    }
    if (start === 0 && (word === 'find' || word === 'f')) continue;

    if (phrase) {
      if (/^\p{L}+$/u.test(text)) phrase.end = end;
      else phrase = undefined;
    }
    if (field !== undefined || colon >= 0) {
      const isDoi = (field ?? query.slice(start, colon).toLowerCase()) === 'doi';
      const valueStart = field !== undefined ? start : colon + 1;
      const value = query.slice(valueStart, end);
      if (
        isDoi &&
        collection === 'literature' &&
        !value.includes('->') &&
        classifyPaperId(value) === 'doi'
      )
        quote(valueStart, end);
      // A nested field (refersto:t: or refersto: t:) can itself open a value group.
      const opensValue = word.endsWith(':') || word.endsWith(':not');
      field = opensValue ? (isDoi ? 'doi' : 'other') : undefined;
    } else if (QUERY_FIELDS.has(word)) {
      field = leading && word === 'doi' ? 'doi' : 'other';
      if (leading && !DATE_FIELDS.has(word)) phrase = { operator: text, start, end: start };
    } else if (leading && isCompound(word)) {
      quote(start, end);
    }
    leading = false;
  }
  finishPhrase();
  const zeroHint = hints.length ? hints.join(' ') : undefined;
  if (!offset) return { query, notices: [], zeroHint };
  parts.push(query.slice(offset));
  const sent = parts.join('');
  return {
    query: sent,
    notices: [`INSPIRE query sent with literal terms in double quotes: ${callerEcho(sent)}.`],
    zeroHint,
  };
}
