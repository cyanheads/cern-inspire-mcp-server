/**
 * @fileoverview cern_inspire_search_literature — one page of INSPIRE-HEP
 * literature search results for INSPIRE query syntax or free text, filtered by
 * document type, subject, and year, sorted by relevance, recency, or citations.
 * @module mcp-server/tools/definitions/search-literature.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  blankAsUnset,
  curlyQuoteNotice,
  documentTypesInput,
  formatAppliedFilters,
  hasEmptyQueryField,
  hasFacetFilters,
  moreResultsNotice,
  normalizeQueryQuotes,
  pastLastPageNotice,
  RESULT_WINDOW,
  subjectsInput,
  yearFromInput,
  yearToInput,
} from '@/mcp-server/tools/inputs.js';
import { prepareLiteratureQuery } from '@/mcp-server/tools/prepare-literature-query.js';
import { getInspireService, MAX_PAGE_SIZE } from '@/services/inspire/inspire-service.js';
import type {
  FacetFilters,
  LiteratureBreakdown,
  LiteratureSearchPage,
} from '@/services/inspire/types.js';
import { callerEcho, cell, identifier, inline, quote } from '@/utils/render.js';

/** Above this many matches a query is flagged as possibly mis-parsed (Design Decisions #17). */
const BROAD_MATCH_THRESHOLD = 100_000;

/**
 * INSPIRE's short-form field operators, recognized at the start of a clause; the
 * affiliation ones are every alias INSPIRE's query parser maps to `affiliation`.
 */
const SHORT_OPERATORS = new Set([
  'a',
  'au',
  'author',
  't',
  'ti',
  'title',
  'cn',
  'collaboration',
  'j',
  'journal',
  'd',
  'date',
  'da',
  'de',
  'topcite',
  'tc',
  'eprint',
  'k',
  'keyword',
  'rn',
  'fa',
  'ac',
  'texkey',
  'primarch',
  'fulltext',
  'aff',
  'af',
  'affil',
  'affiliation',
  'inst',
  'institution',
]);

/** Tokens after which a new search clause starts. */
const CLAUSE_LEADERS = new Set(['and', 'or', 'not', 'find', 'f']);

