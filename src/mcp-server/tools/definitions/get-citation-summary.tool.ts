/**
 * @fileoverview cern_inspire_get_citation_summary — INSPIRE's citation summary
 * (h-index, citation totals and averages, papers per citation bucket, for all
 * citeable and for published papers) and citations per year for one author
 * identifier or any literature query, narrowed by document type, subject, and year.
 * @module mcp-server/tools/definitions/get-citation-summary.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  authorIdInput,
  blankAsUnset,
  curlyQuoteNotice,
  documentTypesInput,
  formatAppliedFilters,
  hasEmptyQueryField,
  normalizeQueryQuotes,
  subjectsInput,
  yearFromInput,
  yearToInput,
} from '@/mcp-server/tools/inputs.js';
import { prepareLiteratureQuery } from '@/mcp-server/tools/prepare-literature-query.js';
import { containsOrcid, routeAuthorQuery } from '@/services/inspire/identifiers.js';
import {
  BROAD_SERIES_RECORDS,
  CITATIONS_BY_YEAR_BUDGET_MS,
  getInspireService,
} from '@/services/inspire/inspire-service.js';
import type { FacetFilters, SeriesIgnoredFilter } from '@/services/inspire/types.js';
import { CITATION_BUCKET_RANGES } from '@/services/inspire/vocabulary.js';
import { callerEcho, cell, errorText, inline } from '@/utils/render.js';

/**
 * Up to this many matched records, a repeat of a cut series may be answered from
 * INSPIRE's cache: measured 2026-10-01/02, 210,258 records were cached and served
 * warm 40 s later and 278,875 counted cold in 24.6 s, while 644,458 and 1,278,435
 * drew a 500 after 30.5 s and cached nothing. Past it the notice says only to narrow.
 */
const REPEATABLE_SERIES_RECORDS = 300_000;

/** The input that sets each filter the per-year series ignores. */
const IGNORED_FILTER_INPUTS = {
  yearFrom: 'year_from',
  yearTo: 'year_to',
  excludeSelfCitations: 'exclude_self_citations',
} as const satisfies Record<SeriesIgnoredFilter, string>;

const conjunction = new Intl.ListFormat('en', { type: 'conjunction' });

const totalsSchema = (scope: string) =>
  z
    .object({
      papers: z.number().describe(`Number of ${scope} papers.`),
      citations: z.number().describe(`Citations to the ${scope} papers.`),
      averageCitations: z
        .number()
        .optional()
        .describe(`Mean citations per ${scope} paper; omitted when there are no papers.`),
    })
    .describe(`Totals over ${scope} papers.`);

const bucketsSchema = (scope: string) =>
  z
    .array(
      z
        .object({
          range: z.enum(CITATION_BUCKET_RANGES).describe('Citation-count range of the bucket.'),
          papers: z.number().describe('Papers whose citation count falls in the range.'),
        })
        .describe('One citation bucket.'),
    )
    .describe(`Papers per citation range, over ${scope} papers.`);

type Totals = z.infer<ReturnType<typeof totalsSchema>>;
type Buckets = z.infer<ReturnType<typeof bucketsSchema>>;

/** One totals row; the average prints unrounded, the value structuredContent carries. */
function renderTotals(label: string, t: Totals): string {
  const avg = t.averageCitations ?? 'Not available (no papers)';
  return `| ${label} | ${t.papers} | ${t.citations} | ${avg} |`;
}

/** One table over both bucket sets, rows in range order (union of both sets' ranges). */
function renderBuckets(all: Buckets, published: Buckets): string[] {
  const ranges = [...new Set([...all, ...published].map((b) => b.range))];
  return [
    '| Citation range | All citeable papers | Published papers |',
    '|:--|--:|--:|',
    ...ranges.map((range) => {
      const a = all.find((b) => b.range === range)?.papers;
      const p = published.find((b) => b.range === range)?.papers;
      return `| ${cell(range)} | ${a ?? '—'} | ${p ?? '—'} |`;
    }),
  ];
}

