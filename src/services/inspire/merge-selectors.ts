/**
 * @fileoverview Numeric selectors whose records may have merged into other records.
 * @module services/inspire/merge-selectors
 */
import { QUERY_FIELDS, queryTokens } from './query-tokens.js';

/** A redirect and its predecessor must belong to the same collection. */
export type RecordPath = '/literature' | '/authors' | '/institutions' | '/experiments';

interface Selector {
  end: number;
  path: RecordPath;
  recid: string;
  start: number;
}

type Scope = RecordPath | 'literal' | undefined;

/** Keep the original grammar, including quotes and grouping. Only the digits can change. */
export function mergeSelectors(query: string, search: RecordPath | '/data'): Selector[] {
  const selectors: Selector[] = [];
  const scopes: Scope[] = [];
  let pending: Scope;
  const tokens = [...queryTokens(query)];
  let skip = -1;
  for (const [i, { start, end, colon }] of tokens.entries()) {
    if (i === skip) continue;
    const token = query.slice(start, end);
    if (token === '(') {
      scopes.push(pending ?? scopes.at(-1));
      pending = undefined;
      continue;
    }
    if (token === ')') {
      scopes.pop();
      pending = undefined;
      continue;
    }
    if (/^not$/i.test(token)) continue;
    if (/^(and|or)$/i.test(token)) {
      pending = undefined;
      continue;
    }
    const scope = scopes.at(-1);
    if (scope === 'literal') continue;
    if (
      pending === 'literal' ||
      (query[start - 2] === '\\' && /\s/.test(query.charAt(start - 1)))
    ) {
      pending = undefined;
      continue;
    }
    const key = colon < 0 ? token : query.slice(start, colon);
    let path: Scope = pending ?? scope;
    let valueStart = start;
    let valueEnd = end;
    const next = tokens[i + 1];
    const split = colon < 0 && next && next.colon === next.start;
    if (colon >= 0 || split) {
      if (split) {
        skip = i + 1;
        valueStart = next.start + 1;
        valueEnd = next.end;
      } else {
        valueStart = colon + 1;
      }
      if (key) {
        if (search === '/literature') {
          path = /^affid$/i.test(key)
            ? '/institutions'
            : key === 'authors.recid'
              ? '/authors'
              : 'literal';
        } else if (search === '/data') {
          path = key === 'literature.control_number' ? '/literature' : 'literal';
        } else {
          path = key === 'control_number' ? search : 'literal';
        }
      }
    } else if (search === '/literature' && /^affid$/i.test(key)) {
      pending = '/institutions';
      continue;
    } else if (search === '/literature' && QUERY_FIELDS.has(key.toLowerCase())) {
      pending = 'literal';
      continue;
    }
    const value = query.slice(valueStart, valueEnd);
    if (!value || /^not$/i.test(value)) {
      pending = path;
      continue;
    }
    pending = undefined;
    if (!path || path === 'literal') continue;
    const match = /^(["']?)(\d{1,10})\1$/.exec(value);
    if (!match?.[2]) continue;
    const offset = valueStart + (match[1] ? 1 : 0);
    selectors.push({
      path,
      recid: match[2].replace(/^0+(?=\d)/, ''),
      start: offset,
      end: offset + match[2].length,
    });
  }
  return selectors;
}
