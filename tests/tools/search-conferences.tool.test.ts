/**
 * @fileoverview Conference search through the wire contract and real service over a fake fetch.
 * @module tests/tools/search-conferences.tool.test
 */

import { type RunToolContractOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchConferencesTool } from '@/mcp-server/tools/definitions/search-conferences.tool.js';
import { describeFailureClasses } from '../fixtures/failure-suite.js';
import { hit, htmlResponse, jsonResponse, searchBody } from '../fixtures/inspire-upstream.js';
import { type ServiceHarness, startHarness, stopHarness } from '../fixtures/service-harness.js';
import { bodyText, errorEnvelope, fullText, leaves } from '../fixtures/tool-result.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);

const run = (input: Record<string, unknown>, options?: RunToolContractOptions) =>
  runToolContract(searchConferencesTool, input, options);

const prague = {
  control_number: 2107617,
  cnum: 'C24-07-17',
  titles: [{ title: '42nd International Conference on High Energy Physics' }],
  acronyms: ['ICHEP 2024'],
  opening_date: '2024-07-17',
  closing_date: '2024-07-24',
  addresses: [{ cities: ['Prague'], country: 'Czechia', country_code: 'CZ' }],
  series: [{ name: 'ICHEP', number: 42 }],
  inspire_categories: [{ term: 'Experiment-HEP' }, { term: 'Lattice' }],
  urls: [{ value: 'http://ichep2024.org', description: 'Homepage' }],
  number_of_contributions: 707,
  proceedings: [{ control_number: 3121807 }],
};

