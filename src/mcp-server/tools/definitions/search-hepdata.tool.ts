/**
 * @fileoverview cern_inspire_search_hepdata — one page of HEPData measurement
 * records from INSPIRE's `data` collection, found by physics content (process,
 * observable, energy, collaboration) without knowing the paper. Each hit names
 * its paper recids, HEPData record DOI, latest version, and table count; this
 * path never reads hepdata.net itself.
 * @module mcp-server/tools/definitions/search-hepdata.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  blankAsUnset,
  curlyQuoteNotice,
  hasEmptyQueryField,
  moreResultsNotice,
  normalizeQueryQuotes,
  pastLastPageNotice,
  RESULT_WINDOW,
} from '@/mcp-server/tools/inputs.js';
import { quoteQueryTerms } from '@/mcp-server/tools/quote-query-terms.js';
import { getInspireService, MAX_PAGE_SIZE } from '@/services/inspire/inspire-service.js';
import { callerEcho, identifier, inline, printUrl, quote } from '@/utils/render.js';

const SORTS = ['relevance', 'mostrecent'] as const;

const hepdataRecordSchema = z
  .object({
    inspireDataRecid: z
      .string()
      .describe("Record ID of the HEPData entry in INSPIRE's data collection."),
    title: z
      .string()
      .describe(
        'Title of the HEPData submission (usually the paper title) as text: publisher markup converted (scripts as _x or ^{xy}), LaTeX left as published.',
      ),
    paperRecids: z
      .array(z.string().describe('INSPIRE literature record ID.'))
      .describe('Literature records the data belongs to; pass to cern_inspire_get_paper.'),
    collaborations: z
      .array(z.string().describe('Collaboration name.'))
      .describe('Collaborations credited.'),
    experiments: z
      .array(z.string().describe('INSPIRE experiment legacy name.'))
      .describe('Experiments credited, by INSPIRE legacy name.'),
    keywords: z
      .array(
        z.string().describe('Keyword as INSPIRE stores it, e.g. "cmenergies: 13000.0-13000.0".'),
      )
      .describe('HEPData keywords: reactions, observables, phrases, centre-of-mass energies.'),
    abstractSnippet: z
      .string()
      .optional()
      .describe(
        'Start of the first abstract with text, as text (numeric character references and 13 common named entities such as &lt; and &amp; decoded, other named entities left as written; publisher markup converted; LaTeX left as published), up to 300 characters at a word boundary.',
      ),
    abstractTruncated: z
      .boolean()
      .optional()
      .describe('True when the abstract continues past the snippet.'),
    recordDoi: z.string().optional().describe('HEPData record DOI; cite it when reusing the data.'),
    hepdataRecid: z
      .string()
      .optional()
      .describe(
        'HEPData record number, parsed from the record DOI: the N in hepdata.net/record/N. It is not an INSPIRE recid; pass one of paperRecids to cern_inspire_get_paper.',
      ),
    latestVersion: z.number().optional().describe('Latest HEPData record version.'),
    tableCount: z.number().optional().describe('Number of tables in the latest version.'),
    hepdataUrl: z
      .string()
      .optional()
      .describe(
        'The HEPData record page on hepdata.net, where the table values are read: keyed by hepdataRecid, or by the first of paperRecids (/record/ins followed by that recid) when the record DOI names no number.',
      ),
    created: z.string().optional().describe('Date INSPIRE created the data record.'),
    citationCount: z.number().optional().describe('Citations INSPIRE counts for the data record.'),
  })
  .describe('One matching HEPData record.');

type HepdataRecordOutput = z.infer<typeof hepdataRecordSchema>;

function renderRecord(r: HepdataRecordOutput, position: number): string[] {
  const lines = [`### ${position}. ${inline(r.title) || '(untitled)'}`];
  lines.push(
    [
      `**INSPIRE data recid:** ${r.inspireDataRecid}`,
      r.created && `**Created:** ${inline(r.created)}`,
      r.citationCount !== undefined && `**Citations:** ${r.citationCount}`,
    ]
      .filter(Boolean)
      .join(' · '),
  );
  lines.push(
    `**Paper recids:** ${r.paperRecids.length > 0 ? r.paperRecids.map(inline).join(', ') : 'Not available'}`,
  );
  const credits = [
    r.collaborations.length > 0 && `**Collaborations:** ${r.collaborations.map(inline).join(', ')}`,
    r.experiments.length > 0 && `**Experiments:** ${r.experiments.map(inline).join(', ')}`,
  ].filter(Boolean);
  if (credits.length > 0) lines.push(credits.join(' · '));

  const hepdata = [
    r.recordDoi && `**Record DOI:** ${identifier(r.recordDoi)}`,
    r.hepdataRecid && `**HEPData record number:** ${inline(r.hepdataRecid)}`,
    r.latestVersion !== undefined && `**Latest version:** ${r.latestVersion}`,
    r.tableCount !== undefined && `**Tables:** ${r.tableCount}`,
  ].filter(Boolean);
  if (hepdata.length > 0) lines.push(hepdata.join(' · '));
  if (r.hepdataUrl) lines.push(`**Record page:** ${printUrl(r.hepdataUrl)}`);
  if (r.keywords.length > 0) lines.push(`**Keywords:** ${r.keywords.map(identifier).join('; ')}`);
  if (r.abstractSnippet) {
    lines.push(
      r.abstractTruncated ? '**Abstract** (truncated):' : '**Abstract:**',
      quote(r.abstractSnippet),
    );
  }
  return lines;
}

export const searchHepdataTool = tool('cern_inspire_search_hepdata', {
  title: 'Search HEPData records',
  description:
    'Find HEPData measurement records by physics content — process, observable, energy, collaboration — when the paper is unknown, through INSPIRE-HEP\'s index of every HEPData submission. Each hit carries the paper recids (pass to cern_inspire_get_paper), collaborations, keywords (reactions such as "P P --> TOP TOPBAR X", observables, centre-of-mass energies), the HEPData record DOI (recordDoi, the citation for the data), latest version, table count, and hepdataUrl, the hepdata.net record page that holds the table values; this tool does not return the values themselves. Only the first 10,000 results of a query are reachable.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe(
        'Free text or INSPIRE syntax over HEPData records, e.g. top pair differential cross section 13 TeV; collaborations.value:LHCb; keywords.value:"Inclusive"; or literature.control_number:<recid> for one paper\'s data. Empty recognized field clauses such as t: or a:"" are invalid; other syntax is passed to INSPIRE without complete grammar validation. See cern_inspire_list_reference topic search_syntax.',
      ),
    sort: blankAsUnset(z.enum(SORTS).default('relevance')).describe(
      'Result order: relevance (default) or mostrecent.',
    ),
    page: blankAsUnset(z.number().int().min(1).default(1)).describe(
      'Page number, starting at 1. page × effective size (after clamping) may not exceed 10,000.',
    ),
    size: blankAsUnset(z.number().int().min(1).default(10)).describe(
      `Records per page (positive integer, default 10; above ${MAX_PAGE_SIZE} uses ${MAX_PAGE_SIZE}).`,
    ),
  }),
  output: z.object({
    records: z
      .array(hepdataRecordSchema)
      .describe('The HEPData records on this page, in the requested order.'),
    page: z.number().describe('The page returned.'),
    size: z.number().describe('The effective page size after clamping.'),
    hasMore: z.boolean().describe('True when INSPIRE has a further page of results.'),
  }),
  enrichment: {
    totalCount: z.number().describe('Total HEPData records the query matched.'),
    truncated: z.boolean().describe('True when more results exist beyond this page.'),
    shown: z.number().describe('Number of records on this page.'),
    cap: z.number().describe('The page size applied.'),
    nextPage: z
      .number()
      .optional()
      .describe(
        'The page number to request next, with the same size, when one exists within the 10,000-result window.',
      ),
    notice: z
      .string()
      .optional()
      .describe('Query rewrites and guidance on an empty or paged result.'),
  },
  enrichmentTrailer: {
    nextPage: { label: 'Next page' },
  },
  errors: [
    {
      reason: 'beyond_result_window',
      code: JsonRpcErrorCode.ValidationError,
      when: 'page × effective size (after clamping) exceeds the 10,000 results INSPIRE serves for one query.',
      recovery:
        'Narrow the query with tighter terms, a collaborations.value:NAME clause, or an energy until it matches under 10,000 records, then page again with cern_inspire_search_hepdata.',
      severity: 'notice',
    },
    {
      reason: 'invalid_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A recognized field clause has no value, or INSPIRE answered 400 to a parameter value it refuses.',
      recovery:
        'Give every field a value (for example "t higgs"), check cern_inspire_list_reference topic search_syntax, then retry cern_inspire_search_hepdata.',
      severity: 'notice',
      thrownBy: 'service',
    },
    {
      reason: 'inspire_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'INSPIRE returned 429 after the pacer and retries.',
      recovery:
        'Wait the retry-after seconds this error states (at least 5), then retry this call; INSPIRE allows 15 requests per 5 seconds from one address.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'pacer_shed',
      code: JsonRpcErrorCode.RateLimited,
      when: "The server's outbound INSPIRE queue could not start the request within the call's remaining budget.",
      recovery:
        "This server's INSPIRE request queue is saturated; wait the seconds in this error's retryAfter field (about 5 when it is not shown), then retry this call with fewer cern_inspire calls running in parallel.",
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unreadable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The INSPIRE body exceeded the byte ceiling, was HTML where JSON was expected, or was invalid JSON.',
      recovery:
        'Retry this call in a few seconds; if it fails again, INSPIRE is likely serving an error page, so wait a minute before retrying cern_inspire_search_hepdata with the same page and size.',
      thrownBy: 'service',
    },
  ],

  async handler(requested, ctx) {
    const input = { ...requested, size: Math.min(requested.size, MAX_PAGE_SIZE) };
    const reduction =
      requested.size > input.size ? `size ${requested.size} reduced to ${input.size}.` : undefined;
    ctx.enrich({ truncated: false, shown: 0, cap: input.size });
    ctx.enrich.total(0);

    const normalized = normalizeQueryQuotes(input.query);

    // The data collection runs INSPIRE's literature query parser, which reads an empty clause as free text.
    if (hasEmptyQueryField(normalized.query)) {
      throw ctx.fail(
        'invalid_query',
        'A recognized INSPIRE field clause has no value; use "t higgs", for example.',
      );
    }
    if (input.page * input.size > RESULT_WINDOW) {
      throw ctx.fail(
        'beyond_result_window',
        `page ${input.page} × size ${input.size} reaches past the first 10,000 results, which is all INSPIRE serves for one query.`,
        { page: input.page, size: input.size },
      );
    }

    const inspire = getInspireService();
    const call = inspire.beginCall(ctx);
    const resolved = await inspire.resolveMergeSelectors(normalized.query, '/data', call);
    const sent = quoteQueryTerms(resolved.query, 'data');
    const { query } = sent;
    const result = await inspire.searchHepdata(
      { query, sort: input.sort, page: input.page, size: input.size },
      call,
    );
    ctx.enrich.total(result.total);
    ctx.enrich({ shown: result.records.length });
    ctx.log.info('HEPData search completed', {
      total: result.total,
      shown: result.records.length,
      page: input.page,
    });

    const notices: string[] = [
      ...(reduction ? [reduction] : []),
      ...(normalized.changed ? [curlyQuoteNotice(query)] : []),
      ...resolved.notices,
      ...sent.notices,
    ];
    if (result.records.length === 0) {
      notices.push(
        result.total > 0
          ? pastLastPageNotice(input.page, result.total, input.size)
          : `No HEPData record matched "${callerEcho(query)}". HEPData keywords use phrases like "Inclusive", "Differential Cross Section", and reactions like "P P --> TOP TOPBAR X"; try fewer words or a collaborations.value:NAME clause, or find the paper with cern_inspire_search_literature.`,
      );
    }

    if (result.total === 0 && sent.zeroHint) notices.push(sent.zeroHint);
    if (result.hasMore) {
      const nextPage = input.page + 1;
      const reachable = nextPage * input.size <= RESULT_WINDOW;
      if (reachable) ctx.enrich({ nextPage });
      notices.unshift(
        reachable
          ? moreResultsNotice(nextPage, 'size', input.size)
          : 'INSPIRE serves only the first 10,000 results of a query; narrow it with tighter terms, a collaboration, or an energy to reach the rest.',
      );
      ctx.enrich.truncated({
        shown: result.records.length,
        cap: input.size,
        guidance: notices.join(' '),
      });
    } else if (notices.length > 0) {
      ctx.enrich.notice(notices.join(' '));
    }

    return {
      records: result.records,
      page: input.page,
      size: input.size,
      hasMore: result.hasMore,
    };
  },

  format: (result) => {
    const lines = [
      `## HEPData records, page ${result.page}`,
      `**Page:** ${result.page} · **Size:** ${result.size} · **Records on this page:** ${result.records.length} · **More pages:** ${result.hasMore ? 'yes' : 'no'}`,
    ];
    const offset = (result.page - 1) * result.size;
    result.records.forEach((record, i) => {
      lines.push('', ...renderRecord(record, offset + i + 1));
    });
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
