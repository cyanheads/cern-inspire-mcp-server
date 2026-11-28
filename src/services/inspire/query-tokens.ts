/** @fileoverview Quote- and regex-aware tokens shared by the literature query rewrites. */

/** A token's source span, and the first colon outside quotes or a regex. */
export interface QueryToken {
  colon: number;
  end: number;
  start: number;
}

/** INSPIRE field aliases, including its space-style operators. */
export const QUERY_FIELDS = new Set(
  (
    'abstract address affiliation affil aff af institution inst affid affiliation-id author au a name ' +
    'author-count authorcount ac cat caption cite c reference citedby citedbyexcludingselfcites citedbyx ' +
    'citedexcludingselfcites cx collaboration cn cnum control_number recid country cc doi bb bull eprint arxiv ' +
    'exact-author exactauthor ea experiment exp fc field-code first-author firstauthor fa fulltext ft irn ' +
    'coden journal j published_in volume vol keyword keywords kw k primarch rawref citation jour-vol-page jvp ' +
    'refersto referstoexcludingselfcites referstox reportnumber report-num report rept rn r subject title ti t ' +
    'texkey cited topcit topcite type-code type tc ty scl ps collection date d year date-added dadd da ' +
    'date-earliest de date-updated dupd du journal-year jy'
  ).split(' '),
);

const DOI_PREFIX = /^(?:[a-z._-]+:)*10\.\d{4,9}\//i;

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
      } else if (c === '"' || c === "'" || (c === '/' && (i === start || query[i - 1] === ':'))) {
        for (i++; i < query.length && query[i] !== c; i++) {
          if (query[i] === '\\') i++;
        }
        i++;
      } else {
        if (c === ':' && colon < 0) colon = i;
        i++;
      }
    }
    i = Math.min(i, query.length);
    yield { start, end: i, colon };
  }
}