describe('cern_inspire_search_conferences', () => {
  let h: ServiceHarness;
  beforeEach(() => {
    h = startHarness();
  });
  afterEach(stopHarness);
  const route = (rows: object[] = [], options?: { total?: number; next?: boolean }) =>
    h.route(
      '/conferences',
      jsonResponse(
        searchBody(
          rows.map((row) => hit(row)),
          options,
        ),
      ),
    );
  const params = () => h.requests[0]?.params;

  it.each(['ICHEP 2024', '2107617', 'C24-07-17'])(
    'returns the Prague meeting for %s',
    async (query) => {
      route([prague]);
      const result = await run({
        query,
        country: '',
        subjects: [],
        opening_from: '',
        opening_to: '',
        page: '',
        limit: '',
        sort: '',
      });
      const meeting = {
        recid: '2107617',
        cnum: 'C24-07-17',
        title: '42nd International Conference on High Energy Physics',
        acronyms: ['ICHEP 2024'],
        openingDate: '2024-07-17',
        closingDate: '2024-07-24',
        addresses: [{ cities: ['Prague'], country: 'Czechia', countryCode: 'CZ' }],
        series: [{ name: 'ICHEP', number: 42 }],
        subjects: ['Experiment-HEP', 'Lattice'],
        urls: [{ url: 'http://ichep2024.org', description: 'Homepage' }],
        numberOfContributions: 707,
        proceedingsRecids: ['3121807'],
        literatureQuery: 'publication_info.cnum:C24-07-17',
      };
      expect(result.structuredContent).toMatchObject({
        conferences: [meeting],
        page: 1,
        limit: 10,
        totalCount: 1,
        cap: 10,
        shown: 1,
        hasMore: false,
        truncated: false,
      });
      for (const value of leaves(meeting)) expect(bodyText(result)).toContain(String(value));
      expect(params()?.has('sort')).toBe(false);
    },
  );

  it('keeps unnumbered and multiple series, addresses, zero, and absent fields distinct', async () => {
    route([
      { control_number: 3225555, acronyms: ['ICHEP 2028'], number_of_contributions: 0 },
      {
        control_number: 1388546,
        series: [
          { name: 'Rochester', number: 1 },
          { name: 'ICHEP', number: 1 },
        ],
      },
      { control_number: 1915801, cnum: 'C22-07-06.1', series: [{ name: 'ICM' }] },
      {
        control_number: 1299602,
        addresses: [
          { cities: ['Argonne'], country_code: 'US' },
          { cities: ['Batavia'], country: 'United States' },
        ],
      },
      {
        control_number: 1359006,
        proceedings: [{ control_number: 1390279 }, { control_number: 1359004 }],
      },
    ]);
    const result = await run({ query: 'ICHEP OR ICM OR ASC OR Cargese' });
    expect(result.structuredContent).toMatchObject({
      conferences: [
        { recid: '3225555', acronyms: ['ICHEP 2028'], numberOfContributions: 0, series: [] },
        {
          recid: '1388546',
          series: [
            { name: 'Rochester', number: 1 },
            { name: 'ICHEP', number: 1 },
          ],
        },
        {
          recid: '1915801',
          literatureQuery: 'publication_info.cnum:C22-07-06.1',
          series: [{ name: 'ICM' }],
        },
        {
          recid: '1299602',
          addresses: [
            { cities: ['Argonne'], countryCode: 'US' },
            { cities: ['Batavia'], country: 'United States' },
          ],
        },
        { recid: '1359006', proceedingsRecids: ['1390279', '1359004'] },
      ],
    });
    expect(result.structuredContent).not.toHaveProperty('conferences.0.literatureQuery');
    expect(result.structuredContent).not.toHaveProperty('conferences.1.numberOfContributions');
    const text = bodyText(result);
    for (const fragment of [
      'ICHEP 2028',
      'Rochester 1',
      'ICHEP 1',
      'ICM',
      'Argonne, US',
      'Batavia, United States',
      '1390279, 1359004',
      'publication_info.cnum:C22-07-06.1',
    ])
      expect(text).toContain(fragment);
    expect(text.match(/Contributions[^:\n]*:\*\* 0/g)).toHaveLength(1);
  });

  it('escapes upstream markdown and keeps conference metadata out of the query', async () => {
    route([
      {
        control_number: 42,
        titles: [{ title: '[Meeting](link)' }],
        addresses: [{ cities: ['*City*'] }],
        urls: [{ value: 'https://example.org/a b', description: '[Click](link)' }],
      },
    ]);
    const result = await run({ query: 'meeting' });
    expect(bodyText(result)).toContain('\\[Meeting\\](link)');
    expect(bodyText(result)).toContain('\\*City\\*');
    expect(bodyText(result)).toContain('\\[Click\\](link)');
    expect(bodyText(result)).toContain('https://example.org/a%20b');
    expect(result.structuredContent).toHaveProperty('conferences.0.title', '[Meeting](link)');
  });

  it.each([
    'ICHEP 2024',
    'series.name:"ICHEP" OR acronyms:/ICHEP.*/',
    'series.name:"International \\"Hiroshima\\" Symposium"',
    'titles.title:/a“b”/',
    'opening_date:[2020-01-01 TO *]',
    '東京'.repeat(500),
  ])('groups %s with intersected filters and inclusive bounds', async (query) => {
    route();
    const result = await run({
      query,
      country: 'cz',
      subjects: 'lattice,Experiment-HEP',
      opening_from: '2024-07-17',
      opening_to: '2024-07-17',
    });
    expect(params()?.get('q')).toBe(
      `(${query}) AND addresses.country_code:CZ AND inspire_categories.term:"Lattice" AND inspire_categories.term:"Experiment-HEP" AND opening_date:[2024-07-17 TO 2024-07-17]`,
    );
    expect(result.structuredContent).toMatchObject({
      conferences: [],
      shown: 0,
      totalCount: 0,
      truncated: false,
    });
    expect(fullText(result)).toContain('No INSPIRE conference');
    expect(fullText(result)).toContain('CZ');
  });

  it.each([
    [{ query: '', country: 'us' }, 'addresses.country_code:US'],
    [{ query: '   ', subjects: ['Lattice'] }, 'inspire_categories.term:"Lattice"'],
    [{ opening_from: '2024-02-29' }, 'opening_date:[2024-02-29 TO *]'],
    [{ opening_to: '1950-01-01' }, 'opening_date:[* TO 1950-01-01]'],
  ] as const)('accepts a filter alone %j', async (input, q) => {
    route();
    await run(input);
    expect(params()?.get('q')).toBe(q);
  });

  it.each([
    ['earliest', 'dateasc'],
    ['latest', 'datedesc'],
  ])('orders %s without adding a date cutoff', async (sort, upstream) => {
    route([prague], { total: 45, next: true });
    const result = await run({ query: 'series.name:“ICHEP”', sort, page: 2, limit: 1 });
    expect(params()?.get('q')).toBe('series.name:"ICHEP"');
    expect(params()?.get('sort')).toBe(upstream);
    expect(params()?.get('page')).toBe('2');
    expect(result.structuredContent).toMatchObject({
      truncated: true,
      hasMore: true,
      nextPage: 3,
      totalCount: 45,
      shown: 1,
      cap: 1,
    });
    expect(fullText(result)).toContain('request page 3 with limit 1');
    expect(fullText(result)).toContain('Curly double quotes');
    expect(bodyText(result)).toContain('### 2.');
  });

  it('does not issue an unreachable continuation at the window edge', async () => {
    route(
      Array.from({ length: 1000 }, (_, i) => ({ control_number: 1000000 + i })),
      { total: 32069, next: true },
    );
    const result = await run({ query: '*', limit: 1001, page: 10 });
    expect(params()?.get('size')).toBe('1000');
    expect(result.structuredContent).toMatchObject({
      shown: 1000,
      cap: 1000,
      limit: 1000,
      hasMore: true,
      truncated: true,
    });
    expect(result.structuredContent).not.toHaveProperty('nextPage');
    expect(fullText(result)).toContain('10,000');
    expect(fullText(result)).toContain('limit 1001 reduced to 1000');
    expect(bodyText(result)).toContain('1000999');
  });

  it('distinguishes the last page from past-end and no matches', async () => {
    h.route('/conferences', jsonResponse(searchBody([hit(prague)], { total: 41 })), { once: true });
    route([], { total: 41 });
    const last = await run({ query: 'ICHEP', page: 5 });
    expect(last.structuredContent).toMatchObject({ shown: 1, hasMore: false, truncated: false });
    expect(last.structuredContent).not.toHaveProperty('nextPage');
    const past = await run({ query: 'ICHEP', page: 6 });
    expect(past.structuredContent).toMatchObject({ shown: 0, hasMore: false, totalCount: 41 });
    expect(fullText(past)).toContain('past the last page (5)');
    expect(fullText(past)).not.toContain('No INSPIRE conference');
  });

  it.each([
    [{}, 'missing_target'],
    [{ query: ' ', subjects: [], country: '', sort: 'latest' }, 'missing_target'],
    [{ opening_from: '2024-07-18', opening_to: '2024-07-17' }, 'invalid_date_range'],
    [{ query: '*', page: 11, limit: 1001 }, 'beyond_result_window'],
  ] as const)('rejects %j with actionable guidance before I/O', async (input, reason) => {
    const result = await run(input);
    expect(errorEnvelope(result).data?.reason).toBe(reason);
    expect(fullText(result)).toContain(`reason ${reason}`);
    expect(fullText(result)).toContain('Recovery:');
    expect(h.requests).toHaveLength(0);
  });

  it.each([
    { opening_from: '2023-02-29' },
    { opening_to: '2024-04-31' },
    { opening_from: '2024-7-17' },
    { country: 'USA' },
    { country: '1Z' },
    { subjects: ['Invalid'] },
    { sort: 'dateasc' },
    { limit: 0 },
    { limit: 1.5 },
    { page: -1 },
    { query: 'a'.repeat(1001) },
  ])('refuses invalid input %j before I/O', async (input) => {
    expect((await run({ query: 'ICHEP', ...input })).isError).toBe(true);
    expect(h.requests).toHaveLength(0);
  });
});

describeFailureClasses({
  label: 'cern_inspire_search_conferences',
  contract: searchConferencesTool.errors ?? [],
  invalidQuery: true,
  path: '/api/conferences',
  run: (options) => run({ query: 'ICHEP' }, options),
  install: (harness, reply) => harness.route('/conferences', reply),
  unreadable: [
    ['an HTML page', () => htmlResponse()],
    ['truncated JSON', () => new Response('{"hits":')],
    ['JSON without the search envelope', () => jsonResponse({ hits: {} })],
    ['a conference with no usable recid', () => jsonResponse(searchBody([hit({}, 'bad')]))],
  ],
});
