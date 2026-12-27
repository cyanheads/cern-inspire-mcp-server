/** @fileoverview Prepares the query shared by literature search, export, and citation summaries. */

import { paperIdKey } from '@/services/inspire/identifiers.js';
import type { InspireCall, InspireService } from '@/services/inspire/inspire-service.js';
import { literatureQueryClauses } from '@/services/inspire/literature-query-clauses.js';
import { callerEcho, errorText } from '@/utils/render.js';
import { arxivVersionNotice, unversionArxivIds } from './inputs.js';
import { quoteQueryTerms } from './quote-query-terms.js';

interface PreparedLiteratureQuery {
  notices: string[];
  query: string;
  zeroHint: string | undefined;
}

const canonicalRecid = (digits: string) => digits.replace(/^0+(?=\d)/, '');

/** Prepare explicit relation operands and recids with the same paced deadline as the final query. */
export async function prepareLiteratureQuery(
  input: string,
  inspire: InspireService,
  call: InspireCall,
  invalid: (message: string) => Error,
): Promise<PreparedLiteratureQuery> {
  const { query, rewrites } = unversionArxivIds(input);
  const versionNotice = arxivVersionNotice(rewrites);
  const notices = versionNotice ? [versionNotice] : [];
  const clauses = literatureQueryClauses(query);
  const finish = async (selection: string) => {
    const resolved = await inspire.resolveMergeSelectors(selection, '/literature', call);
    const sent = quoteQueryTerms(resolved.query, 'literature');
    return { ...sent, notices: [...notices, ...resolved.notices, ...sent.notices] };
  };
  if (clauses.length === 0) return finish(query);

  const bare = clauses.find((clause) => clause.kind === 'bare_number');
  if (bare) {
    throw invalid(
      `"${errorText(query.slice(bare.start, bare.end))}" has a bare number; use ${bare.relation}:recid:N.`,
    );
  }

  const identifiers = new Map<string, string | undefined>();
  const recids = new Set<string>();
  for (const clause of clauses) {
    if (clause.kind === 'recid') {
      recids.add(canonicalRecid(clause.digits));
    } else if (clause.kind !== 'bare_number') {
      const key = `${clause.kind}:${paperIdKey(clause.kind, clause.id)}`;
      let recid: string | undefined;
      if (identifiers.has(key)) {
        recid = identifiers.get(key);
      } else {
        recid = await inspire.resolveQueryPaper(clause.kind, clause.id, call);
        identifiers.set(key, recid);
      }
      if (recid === undefined) {
        if (clause.kind === 'texkey' && clause.speculative) continue;
        throw invalid(
          `"${errorText(query.slice(clause.start, clause.end))}" did not identify exactly one INSPIRE paper; use ${clause.relation}:recid:N.`,
        );
      }
    }
  }

  const known = await inspire.resolveQueryRecids([...recids], call);
  const edits: string[] = [];
  const pairs = new Set<string>();
  const missing = new Set<string>();
  const unindexed = new Set<string>();
  const unpublished = new Set<string>();
  let offset = 0;
  for (const clause of clauses) {
    const { start, end } = clause;
    const written = query.slice(start, end);
    let sent = written;
    if (clause.kind === 'recid') {
      const source = canonicalRecid(clause.digits);
      const record = known.get(source);
      if (record?.kind === 'missing') missing.add(source);
      if (record?.kind === 'unindexed') unindexed.add(source);
      if (record?.kind === 'unpublished') unpublished.add(source);
      if (
        record?.kind === 'indexed' &&
        (record.recid !== source || (clause.relation && record.recid !== clause.digits))
      ) {
        sent =
          query.slice(start, clause.valueStart) +
          record.recid +
          query.slice(clause.valueStart + clause.digits.length, end);
      }
    } else if (clause.kind !== 'bare_number') {
      const recid = identifiers.get(`${clause.kind}:${paperIdKey(clause.kind, clause.id)}`);
      if (recid === undefined) {
        if (clause.kind === 'texkey' && clause.speculative) continue;
        throw new Error('Missing relation identifier lookup result');
      }
      sent = `${clause.relation}:recid:${recid}`;
    }
    if (written === sent) continue;
    edits.push(query.slice(offset, start), sent);
    offset = end;
    pairs.add(`"${callerEcho(written)}" sent as "${callerEcho(sent)}"`);
  }

  if (pairs.size > 0) notices.push(`INSPIRE paper selectors resolved: ${[...pairs].join('; ')}.`);
  if (missing.size > 0)
    notices.push(`No INSPIRE literature record was found for recid ${[...missing].join(', ')}.`);
  if (unindexed.size > 0)
    notices.push(
      `INSPIRE serves a literature record that its search did not return for recid ${[...unindexed].join(', ')}.`,
    );
  if (unpublished.size > 0)
    notices.push(
      `INSPIRE holds a literature record that it does not publish for recid ${[...unpublished].join(', ')}.`,
    );
  edits.push(query.slice(offset));
  return finish(edits.join(''));
}