/** A `field:value` token (`refersto:recid:1`, `affiliation-id:902725`), optionally after `(`. */
const FIELD_PREFIX = /^\(*[a-z_.][a-z_.-]*:/i;

/** An author operator (`a`, `au`, `author`, `exactauthor:`). */
const AUTHOR_OPERATOR = /(?:^|[\s(])(?:a|au|author)\s|exactauthor:/i;

/** An INSPIRE BAI-shaped token: `Jane.Doe.1`, `J.Doe.1`. */
const BAI_TOKEN = /[A-Za-z][\w'-]*\.[A-Za-z][\w'-]*\.\d+/;

/** True when the query uses a field operator rather than bare words. */
function hasFieldOperator(query: string): boolean {
  const tokens = query.trim().split(/\s+/);
  return tokens.some((token, i) => {
    if (FIELD_PREFIX.test(token)) return true;
    if (i === tokens.length - 1) return false;
    const clauseStart =
      i === 0 || token.startsWith('(') || CLAUSE_LEADERS.has(tokens[i - 1]?.toLowerCase() ?? '');
    return clauseStart && SHORT_OPERATORS.has(token.replace(/^\(+/, '').toLowerCase());
  });
}

const SORTS = ['relevance', 'mostrecent', 'mostcited'] as const;

const literatureHitSchema = z
  .object({
    recid: z.string().describe('INSPIRE literature record ID; pass to cern_inspire_get_paper.'),
    withdrawn: z
      .boolean()
      .optional()
      .describe('True when INSPIRE marks the record withdrawn; omitted otherwise.'),
    title: z
      .string()
      .describe(
        'Title as text: publisher HTML, JATS, and MathML converted (scripts as _x or ^{xy}), LaTeX left as published.',
      ),
    firstAuthor: z
      .object({
        name: z.string().describe('First author, "Surname, Given names".'),
        recid: z
          .string()
          .optional()
          .describe(
            'INSPIRE author record ID, when linked; pass as query to cern_inspire_search_authors for the profile.',
          ),
      })
      .optional()
      .describe('First author, when INSPIRE indexes one.'),
    authorCount: z
      .number()
      .optional()
      .describe('Number of authors, when INSPIRE indexes the count.'),
    collaborations: z
      .array(z.string().describe('Collaboration name.'))
      .describe('Collaborations credited on the paper; empty for most non-collaboration papers.'),
    date: z
      .string()
      .optional()
      .describe('Earliest date INSPIRE records for the paper: YYYY, YYYY-MM, or YYYY-MM-DD.'),
    documentTypes: z
      .array(z.string().describe('INSPIRE document type.'))
      .describe('INSPIRE document types.'),
    subjects: z
      .array(z.string().describe('INSPIRE subject.'))
      .describe('Distinct subjects in record order, including any beyond the requested filters.'),
    refereed: z
      .boolean()
      .optional()
      .describe('True for a refereed venue. Omitted when unrecorded.'),
    languages: z
      .array(z.string().describe('Recorded language code.'))
      .optional()
      .describe(
        'Paper languages in record order, independent of title language. Absent when unknown.',
      ),
    citationCount: z.number().describe('Citations INSPIRE counts for the paper.'),
    citationCountWithoutSelf: z
      .number()
      .optional()
      .describe('Citations excluding self-citations, when INSPIRE reports it.'),
    arxivId: z.string().optional().describe('arXiv identifier, when the paper has one.'),
    arxivCategories: z
      .array(z.string().describe('arXiv category.'))
      .describe('arXiv categories of the e-print.'),
    doi: z
      .string()
      .optional()
      .describe(
        'Primary DOI of the paper, preferring non-correction entries over erratum/addendum/editorial note and never additional material; omitted when none applies.',
      ),
    publication: z
      .string()
      .optional()
      .describe(
        'Primary publication reference ("Journal Vol (Year) pages" or its free-text form), preferring non-correction entries over erratum/addendum/editorial note and never additional material.',
      ),
    abstractSnippet: z
      .string()
      .optional()
      .describe(
        'Start of the abstract as text (arXiv-sourced when available; publisher markup converted, LaTeX left as published), up to 300 characters at a word boundary.',
      ),
    abstractTruncated: z
      .boolean()
      .optional()
      .describe(
        'True when the abstract continues past the snippet; cern_inspire_get_paper has it in full.',
      ),
  })
  .describe('One matching paper.');

type LiteratureHitOutput = z.infer<typeof literatureHitSchema>;

const breakdownCountSchema = z
  .object({
    value: z.string().describe('Facet label as INSPIRE records it.'),
    papers: z.number().describe('Matching papers carrying this value.'),
  })
  .describe('One facet bucket count.');

const breakdownSchema = z
  .object({
    totalPapers: z
      .number()
      .describe(
        'Total matching papers reported by the facets endpoint (may differ slightly from totalCount if the index updates between requests).',
      ),
    documentTypes: z
      .array(breakdownCountSchema)
      .describe(
        'Paper counts by document type, descending. Papers can carry multiple types (including published alongside article or review), so counts overlap and can sum past totalPapers.',
      ),
    subjects: z
      .array(breakdownCountSchema)
      .describe(
        'Paper counts by INSPIRE subject, descending. Papers can carry multiple subjects, so counts overlap and can sum past totalPapers.',
      ),
    years: z
      .array(
        z
          .object({
            year: z.number().describe('Four-digit earliest-date year.'),
            papers: z.number().describe('Matching papers with earliest date in this year.'),
          })
          .describe('Paper count for one year.'),
      )
      .describe(
        'Paper counts by earliest-date year in ascending order; years with zero matches are omitted. For refersto:recid:N queries, this gives filtered citing papers per year.',
      ),
    collaborations: z
      .array(breakdownCountSchema)
      .describe(
        'Top 20 collaborations by reported paper count, descending. Counts overlap and may be low. Collaborations near the cutoff can be missing or out of order.',
      ),
    collaborationsMaxUndercount: z
      .number()
      .optional()
      .describe(
        'Maximum shortfall in papers per collaboration, when positive. Counts can be low and entries near the cutoff missing or out of order even if no bound is shown.',
      ),
    arxivCategories: z
      .array(breakdownCountSchema)
      .describe(
        'Top 20 arXiv categories by reported paper count, descending. Counts overlap and may be low. Categories near the cutoff can be missing or out of order.',
      ),
    arxivCategoriesMaxUndercount: z
      .number()
      .optional()
      .describe(
        'Maximum shortfall in papers per category, when positive. Counts can be low and entries near the cutoff missing or out of order even if no bound is shown.',
      ),
    authors: z
      .array(
        z
          .object({
            recid: z
              .string()
              .describe('Pass this author recid as author to cern_inspire_get_citation_summary.'),
            name: z.string().describe('INSPIRE author display name.'),
            papers: z.number().describe('Estimated number of matching papers by this author.'),
          })
          .describe('One author in the matched set.'),
      )
      .optional()
      .describe(
        'First 20 valid authors in INSPIRE order, including any queried author. Large teams can cause ties, missing names and uncertain ranks. Omitted when unavailable or when the error bound reaches the largest count.',
      ),
    authorsMaxUndercount: z
      .number()
      .optional()
      .describe(
        'Maximum shortfall in papers per author, when positive. Counts remain estimates without a bound.',
      ),
  })
  .describe(
    'Facet breakdown over the full matched set when include_breakdown is true. Omitted when include_breakdown is false, when totalCount is 0, or when the optional facets request fails or times out.',
  );

type LiteratureBreakdownOutput = z.infer<typeof breakdownSchema>;

function renderBreakdownCounts(
  heading: string,
  labelHeader: string,
  rows: readonly { value: string; papers: number }[],
): string[] {
  if (rows.length === 0) return [`#### ${heading}`, 'None recorded.'];
  return [
    `#### ${heading}`,
    `| ${labelHeader} | Papers |`,
    '|:--|--:|',
    ...rows.map((row) => `| ${cell(row.value)} | ${row.papers} |`),
  ];
}

function renderBreakdown(breakdown: LiteratureBreakdownOutput): string[] {
  const shortfall = (bound: number | undefined, label: string) =>
    bound === undefined ? '' : ` — up to ${bound} papers short per ${label}`;
  return [
    '### Breakdown',
    `**Total papers (facets):** ${breakdown.totalPapers}`,
    "Counts across document types, subjects, collaborations, and arXiv categories overlap because papers can carry multiple labels (including published alongside other document types). Collaborations and arXiv categories are capped at INSPIRE's top 20.",
    'Collaboration and arXiv counts may be low even without a reported bound. Entries near the cutoff can be missing or out of order.',
    '',
    ...renderBreakdownCounts('Document types', 'Document type', breakdown.documentTypes),
    '',
    ...renderBreakdownCounts('Subjects', 'Subject', breakdown.subjects),
    '',
    ...(breakdown.years.length === 0
      ? ['#### Years', 'None recorded.']
      : [
          '#### Years',
          '| Year | Papers |',
          '|:--|--:|',
          ...breakdown.years.map((row) => `| ${row.year} | ${row.papers} |`),
        ]),
    '',
    ...renderBreakdownCounts(
      `Collaborations (top 20)${shortfall(breakdown.collaborationsMaxUndercount, 'collaboration')}`,
      'Collaboration',
      breakdown.collaborations,
    ),
    '',
    ...renderBreakdownCounts(
      `arXiv categories (top 20)${shortfall(breakdown.arxivCategoriesMaxUndercount, 'category')}`,
      'arXiv category',
      breakdown.arxivCategories,
    ),
    ...(breakdown.authors || breakdown.authorsMaxUndercount !== undefined
      ? [
          '',
          `#### Authors (top 20)${shortfall(breakdown.authorsMaxUndercount, 'author')}`,
          'Counts are estimates and can include the queried author. Large teams can cause ties, missing names and uncertain ranks.',
          ...(breakdown.authors
            ? [
                '| Author recid | Name | Papers |',
                '|:--|:--|--:|',
                ...breakdown.authors.map(
                  (a) => `| ${cell(a.recid)} | ${cell(a.name)} | ${a.papers} |`,
                ),
              ]
            : []),
        ]
      : []),
  ];
}

function renderHit(hit: LiteratureHitOutput, position: number): string[] {
  const lines = [`### ${position}. ${inline(hit.title) || '(untitled)'}`];
  const facts = [`**recid:** ${hit.recid}`];
  if (hit.withdrawn) facts.push('**Status:** withdrawn');
  if (hit.date) facts.push(`**Date:** ${inline(hit.date)}`);
  facts.push(
    `**Citations:** ${hit.citationCount}${
      hit.citationCountWithoutSelf === undefined
        ? ''
        : ` (${hit.citationCountWithoutSelf} without self-citations)`
    }`,
  );
  lines.push(facts.join(' · '));

  const firstAuthor = hit.firstAuthor
    ? `${inline(hit.firstAuthor.name)}${hit.firstAuthor.recid ? ` (author recid ${hit.firstAuthor.recid})` : ''}`
    : 'Not available';
  lines.push(
    `**First author:** ${firstAuthor} · **Authors:** ${hit.authorCount ?? 'Not available'}`,
  );
  if (hit.collaborations.length > 0) {
    lines.push(`**Collaborations:** ${hit.collaborations.map(inline).join(', ')}`);
  }
  if (hit.documentTypes.length > 0) {
    lines.push(`**Document types:** ${hit.documentTypes.map(inline).join(', ')}`);
  }
  if (hit.subjects.length) lines.push(`**Subjects:** ${hit.subjects.map(inline).join(', ')}`);
  if (hit.languages) lines.push(`**Languages:** ${hit.languages.map(inline).join(', ')}`);
  lines.push(
    `**Refereed:** ${hit.refereed === undefined ? 'not recorded' : hit.refereed ? 'yes' : 'no'}`,
  );

  const ids: string[] = [];
  if (hit.arxivId) {
    const categories =
      hit.arxivCategories.length > 0 ? ` (${hit.arxivCategories.map(inline).join(', ')})` : '';
    ids.push(`**arXiv:** ${identifier(hit.arxivId)}${categories}`);
  }
  if (hit.doi) ids.push(`**DOI:** ${identifier(hit.doi)}`);
  if (hit.publication) ids.push(`**Publication:** ${inline(hit.publication)}`);
  if (ids.length > 0) lines.push(ids.join(' · '));

  if (hit.abstractSnippet) {
    lines.push(
      hit.abstractTruncated
        ? '**Abstract** (truncated; cern_inspire_get_paper has it in full):'
        : '**Abstract:**',
      quote(hit.abstractSnippet),
    );
  }
  return lines;
}

export const searchLiteratureTool = tool('cern_inspire_search_literature', {
  title: 'Search INSPIRE literature',
  description:
    'Search INSPIRE-HEP papers with INSPIRE query syntax or free text, filtered by document type, subject, and year, sorted by relevance, recency, or citations. Returns one page of papers with recid, withdrawn status, title, languages, subjects, refereed status, first author, date, citation counts, arXiv ID, DOI, publication, and an abstract snippet, plus an optional facet breakdown (document types, subjects, years, up to 20 collaborations, arXiv categories and authors each, with count uncertainty) when include_breakdown is true; pass a recid to cern_inspire_get_paper for the full record or to cern_inspire_export_citations ("recid:N") for BibTeX. Empty recognized field clauses are invalid; other malformed syntax can widen or empty the match, so check an unexpectedly broad or empty result against cern_inspire_list_reference topic search_syntax. Only the first 10,000 results of a query are reachable.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(1000)
      .describe(
        'INSPIRE query syntax or free text. Common operators: "a Jane.Doe.1" or "a Doe, J" (author), "t higgs boson" (title words), "cn atlas" or "collaboration:atlas" (collaboration), "de > 2015", "topcite 500+" (cited 500+ times), "refersto:recid:451647" (papers citing a record), "citedby:recid:451647" (its references), "j Phys.Rev.Lett." (journal), "eprint 1207.7214"; combine with and/or/not. Bare words search all fields. Empty recognized field clauses such as a: or a:"" (including whitespace-only quoted values) are invalid; other syntax is passed to INSPIRE without complete grammar validation. See cern_inspire_list_reference topic search_syntax.',
      ),
    sort: blankAsUnset(z.enum(SORTS).default('relevance')).describe(
      'Result order: relevance (default), mostrecent, or mostcited.',
    ),
    document_types: documentTypesInput,
    subjects: subjectsInput,
    year_from: yearFromInput,
    year_to: yearToInput,
    page: blankAsUnset(z.number().int().min(1).default(1)).describe(
      'Page number, starting at 1. page × effective size (after clamping) may not exceed 10,000.',
    ),
    size: blankAsUnset(z.number().int().min(1).default(10)).describe(
      `Papers per page (positive integer, default 10; above ${MAX_PAGE_SIZE} uses ${MAX_PAGE_SIZE}).`,
    ),
    include_breakdown: blankAsUnset(z.boolean().default(false)).describe(
      'Also fetch facet counts over the full matched set (document types, subjects, years, up to 20 collaborations, arXiv categories and authors each, with count uncertainty) in one parallel request; default false.',
    ),
  }),
  output: z.object({
    papers: z
      .array(literatureHitSchema)
      .describe('The papers on this page, in the requested order.'),
    page: z.number().describe('The page returned.'),
    size: z.number().describe('The effective page size after clamping.'),
    hasMore: z.boolean().describe('True when INSPIRE has a further page of results.'),
    breakdown: breakdownSchema.optional(),
  }),
  enrichment: {
    totalCount: z.number().describe('Total literature records the query matched.'),
    truncated: z.boolean().describe('True when more results exist beyond this page.'),
    shown: z.number().describe('Number of papers on this page.'),
    cap: z.number().describe('The page size applied.'),
    nextPage: z
      .number()
      .optional()
      .describe(
        'The page number to request next, with the same size, when one exists within the 10,000-result window.',
      ),
    appliedFilters: z
      .string()
      .describe('Sort and filters applied, e.g. "sort=mostcited; years=2012–2015", or "none".'),
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance on an empty, very broad, or paged result, each arXiv clause sent without its version suffix, or an unavailable facet breakdown.',
      ),
  },
  enrichmentTrailer: {
    nextPage: { label: 'Next page' },
    appliedFilters: { label: 'Applied filters' },
  },
  errors: [
    {
      reason: 'beyond_result_window',
      code: JsonRpcErrorCode.ValidationError,
      when: 'page × effective size (after clamping) exceeds the 10,000 results INSPIRE serves for one query.',
      recovery:
        'Narrow the query with year_from/year_to, document_types, or tighter terms until it matches under 10,000 records, then page again with cern_inspire_search_literature.',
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
        'Give each field a value (for example "a Witten"). For one paper use refersto:recid:N or citedby:recid:N. See cern_inspire_list_reference topic search_syntax, then retry cern_inspire_search_literature.',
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
        'Retry this call in a few seconds; if it fails again, INSPIRE is likely serving an error page, so wait a minute before retrying cern_inspire_search_literature with the same page and size.',
      thrownBy: 'service',
    },
  ],

  async handler(requested, ctx) {
    const input = { ...requested, size: Math.min(requested.size, MAX_PAGE_SIZE) };
    const reduction =
      requested.size > input.size ? `size ${requested.size} reduced to ${input.size}.` : undefined;
    const filters: FacetFilters = {
      documentTypes: input.document_types,
      subjects: input.subjects,
      yearFrom: input.year_from,
      yearTo: input.year_to,
    };
    const appliedFilters = formatAppliedFilters({ sort: input.sort, ...filters });
    ctx.enrich({ truncated: false, shown: 0, cap: input.size, appliedFilters });
    ctx.enrich.total(0);

    const normalized = normalizeQueryQuotes(input.query);
    if (hasEmptyQueryField(normalized.query)) {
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
    if (input.page * input.size > RESULT_WINDOW) {
      throw ctx.fail(
        'beyond_result_window',
        `page ${input.page} × size ${input.size} reaches past the first 10,000 results, which is all INSPIRE serves for one query.`,
        { page: input.page, size: input.size },
      );
    }

    const inspire = getInspireService();
    const call = inspire.beginCall(ctx);
    const sent = await prepareLiteratureQuery(normalized.query, inspire, call, (message) =>
      ctx.fail('invalid_query', message),
    );
    const searchParams = {
      query: sent.query,
      sort: input.sort,
      page: input.page,
      size: input.size,
      ...filters,
    };
    let result: LiteratureSearchPage;
    let breakdown: LiteratureBreakdown | undefined;
    let breakdownFailed = false;
    if (input.include_breakdown) {
      const breakdownCut = new AbortController();
      const [searchOutcome, breakdownOutcome] = await Promise.allSettled([
        inspire.searchLiterature(searchParams, call).catch((error: unknown) => {
          breakdownCut.abort();
          throw error;
        }),
        inspire.getLiteratureBreakdown(sent.query, filters, call, breakdownCut.signal),
      ]);
      if (searchOutcome.status === 'rejected') throw searchOutcome.reason;
      result = searchOutcome.value;
      if (breakdownOutcome.status === 'rejected') {
        if (ctx.signal.aborted) throw breakdownOutcome.reason;
        if (result.total > 0) {
          breakdownFailed = true;
          ctx.log.warning(
            'Literature breakdown facets failed; returning search page without breakdown',
            {
              query: sent.query,
              error:
                breakdownOutcome.reason instanceof Error
                  ? breakdownOutcome.reason.message
                  : String(breakdownOutcome.reason),
            },
          );
        }
      } else if (result.total > 0) {
        breakdown = breakdownOutcome.value;
      }
    } else {
      result = await inspire.searchLiterature(searchParams, call);
    }
    ctx.enrich.total(result.total);
    ctx.enrich({ shown: result.papers.length });
    ctx.log.info('Literature search completed', {
      total: result.total,
      shown: result.papers.length,
      page: input.page,
      ...(input.include_breakdown
        ? { breakdown: breakdown ? 'read' : breakdownFailed ? 'failed' : 'omitted' }
        : {}),
    });

    const notices = [
      ...(reduction ? [reduction] : []),
      ...(normalized.changed ? [curlyQuoteNotice(sent.query)] : []),
      ...sent.notices,
    ];
    if (result.papers.length === 0) {
      notices.push(...zeroHitNotice({ ...input, query: sent.query }, result.total, filters));
      if (result.total === 0 && sent.zeroHint) notices.push(sent.zeroHint);
    } else if (result.total > BROAD_MATCH_THRESHOLD) {
      notices.push(
        `This query matched ${result.total.toLocaleString('en-US')} of INSPIRE's ~1.9 M records. INSPIRE does not reject malformed syntax (an unparsed operator widens the match), so check the query against cern_inspire_list_reference topic search_syntax.`,
      );
    }
    if (breakdownFailed) {
      notices.push(
        'Facet breakdown could not be read from INSPIRE this time; search results are complete. Retry this call for the breakdown.',
      );
    }

    if (breakdown?.authorsMaxUndercount !== undefined && !breakdown.authors) {
      notices.push(
        'Author list omitted because the error bound leaves no reliable leader. Append "and ac 1->10" only if you want to exclude larger teams.',
      );
    }

    if (result.hasMore) {
      const nextPage = input.page + 1;
      const reachable = nextPage * input.size <= RESULT_WINDOW;
      if (reachable) ctx.enrich({ nextPage });
      notices.unshift(
        reachable
          ? moreResultsNotice(nextPage, 'size', input.size)
          : 'INSPIRE serves only the first 10,000 results of a query; narrow it with year_from/year_to, document_types, or tighter terms to reach the rest.',
      );
      ctx.enrich.truncated({
        shown: result.papers.length,
        cap: input.size,
        guidance: notices.join(' '),
      });
    } else if (notices.length > 0) {
      ctx.enrich.notice(notices.join(' '));
    }

    return {
      papers: result.papers,
      page: input.page,
      size: input.size,
      hasMore: result.hasMore,
      ...(breakdown ? { breakdown } : {}),
    };
  },

  format: (result) => {
    const lines = [
      `## INSPIRE literature, page ${result.page}`,
      `**Page:** ${result.page} · **Size:** ${result.size} · **Papers on this page:** ${result.papers.length} · **More pages:** ${result.hasMore ? 'yes' : 'no'}`,
    ];
    const offset = (result.page - 1) * result.size;
    result.papers.forEach((hit, i) => {
      lines.push('', ...renderHit(hit, offset + i + 1));
    });
    if (result.breakdown) {
      lines.push('', ...renderBreakdown(result.breakdown));
    }
    return [{ type: 'text', text: lines.join('\n') }];
  },
});

/** The zero-hit notice fragments that hold for this call (design § search_literature). */
function zeroHitNotice(
  input: { page: number; query: string; size: number },
  total: number,
  filters: FacetFilters,
): string[] {
  if (total > 0) return [pastLastPageNotice(input.page, total, input.size)];
  const fragments = [`No INSPIRE literature matched "${callerEcho(input.query)}".`];
  if (hasFacetFilters(filters)) {
    fragments.push(
      `Filters narrowed the set (${formatAppliedFilters(filters)}); drop them to widen — multiple document_types or subjects must all hold.`,
    );
  }
  if (!hasFieldOperator(input.query)) {
    fragments.push(
      'Bare words search all fields; use "t WORDS" for titles or "a NAME" for authors — see cern_inspire_list_reference topic search_syntax.',
    );
  }
  if (AUTHOR_OPERATOR.test(input.query) && BAI_TOKEN.test(input.query)) {
    fragments.push(
      'Author BAIs are exact and usually spell out the first name (Jane.Doe.1, not J.Doe.1); resolve the person with cern_inspire_search_authors.',
    );
  }
  return fragments;
}