export const getCitationSummaryTool = tool('cern_inspire_get_citation_summary', {
  title: 'Get INSPIRE citation summary',
  description:
    'Compute INSPIRE-HEP\'s citation summary for one author or for any literature query: h-index, citation totals, average citations per paper, and paper counts per citation bucket (0, 1–9, 10–49, 50–99, 100–249, 250–499, 500+), each for all citeable papers and for published papers, plus citations received per year. Pass exactly one of author (a BAI, ORCID, INSPIRE ID, or author recid — resolve a name with cern_inspire_search_authors first) or query (any INSPIRE literature query: a topic, collaboration, institution, or "a <BAI>"). Document type and subject filters narrow every figure. year_from and year_to narrow the summary to papers from those years, and exclude_self_citations recounts it without self-citations; any of them leaves out citations per year, which INSPIRE cannot narrow that way.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    author: authorIdInput,
    query: blankAsUnset(z.string().trim().max(1000).optional()).describe(
      'An INSPIRE literature query, e.g. "collaboration:atlas", "t neutrino oscillation", "a Edward.Witten.1", or "affid:902725" for an institution\'s papers (CERN; resolve an institution name to the recid affid takes with cern_inspire_search_institutions, whose literatureQuery is this clause, and join a department\'s and its university\'s with or). Empty recognized field clauses such as a: or a:"" (including whitespace-only quoted values) are invalid; other syntax is passed through without complete grammar validation. Literature queries do not match ORCIDs; pass an ORCID as author. Pass this or author, not both.',
    ),
    document_types: documentTypesInput,
    subjects: subjectsInput,
    year_from: yearFromInput,
    year_to: yearToInput,
    exclude_self_citations: blankAsUnset(z.boolean().default(false)).describe(
      "Count citations without self-citations (INSPIRE's definition), default false. Setting it leaves out citationsByYear, which always includes self-citations.",
    ),
  }),
  output: z.object({
    target: z
      .object({
        kind: z
          .enum(['author', 'query'])
          .describe('author when an author identifier was resolved; query for a literature query.'),
        authorRecid: z
          .string()
          .optional()
          .describe('INSPIRE author record ID the identifier resolved to (author target only).'),
        authorName: z
          .string()
          .optional()
          .describe('Name on the resolved author profile (author target only).'),
        query: z
          .string()
          .describe('The literature query summarized ("authors.recid:N" for an author target).'),
      })
      .describe('What the summary covers.'),
    matchedRecords: z.number().describe('Literature records the query matched, citeable or not.'),
    citeablePapers: z.number().describe('Citeable papers among the matched records.'),
    hIndex: z
      .object({
        all: z.number().describe('h-index over all citeable papers.'),
        published: z.number().describe('h-index over published papers.'),
      })
      .describe('h-index for all citeable and for published papers.'),
    all: totalsSchema('citeable'),
    published: totalsSchema('published'),
    buckets: z
      .object({
        all: bucketsSchema('citeable'),
        published: bucketsSchema('published'),
      })
      .describe('Papers per citation range, for all citeable and for published papers.'),
    citationsByYear: z
      .array(
        z
          .object({
            year: z.number().describe("Year of the citing records' earliest date."),
            citations: z
              .number()
              .describe('Citations the matched records received from records of that year.'),
          })
          .describe('Citations received in one year.'),
      )
      .optional()
      .describe(
        "Citations per year in ascending order, each counted in the year of the citing record's earliest date, self-citations included, over every matched record (citeable or not), so the sum can exceed all.citations. A year without citations has no row, and the current year counts citations to date. Empty when nothing matched or no matched record is cited; omitted when year_from, year_to, or exclude_self_citations is set, when INSPIRE did not return the series, or when the query matches more than about 150,000 records, which INSPIRE cannot count in time, unless INSPIRE answers within about 2 s (a series it has cached).",
      ),
  }),
  enrichment: {
    effectiveQuery: z.string().describe('The literature query sent to INSPIRE.'),
    appliedFilters: z
      .string()
      .describe(
        'Filters applied, e.g. "document_types=published; years=2012–2015; exclude_self_citations=true", or "none".',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance when an arXiv clause was sent without its version suffix, when no citeable paper matched, or when citations per year were left out or could not be read.',
      ),
  },
  enrichmentTrailer: {
    // The framework prints an echo unescaped; callerEcho() flattens it to one line and keeps it sendable as written.
    effectiveQuery: { render: (query) => `Query: ${callerEcho(query)}` },
    appliedFilters: { label: 'Applied filters' },
  },
  errors: [
    {
      reason: 'missing_target',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Neither or both of author and query were given.',
      recovery:
        'Pass exactly one of author (a BAI, ORCID, INSPIRE ID, or author recid) or query (an INSPIRE literature query) to cern_inspire_get_citation_summary.',
      severity: 'notice',
    },
    {
      reason: 'author_not_identifier',
      code: JsonRpcErrorCode.ValidationError,
      when: 'author is not a BAI, ORCID, INSPIRE ID, or recid — usually a name.',
      recovery:
        'Resolve the name with cern_inspire_search_authors, then pass the returned bai or recid as author.',
      severity: 'notice',
    },
    {
      reason: 'author_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The author identifier matches no INSPIRE profile.',
      recovery:
        'Resolve the person with cern_inspire_search_authors, then pass the returned bai or recid as author.',
      severity: 'notice',
    },
    {
      reason: 'invalid_year_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'year_from is later than year_to.',
      recovery:
        'Swap year_from and year_to so the range runs forward, or drop one bound for an open range, then retry this call.',
      severity: 'notice',
    },
    {
      reason: 'invalid_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A recognized field clause has no value, a relation paper operand does not identify one paper, or INSPIRE refused a parameter value.',
      recovery:
        'Give each field a value (for example "a Witten"). For one paper use refersto:recid:N or citedby:recid:N. See cern_inspire_list_reference topic search_syntax, then retry cern_inspire_get_citation_summary.',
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
      when: 'The INSPIRE body exceeded the byte ceiling, was HTML where JSON was expected, or was invalid JSON. Also used when the literature search endpoint returns 404 during an identifier lookup.',
      recovery:
        'Retry this call in a few seconds; if it fails again, INSPIRE is likely serving an error page, so wait a minute before retrying cern_inspire_get_citation_summary.',
      thrownBy: 'service',
    },
  ],

  async handler(input, ctx) {
    const filters: FacetFilters = {
      documentTypes: input.document_types,
      subjects: input.subjects,
      yearFrom: input.year_from,
      yearTo: input.year_to,
    };
    ctx.enrich({
      appliedFilters: formatAppliedFilters({
        ...filters,
        excludeSelfCitations: input.exclude_self_citations,
      }),
    });
    const normalized = input.query ? normalizeQueryQuotes(input.query) : undefined;
    const query = normalized?.query;
    ctx.enrich.echo(query || input.author || '');

    if (query && hasEmptyQueryField(query)) {
      throw ctx.fail(
        'invalid_query',
        'A recognized INSPIRE field clause has no value; use "a Witten", for example.',
      );
    }

    if (
      input.year_from !== undefined &&
      input.year_to !== undefined &&
      input.year_from > input.year_to
    ) {
      throw ctx.fail(
        'invalid_year_range',
        `year_from (${input.year_from}) is later than year_to (${input.year_to}).`,
      );
    }
    if (Boolean(input.author) === Boolean(input.query)) {
      throw ctx.fail(
        'missing_target',
        input.author
          ? 'Both author and query were given; pass exactly one.'
          : 'Neither author nor query was given; pass exactly one.',
      );
    }

    const inspire = getInspireService();
    const call = inspire.beginCall(ctx);
    const notices: string[] = [];
    let zeroHint: string | undefined;

    let target: {
      kind: 'author' | 'query';
      authorRecid?: string;
      authorName?: string;
      query: string;
    };
    if (input.author) {
      const route = routeAuthorQuery(input.author);
      if (route.matchedAs === 'name') {
        throw ctx.fail(
          'author_not_identifier',
          `author "${errorText(input.author)}" is not a BAI, ORCID, INSPIRE ID, or author recid.`,
          { author: input.author },
        );
      }
      const resolved = await inspire.resolveAuthor(route, call);
      if (!resolved) {
        throw ctx.fail(
          'author_not_found',
          `No INSPIRE author profile matched "${errorText(input.author)}" as ${route.matchedAs}.`,
          { author: input.author, matchedAs: route.matchedAs },
        );
      }
      if (resolved.mergeNotice) notices.push(resolved.mergeNotice);
      target = {
        kind: 'author',
        authorRecid: resolved.recid,
        ...(resolved.name ? { authorName: resolved.name } : {}),
        query: `authors.recid:${resolved.recid}`,
      };
    } else {
      const sent = await prepareLiteratureQuery(query ?? '', inspire, call, (message) =>
        ctx.fail('invalid_query', message),
      );
      if (normalized?.changed) notices.push(curlyQuoteNotice(sent.query));
      notices.push(...sent.notices);
      zeroHint = sent.zeroHint;
      target = { kind: 'query', query: sent.query };
    }
    ctx.enrich.echo(target.query);

    const { summary, series } = await inspire.getCitationSummary(
      { query: target.query, excludeSelfCitations: input.exclude_self_citations, ...filters },
      call,
    );
    ctx.log.info('Citation summary computed', {
      kind: target.kind,
      matchedRecords: summary.matchedRecords,
      citeablePapers: summary.citeablePapers,
      citationsByYear: series.status,
    });

    if (summary.citeablePapers === 0) {
      notices.push(
        'No citeable papers matched; the summary is all zeros. Check the query with cern_inspire_search_literature first.',
      );
      if (input.query && containsOrcid(input.query)) {
        notices.push('Literature queries do not match ORCIDs; pass the ORCID as author instead.');
      }
    }
    if (summary.matchedRecords === 0 && zeroHint) notices.push(zeroHint);
    if (series.status === 'skipped') {
      const ignored = conjunction.format(
        series.ignoredFilters.map((f) => IGNORED_FILTER_INPUTS[f]),
      );
      notices.push(
        `Citations per year are not included: INSPIRE's per-year series ignores ${ignored}, so it would not match the filtered figures. Call again without ${ignored} for citations per year (all years, self-citations included).`,
      );
    } else if (series.status === 'too_broad') {
      const next =
        summary.matchedRecords <= REPEATABLE_SERIES_RECORDS
          ? 'Repeat this call in about 30 s, since INSPIRE may finish the count meanwhile and answer from its cache, or narrow the query text, document_types, or subjects'
          : 'Narrow the query text, document_types, or subjects for them';
      notices.push(
        `Citations per year are not included: this query matches ${summary.matchedRecords.toLocaleString('en-US')} records, and past about ${BROAD_SERIES_RECORDS.toLocaleString('en-US')} INSPIRE takes longer than ${CITATIONS_BY_YEAR_BUDGET_MS / 1000} s to count them. ${next} (year_from and year_to leave citations per year out).`,
      );
    } else if (series.status === 'failed') {
      notices.push(
        'Citations per year could not be read from INSPIRE this time; every other figure is complete. Retry this call for them.',
      );
    }
    if (notices.length > 0) ctx.enrich.notice(notices.join(' '));

    return {
      target,
      ...summary,
      ...(series.status === 'read' ? { citationsByYear: series.rows } : {}),
    };
  },

  format: (result) => {
    const t = result.target;
    const subject =
      t.authorRecid !== undefined || t.authorName !== undefined
        ? `${t.authorName ? inline(t.authorName) : '(unnamed)'}${t.authorRecid ? ` (author recid ${t.authorRecid})` : ''}`
        : undefined;
    const lines = [
      `## INSPIRE citation summary${subject ? ` — ${subject}` : ''}`,
      `**Target kind:** ${t.kind} · **Query:** ${callerEcho(t.query)}`,
      `**Matched records:** ${result.matchedRecords} · **Citeable papers:** ${result.citeablePapers}`,
      `**h-index:** ${result.hIndex.all} (all citeable) · ${result.hIndex.published} (published)`,
      '',
      '| Scope | Papers | Citations | Average citations |',
      '|:--|--:|--:|--:|',
      renderTotals('All citeable', result.all),
      renderTotals('Published', result.published),
    ];
    if (result.buckets.all.length > 0 || result.buckets.published.length > 0) {
      lines.push('', ...renderBuckets(result.buckets.all, result.buckets.published));
    }
    if (result.citationsByYear?.length === 0) {
      lines.push('', '**Citations per year:** none recorded');
    } else if (result.citationsByYear) {
      lines.push(
        '',
        "**Citations per year** — by the citing record's earliest date, self-citations included, over every matched record (citeable or not):",
        '',
        '| Year | Citations |',
        '|:--|--:|',
        ...result.citationsByYear.map((row) => `| ${row.year} | ${row.citations} |`),
      );
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
