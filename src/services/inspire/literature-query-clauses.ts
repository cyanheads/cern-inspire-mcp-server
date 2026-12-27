/** @fileoverview Recognition of explicit paper identifiers in INSPIRE literature queries. */

import { classifyPaperId, isTexkey, normalizePaperId } from './identifiers.js';
import { QUERY_FIELDS, queryTokens } from './query-tokens.js';

type Relation = 'refersto' | 'citedby';

type Operand =
  | { kind: 'recid'; relation: Relation | undefined; digits: string; valueStart: number }
  | { kind: 'arxiv' | 'doi'; relation: Relation; id: string }
  | { kind: 'texkey'; relation: Relation; id: string; speculative?: true }
  | { kind: 'bare_number'; relation: Relation };

/** An operand selected for preparation and its clause's source span. */
export type LiteratureQueryClause = Operand & { start: number; end: number };

const QUOTES = new Set(['"', "'"]);
const NESTED_PAPER_FIELD = /^(recid|arxiv|eprint|doi|texkey):/i;
// Match the recid width accepted in upstream records, including comparable padded spellings.
const RECID = /^\d{1,10}$/;
const TEXKEY_SUFFIX = /:\d{4}[a-z]{2,3}$/;
/** Maximum consecutive unquoted tokens joined for spaced texkeys (e.g. `van der Bij:1984bw`). */
const MAX_TEXKEY_TOKENS = 4;

const isQuoted = (text: string) =>
  text.length >= 2 && QUOTES.has(text.charAt(0)) && text.endsWith(text.charAt(0));

function argument(query: string, start: number, end: number) {
  const raw = query.slice(start, end).trimStart();
  const quote = raw.charAt(0);
  const quoted = QUOTES.has(quote) && raw.length > 1 && raw.endsWith(quote);
  // Undo the caller's double-quote escapes before carrier comparison and re-quoting for lookup.
  const body = quoted ? raw.slice(1, -1) : raw;
  const value = quoted && quote === '"' ? body.replace(/\\(["\\])/g, '$1') : body;
  return { value, valueStart: end - raw.length + Number(quoted) };
}

function paperOperand(
  query: string,
  start: number,
  end: number,
  field: string | undefined,
  relation: Relation | undefined,
  speculative: boolean,
): Operand | undefined {
  const { value, valueStart } = argument(query, start, end);
  if (field === 'recid') {
    return RECID.test(value) ? { kind: 'recid', relation, digits: value, valueStart } : undefined;
  }
  if (relation === undefined) return;
  if (field === undefined && /^\d+$/.test(value)) return { kind: 'bare_number', relation };

  const id = normalizePaperId(value);
  const kind = classifyPaperId(id);
  if (kind === 'doi' && (field === 'doi' || (field === undefined && value === id)))
    return { kind, relation, id };
  if (
    kind === 'arxiv' &&
    (field === 'arxiv' ||
      field === 'eprint' ||
      (field === undefined && /^(?:\d|[a-z\u2010-\u2015\u2212-]+(?:\.[a-z]{2})?\/)/i.test(value)))
  )
    return { kind, relation, id };
  if (kind === 'texkey' && (field === 'texkey' || (field === undefined && value === id)))
    return speculative ? { kind, relation, id, speculative: true } : { kind, relation, id };
  return;
}

const isBoundary = (word: string) =>
  word === 'and' || word === 'or' || word === 'not' || word === '(' || word === ')';

/** Recid clauses and simple paper operands, excluding nested field values, text, and regexes. */
export function literatureQueryClauses(query: string): LiteratureQueryClause[] {
  const tokens = [...queryTokens(query)];
  const clauses: LiteratureQueryClause[] = [];
  let groupDepth = 0;
  let expectingValue = false;
  let consumedThrough = -1;
  for (const [i, { start, end, colon }] of tokens.entries()) {
    if (i <= consumedThrough) continue;
    const word = query.slice(start, end).toLowerCase();
    if (groupDepth > 0) {
      if (word === '(') groupDepth++;
      if (word === ')') groupDepth--;
      continue;
    }
    if (expectingValue) {
      if (word === 'not') continue;
      expectingValue = false;
      if (word === '(') groupDepth = 1;
      if (word !== 'and' && word !== 'or') continue;
    }
    if (isBoundary(word)) continue;

    let last = i;
    let clauseEnd = end;
    let operandStart = colon + 1;
    let field = colon < 0 ? word : query.slice(start, colon).toLowerCase();
    let relation: Relation | undefined;
    if (field === 'refersto' || field === 'citedby') {
      relation = field;
      field = '';
      operandStart = colon < 0 ? end : colon + 1;
      const next = tokens[last + 1];
      if (
        operandStart === end &&
        next &&
        !isBoundary(query.slice(next.start, next.end).toLowerCase())
      ) {
        last++;
        operandStart = next.start;
        clauseEnd = next.end;
      }
      const operand = query.slice(operandStart, clauseEnd);
      const nested = NESTED_PAPER_FIELD.exec(operand);
      if (nested) {
        field = nested[0].slice(0, -1).toLowerCase();
        operandStart += nested[0].length;
      } else if (operand.toLowerCase() === 'texkey') {
        field = 'texkey';
        operandStart = clauseEnd;
      }
    } else if (field !== 'recid' || colon < 0) {
      expectingValue = colon === end - 1 || (colon < 0 && QUERY_FIELDS.has(field));
      continue;
    }

    if (operandStart === clauseEnd) {
      const next = tokens[last + 1];
      if (!next || isBoundary(query.slice(next.start, next.end).toLowerCase())) {
        expectingValue = true;
        continue;
      }
      last++;
      operandStart = next.start;
      clauseEnd = next.end;
    }
    let joinedMultiToken = false;
    if (relation !== undefined && (field === '' || field === 'texkey')) {
      const current = query.slice(operandStart, clauseEnd);
      if (
        !isQuoted(current) &&
        !TEXKEY_SUFFIX.test(current) &&
        !(field === '' && /^\d+$/.test(current))
      ) {
        for (let extra = 1; extra < MAX_TEXKEY_TOKENS; extra++) {
          const candidate = tokens[last + extra];
          if (!candidate) break;
          const text = query.slice(candidate.start, candidate.end);
          if (isBoundary(text.toLowerCase()) || isQuoted(text)) break;
          if (TEXKEY_SUFFIX.test(text)) {
            if (isTexkey(query.slice(operandStart, candidate.end))) {
              last += extra;
              clauseEnd = candidate.end;
              joinedMultiToken = true;
            }
            break;
          }
          if (candidate.colon >= 0) break;
        }
      }
    }
    const speculative = field === '' && joinedMultiToken;
    const operand = paperOperand(
      query,
      operandStart,
      clauseEnd,
      field || undefined,
      relation,
      speculative,
    );
    if (operand) clauses.push({ ...operand, start, end: clauseEnd });
    consumedThrough = last;
  }
  return clauses;
}
