/**
 * @fileoverview Find INSPIRE conferences and link their contributions and proceedings.
 * @module mcp-server/tools/definitions/search-conferences.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  blankAsUnset,
  curlyQuoteNotice,
  moreResultsNotice,
  normalizeQueryQuotes,
  pastLastPageNotice,
  RESULT_WINDOW,
  subjectsInput,
} from '@/mcp-server/tools/inputs.js';
import { getInspireService, MAX_PAGE_SIZE } from '@/services/inspire/inspire-service.js';
import { callerEcho, identifier, inline, printUrl } from '@/utils/render.js';

const conferenceSchema = z
  .object({
    recid: z.string().describe('INSPIRE conference record ID.'),
    cnum: z.string().optional().describe('Conference number, including any disambiguating suffix.'),
    title: z.string().optional().describe('Conference title when recorded.'),
    acronyms: z.array(z.string().describe('Conference acronym.')).describe('Recorded acronyms.'),
    series: z
      .array(
        z
          .object({
            name: z.string().optional().describe('Series name.'),
            number: z.number().optional().describe('Meeting number within this series.'),
          })
          .describe('One series membership.'),
      )
      .describe('All recorded conference series.'),
    openingDate: z.string().optional().describe('Recorded opening date.'),
    closingDate: z.string().optional().describe('Recorded closing date.'),
    addresses: z
      .array(
        z
          .object({
            cities: z.array(z.string().describe('City.')).describe('Cities at this address.'),
            country: z.string().optional().describe('Recorded country.'),
            countryCode: z.string().optional().describe('Recorded country code.'),
          })
          .describe('One conference location.'),
      )
      .describe('Locations as grouped by INSPIRE.'),
    subjects: z.array(z.string().describe('INSPIRE category.')).describe('Recorded subjects.'),
    urls: z
      .array(
        z
          .object({
            url: z.string().describe('External URL.'),
            description: z.string().optional().describe('Link description.'),
          })
          .describe('One conference link.'),
      )
      .describe('External links from the conference record.'),
    numberOfContributions: z
      .number()
      .optional()
      .describe(
        "INSPIRE's stored contribution count, which can differ from the literature search total.",
      ),
    proceedingsRecids: z
      .array(z.string().describe('INSPIRE literature recid.'))
      .describe('Proceedings records for cern_inspire_get_paper.'),
    literatureQuery: z
      .string()
      .optional()
      .describe(
        'Pass to cern_inspire_search_literature for contributions. Available when the record has a CNUM.',
      ),
  })
  .describe('One matching conference.');

function renderConference(c: z.infer<typeof conferenceSchema>, position: number) {
  const lines = [
    `### ${position}. ${c.title ? inline(c.title) : '(no recorded title)'}`,
    [
      `**recid:** ${identifier(c.recid)}`,
      c.cnum && `**CNUM:** ${identifier(c.cnum)}`,
      c.openingDate && `**Opens:** ${inline(c.openingDate)}`,
      c.closingDate && `**Closes:** ${inline(c.closingDate)}`,
    ]
      .filter(Boolean)
      .join(' · '),
  ];
  if (c.acronyms.length) lines.push(`**Acronyms:** ${c.acronyms.map(inline).join(', ')}`);
  if (c.series.length) {
    const series = c.series.map(({ name, number }) =>
      [name ? inline(name) : '(unnamed)', number].join(' ').trimEnd(),
    );
    lines.push(`**Series:** ${series.join('; ')}`);
  }
  for (const a of c.addresses) {
    const location = [...a.cities, a.country, a.countryCode].filter((s) => s !== undefined);
    lines.push(`**Location:** ${location.map(inline).join(', ')}`);
  }
  if (c.subjects.length) lines.push(`**Subjects:** ${c.subjects.map(inline).join(', ')}`);
  for (const link of c.urls) {
    lines.push(
      `**URL:** ${printUrl(link.url)}${link.description ? ` (${inline(link.description)})` : ''}`,
    );
  }
  if (c.numberOfContributions !== undefined)
    lines.push(`**Contributions (INSPIRE count):** ${c.numberOfContributions}`);
  if (c.proceedingsRecids.length)
    lines.push(`**Proceedings recids:** ${c.proceedingsRecids.map(identifier).join(', ')}`);
  if (c.literatureQuery) lines.push(`**Literature query:** ${identifier(c.literatureQuery)}`);
  return lines;
}

const dateInput = blankAsUnset(z.iso.date().optional());

/** Search one page of meetings, with no implicit date cutoff. */
export const searchConferencesTool = tool('cern_inspire_search_conferences', {
  title: 'Search INSPIRE conferences',
  description:
    'Find INSPIRE-HEP meetings by name, acronym, series, CNUM or conferenceRecid from cern_inspire_get_paper. Supply a query or at least one filter. For upcoming meetings set opening_from to today and sort to earliest. Pass a result’s literatureQuery to cern_inspire_search_literature for contributions and each proceedings recid to cern_inspire_get_paper. Page with the same limit within the first 10,000 matches.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    query: blankAsUnset(z.string().trim().max(1000).optional()).describe(
      'Name or acronym (ICHEP 2024), conference recid (2107617), CNUM (C22-07-06.1), or fielded query (series.name:"ICHEP"). Digits alone select a recid. Use opening_from and opening_to to search a year.',
    ),
    subjects: subjectsInput,
    country: blankAsUnset(
      z
        .string()
        .trim()
        .regex(/^[A-Za-z]{2}$/)
        .toUpperCase()
        .optional(),
    ).describe('ISO alpha-2 country code (e.g. CZ).'),
    opening_from: dateInput.describe('Earliest opening date, inclusive (YYYY-MM-DD).'),
    opening_to: dateInput.describe('Latest opening date, inclusive (YYYY-MM-DD).'),
    sort: blankAsUnset(z.enum(['relevance', 'earliest', 'latest']).default('relevance')).describe(
      'Order by relevance (default) or opening date, without adding a date cutoff.',
    ),
    page: blankAsUnset(z.number().int().min(1).default(1)).describe(
      'Page number starting at 1. Page times effective limit cannot exceed 10,000.',
    ),
    limit: blankAsUnset(z.number().int().min(1).default(10)).describe(
      `Meetings per page (default 10, clamped to ${MAX_PAGE_SIZE}).`,
    ),
  }),
  output: z.object({
    conferences: z
      .array(conferenceSchema)
      .describe('Conference records on this page in INSPIRE order.'),
    page: z.number().describe('The page returned.'),
    limit: z.number().describe('Effective meetings per page after clamping.'),
    hasMore: z.boolean().describe('True when INSPIRE reports a further page.'),
  }),
  enrichment: {
    totalCount: z.number().describe('Matching conference records across all pages.'),
    truncated: z.boolean().describe('True when more records follow.'),
    shown: z.number().describe('Conference records on this page.'),
    cap: z.number().describe('Effective page limit.'),
    nextPage: z
      .number()
      .optional()
      .describe('Next page with this limit within the 10,000-result window.'),
    notice: z
      .string()
      .optional()
      .describe('Query adjustments, paging guidance or suggestions for an empty result.'),
  },
  enrichmentTrailer: { nextPage: { label: 'Next page' } },
  errors: [
    {
      reason: 'missing_target',
      code: JsonRpcErrorCode.ValidationError,
      when: 'No conference query or filter was supplied.',
      recovery:
        'Supply a conference name or identifier in query, or set subjects, country, opening_from or opening_to.',
      severity: 'notice',
    },
    {
      reason: 'invalid_date_range',
      code: JsonRpcErrorCode.ValidationError,
      when: 'opening_from is later than opening_to.',
      recovery:
        'Set opening_from on or before opening_to, or omit either date to leave that bound open.',
      severity: 'notice',
    },
    {
      reason: 'beyond_result_window',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Page times effective limit exceeds 10,000.',
      recovery:
        'Narrow the conference search by country, subjects or opening dates and start again at page 1.',
      severity: 'notice',
    },
    {
      reason: 'invalid_query',
      code: JsonRpcErrorCode.ValidationError,
      when: 'INSPIRE refused a query or parameter with HTTP 400.',
      recovery:
        'Retry cern_inspire_search_conferences with a shorter query, a plain acronym or a conference recid.',
      severity: 'notice',
      thrownBy: 'service',
    },
    {
      reason: 'inspire_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'INSPIRE returned 429 after pacing and retries.',
      recovery:
        'Wait the retry-after seconds in this error, then retry with fewer calls in parallel.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'pacer_shed',
      code: JsonRpcErrorCode.RateLimited,
      when: 'The outbound queue could not start the request within the remaining budget.',
      recovery:
        'Wait the retryAfter seconds in this error and retry with fewer simultaneous INSPIRE calls.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unreadable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The INSPIRE response exceeded the byte ceiling or lacked readable conference data.',
      recovery:
        'Retry in a few seconds with a smaller limit. If the error persists, wait a minute and retry.',
      thrownBy: 'service',
    },
  ],
  async handler(input, ctx) {
    const { page, country, subjects, opening_from: openingFrom, opening_to: openingTo } = input;
    const limit = Math.min(input.limit, MAX_PAGE_SIZE);
    ctx.enrich({ truncated: false, shown: 0, cap: limit });
    ctx.enrich.total(0);
    if (!input.query && !country && !subjects?.length && !openingFrom && !openingTo) {
      throw ctx.fail('missing_target', 'A conference query or filter is required.');
    }
    if (openingFrom && openingTo && openingFrom > openingTo) {
      throw ctx.fail(
        'invalid_date_range',
        `opening_from ${openingFrom} is later than opening_to ${openingTo}.`,
      );
    }
    if (page * limit > RESULT_WINDOW) {
      throw ctx.fail(
        'beyond_result_window',
        `page ${page} × limit ${limit} reaches past the first 10,000 results.`,
        { page, limit },
      );
    }
    const normalized = input.query ? normalizeQueryQuotes(input.query) : undefined;
    const inspire = getInspireService();
    const result = await inspire.searchConferences(
      {
        query: normalized?.query,
        country,
        subjects,
        openingFrom,
        openingTo,
        sort: input.sort,
        page,
        size: limit,
      },
      inspire.beginCall(ctx),
    );
    const shown = result.conferences.length;
    ctx.enrich({ shown });
    ctx.enrich.total(result.total);
    ctx.log.info('Conference search completed', { total: result.total, shown, page });
    const notices: string[] = [];
    if (input.limit > limit) notices.push(`limit ${input.limit} reduced to ${limit}.`);
    if (normalized?.changed) notices.push(curlyQuoteNotice(result.q));
    if (!shown)
      notices.push(
        result.total > 0
          ? pastLastPageNotice(page, result.total, limit)
          : `No INSPIRE conference matched "${callerEcho(result.q)}". Try fewer words, remove a filter or widen the opening dates.`,
      );
    if (result.hasMore) {
      const nextPage = page + 1;
      const reachable = nextPage * limit <= RESULT_WINDOW;
      if (reachable) ctx.enrich({ nextPage });
      notices.unshift(
        reachable
          ? moreResultsNotice(nextPage, 'limit', limit)
          : 'INSPIRE serves only the first 10,000 results. Narrow the conference search by country or opening date.',
      );
      ctx.enrich.truncated({ shown, cap: limit, guidance: notices.join(' ') });
    } else if (notices.length) ctx.enrich.notice(notices.join(' '));
    return { conferences: result.conferences, page, limit, hasMore: result.hasMore };
  },
  format: (result) => {
    const lines = [
      `## INSPIRE conferences, page ${result.page}`,
      `**Page:** ${result.page} · **Limit:** ${result.limit} · **Conferences on this page:** ${result.conferences.length} · **More pages:** ${result.hasMore ? 'yes' : 'no'}`,
    ];
    const offset = (result.page - 1) * result.limit;
    result.conferences.forEach((c, i) => {
      lines.push('', ...renderConference(c, offset + i + 1));
    });
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
