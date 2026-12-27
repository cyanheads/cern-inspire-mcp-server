/**
 * @fileoverview Tests for cern_inspire_search_experiments through
 * `runToolContract` over an `InspireService` on a fake fetch: input validation
 * and blank-as-unset handling, the recid-versus-free-text query routing, the
 * required enrichment on a zero-result page, an under-cap page, and capped
 * pages, paging (the 10,000-result window, continuation from `links.next`, the
 * past-the-end notice), the lifecycle fields (the ongoing sentinel, completion dates), `format()`
 * parity with `structuredContent`, upstream text kept out of inline markdown
 * slots, and the shared upstream failure classes on the wire. No live network.
 * @module tests/tools/search-experiments.tool.test
 */

import type { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { type RunToolContractOptions, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchExperimentsTool } from '@/mcp-server/tools/definitions/search-experiments.tool.js';
import { describeFailureClasses } from '../fixtures/failure-suite.js';
import {
  emptyBody,
  experimentMetadata,
  experimentPage,
  htmlResponse,
  jsonResponse,
  omit,
} from '../fixtures/inspire-upstream.js';
import { type ServiceHarness, startHarness, stopHarness } from '../fixtures/service-harness.js';
import {
  bodyText,
  errorEnvelope,
  fullText,
  leaves,
  structured,
  type ToolResult,
} from '../fixtures/tool-result.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);

type Input = z.input<typeof searchExperimentsTool.input>;
type Output = z.infer<typeof searchExperimentsTool.output> & {
  cap: number;
  nextPage?: number;
  notice?: string;
  shown: number;
  totalCount: number;
  truncated: boolean;
};

let h: ServiceHarness;

beforeEach(() => {
  h = startHarness();
});

afterEach(() => {
  stopHarness();
});

const run = (input: Input, options?: RunToolContractOptions) =>
  runToolContract(searchExperimentsTool, input, options);

/** A call with arguments the schema's input type would not accept, as a misbehaving client sends. */
const runRaw = (input: Record<string, unknown>) => run(input as Input);

const experiment = (n: number, overrides: Parameters<typeof experimentMetadata>[0] = {}) =>
  experimentMetadata({
    control_number: 1100000 + n,
    legacy_name: `CERN-LHC-EXP${n}`,
    experiment: { value: `EXP${n}` },
    ...overrides,
  });

const pageOf = (count: number, options: { next?: boolean; total?: number } = {}) =>
  experimentPage(
    Array.from({ length: count }, (_, i) => experiment(i + 1)),
    options,
  );

const routePage = (body: unknown = pageOf(1)) => h.route('/experiments', jsonResponse(body));

const lines = (result: ToolResult) => bodyText(result).split('\n');

const params = () => h.requests[0]?.params;

/** The first ten characters of each body line: the markdown structure, not the upstream words. */
const shape = (result: ToolResult) => lines(result).map((line) => line.slice(0, 10));

const errors = searchExperimentsTool.errors ?? [];
const hint = (reason: string) => errors.find((e) => e.reason === reason)?.recovery;

describe('input', () => {
  it('advertises budgets above the result ceiling', () => {
    const schema = searchExperimentsTool.input.toJSONSchema({ io: 'input' });
    const budget = schema.properties?.limit;
    expect(budget).toMatchObject({ type: 'integer', minimum: 1 });
    expect(budget).not.toHaveProperty('maximum', 25);
    expect(searchExperimentsTool.input.safeParse({ query: 'x', limit: 1000000 }).success).toBe(
      true,
    );
  });

  it.each([
    [1, 1, false],
    [1000, 1000, false],
    [1000, 1001, true],
  ] as const)(
    'keeps the reduction notice with %i shown and %i matched',
    async (shown, total, truncated) => {
      routePage(pageOf(shown, { total, next: truncated }));
      const result = await run({ query: 'ATLAS', limit: 1001 });
      const out = structured<Output>(result);
      expect(out).toMatchObject({ cap: 1000, limit: 1000, shown, totalCount: total, truncated });
      expect(out.notice).toContain('limit 1001 reduced to 1000.');
      expect(fullText(result)).toContain('limit 1001 reduced to 1000.');
      expect(fullText(result)).toContain(`**shown:** ${shown}`);
      expect(bodyText(result)).toContain('**Limit:** 1000');
      expect(params()?.get('size')).toBe('1000');
      if (truncated) {
        expect(out.notice).toBe(
          'More results: request page 2 with limit 1000. limit 1001 reduced to 1000.',
        );
      }
      expect(out.notice).not.toContain('raise limit');
    },
  );

  it.each([1000, 1001, 1000000])(
    'accepts budget %i and discloses reductions on an empty result',
    async (requested) => {
      routePage(emptyBody());
      const result = await run({ query: 'Nobody', limit: requested });
      const out = structured<Output>(result);
      expect(out).toMatchObject({ cap: 1000, shown: 0, truncated: false });
      expect(params()?.get('size')).toBe('1000');
      if (requested > 1000) {
        expect(out.notice).toContain(`limit ${requested} reduced to 1000`);
        expect(fullText(result)).toContain(`limit ${requested} reduced to 1000`);
      }
      expect(out.notice).toContain('Nobody');
    },
  );

  it('preserves a seven-result budget on an empty response', async () => {
    routePage(emptyBody());
    const result = await run({ query: 'Nobody', limit: 7 });
    expect(structured<Output>(result)).toMatchObject({ cap: 7, shown: 0, truncated: false });
    expect(params()?.get('size')).toBe('7');
    expect(fullText(result)).toContain('Nobody');
  });

  it('applies the default limit and page and sends only q, fields, size, and page', async () => {
    routePage();

    const result = await run({ query: 'ATLAS' });

    expect(result.isError).toBeFalsy();
    expect(h.requests[0]?.path).toBe('/api/experiments');
    expect([...(h.requests[0]?.names ?? [])].sort()).toEqual(['fields', 'page', 'q', 'size']);
    expect(params()?.get('q')).toBe('ATLAS');
    expect(params()?.get('size')).toBe('5');
    expect(params()?.get('page')).toBe('1');
    expect(structured<Output>(result)).toMatchObject({ cap: 5, limit: 5, page: 1 });
  });

  it('reads a blank limit as unset', async () => {
    routePage();

    const result = await run({ query: 'ATLAS', limit: '' } as Input);

    expect(result.isError).toBeFalsy();
    expect(params()?.get('size')).toBe('5');
    expect(structured<Output>(result).cap).toBe(5);
  });

  it('trims the query before sending it', async () => {
    routePage();

    await run({ query: '   Belle II  ' });

    expect(params()?.get('q')).toBe('Belle II');
  });

  it('accepts a query of exactly 1000 characters', async () => {
    routePage();

    const result = await run({ query: 'x'.repeat(1000) });

    expect(result.isError).toBeFalsy();
    expect(params()?.get('q')).toHaveLength(1000);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a missing query', {}],
    ['an empty query', { query: '' }],
    ['a whitespace-only query', { query: '   \t ' }],
    ['a query over 1000 characters', { query: 'x'.repeat(1001) }],
    ['a boolean query', { query: true }],
    ['limit 0', { query: 'ATLAS', limit: 0 }],
    ['a negative limit', { query: 'ATLAS', limit: -1 }],
    ['a fractional limit', { query: 'ATLAS', limit: 2.5 }],
    ['a limit given as text', { query: 'ATLAS', limit: '5' }],
    ['page 0', { query: 'LHC', page: 0 }],
    ['a negative page', { query: 'LHC', page: -1 }],
    ['a fractional page', { query: 'LHC', page: 1.5 }],
    ['a page given as text', { query: 'LHC', page: '2' }],
  ])('rejects %s as InvalidParams without calling INSPIRE', async (_label, input) => {
    const result = await runRaw(input);

    const error = errorEnvelope(result);
    expect(error.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(error.data?.reason).toBe('invalid_arguments');
    expect(error.message).toContain('cern_inspire_search_experiments');
    expect(h.requests).toHaveLength(0);
  });

  it.each([
    ['limit 1', 1],
    ['limit 25', 25],
  ])('accepts %s', async (_label, limit) => {
    routePage();

    const result = await run({ query: 'ATLAS', limit });

    expect(result.isError).toBeFalsy();
    expect(params()?.get('size')).toBe(String(limit));
    expect(structured<Output>(result).cap).toBe(limit);
  });
});

describe('query routing', () => {
  it.each([
    ['a name', 'ATLAS', 'ATLAS'],
    ['a legacy name, sent as written', 'CERN-LHC-CMS', 'CERN-LHC-CMS'],
    ['a lower-case legacy name, left as written', 'cern-lhc-cms', 'cern-lhc-cms'],
    ['an accelerator', 'Tevatron', 'Tevatron'],
    ['a multi-word name', 'Belle II', 'Belle II'],
    ['an experiment recid', '1108541', 'control_number:1108541'],
    ['a recid with surrounding blanks', '  1108541 ', 'control_number:1108541'],
    ['a one-digit recid', '7', 'control_number:7'],
    ['a nine-digit recid', '123456789', 'control_number:123456789'],
    ['ten digits, which are no recid', '1234567890', '1234567890'],
    ['digits with a letter', '1108541a', '1108541a'],
    ['a name that starts with digits', '2HDM', '2HDM'],
  ])('sends %s as q=%s', async (_label, query, q) => {
    routePage();

    await run({ query });

    expect(params()?.get('q')).toBe(q);
  });

  it('accepts a recid sent as a JSON number, as some clients send it', async () => {
    routePage();

    const result = await runRaw({ query: 1108541 });

    expect(result.isError).toBeFalsy();
    expect(params()?.get('q')).toBe('control_number:1108541');
  });

  it('normalizes curly double quotes in legacy_name queries with a notice on both surfaces', async () => {
    routePage();

    const result = await run({ query: 'legacy_name:\u201cCERN-LHC-ATLAS\u201d' });

    const out = structured<Output>(result);
    expect(params()?.get('q')).toBe('legacy_name:"CERN-LHC-ATLAS"');
    expect(out.notice).toContain('Curly double quotes');
    expect(out.notice).toContain('legacy_name:"CERN-LHC-ATLAS"');
    expect(fullText(result)).toContain('Curly double quotes');
    expect(fullText(result)).toContain('legacy_name:"CERN-LHC-ATLAS"');
  });

  it('reports the name sent to INSPIRE on both surfaces', async () => {
    routePage();
    const result = await run({ query: 'NA61/SHINE' });
    expect(params()?.get('q')).toBe('NA61 SHINE');
    expect(structured<Output>(result).notice).toContain('NA61 SHINE');
    expect(fullText(result)).toContain('NA61 SHINE');
    expect(h.requests).toHaveLength(1);
  });

  it('retrieves the same page with a prose colon removed only after zero matches', async () => {
    h.route('/experiments', jsonResponse(emptyBody()), { once: true });
    routePage(pageOf(1, { total: 3, next: true }));
    const result = await run({ query: 'KEK Belle: Tokyo', page: 2, limit: 1 });
    expect(
      h.requests.map(({ params }) => [params.get('q'), params.get('page'), params.get('size')]),
    ).toEqual([
      ['KEK Belle: Tokyo', '2', '1'],
      ['KEK Belle Tokyo', '2', '1'],
    ]);
    expect(structured<Output>(result)).toMatchObject({ shown: 1, totalCount: 3, nextPage: 3 });
    expect(fullText(result)).toContain('KEK Belle Tokyo');
  });

  it.each([
    'experiment: ATLAS',
    'addresses.country_code: CH',
    'legacy_name: DUNE',
    'X: "CNRS/IN2P3"',
  ])('never substitutes free text for the field expression %s', async (query) => {
    routePage(emptyBody());
    await run({ query });
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([query]);
  });

  it('keeps a positive total when the requested page is empty', async () => {
    routePage(pageOf(0, { total: 1 }));
    const result = await run({ query: 'KEK Belle: Tokyo', page: 2, limit: 1 });
    expect(structured<Output>(result)).toMatchObject({ totalCount: 1, shown: 0 });
    expect(h.requests).toHaveLength(1);
  });

  it('folds accented Latin free text into (orig) OR (folded) in one request with a notice on both surfaces', async () => {
    // Captured shape from issue-43/captures/frejus-or.json
    routePage(
      experimentPage([
        { control_number: 1110457, legacy_name: 'FREJUS' },
        { control_number: 1108843, legacy_name: 'FREJUS-NEMO-2' },
        { control_number: 1108356, legacy_name: 'FREJUS-NEMO-3' },
      ]),
    );

    const result = await run({ query: 'Fréjus' });

    const out = structured<Output>(result);
    expect(h.requests).toHaveLength(1);
    expect(params()?.get('q')).toBe('(Fréjus) OR (Frejus)');
    expect(out.experiments.map((e) => e.legacyName)).toEqual([
      'FREJUS',
      'FREJUS-NEMO-2',
      'FREJUS-NEMO-3',
    ]);
    expect(out.notice).toContain('Frejus');
    expect(fullText(result)).toContain('Frejus');
  });

  it('rewrites a multi-entry exact legacy_name/recid list with upper-case OR and reports missing entries case-sensitively', async () => {
    // Captured shape from issue-44/captures/exp-multi-legacy-name.json
    h.route('/experiments', jsonResponse(emptyBody()), { once: true });
    routePage(
      experimentPage([
        experimentMetadata({ control_number: 1346343, legacy_name: 'DUNE' }),
        experimentMetadata({ control_number: 1108541, legacy_name: 'CERN-LHC-ATLAS' }),
      ]),
    );

    const matched = await run({ query: 'legacy_name:"CERN-LHC-ATLAS" or 1346343' });
    expect(h.requests).toHaveLength(2);
    expect(params()?.get('q')).toBe(
      'deleted_records.$ref:"https://inspirehep.net/api/experiments/1346343"',
    );
    expect(h.requests[1]?.params.get('q')).toBe(
      'legacy_name:"CERN-LHC-ATLAS" OR control_number:1346343',
    );
    expect(structured<Output>(matched).notice).toBeUndefined();

    // Leading-zero recids canonicalize so returned records match without false misses
    h = startHarness();
    h.route('/experiments', jsonResponse(emptyBody()), { once: true });
    routePage(
      experimentPage([
        experimentMetadata({ control_number: 1346343, legacy_name: 'DUNE' }),
        experimentMetadata({ control_number: 1108541, legacy_name: 'CERN-LHC-ATLAS' }),
      ]),
    );
    const padded = await run({
      query: 'legacy_name:"CERN-LHC-ATLAS" or 001346343 or control_number:001346343',
    });
    expect(h.requests[1]?.params.get('q')).toBe(
      'legacy_name:"CERN-LHC-ATLAS" OR control_number:1346343 OR control_number:1346343',
    );
    expect(structured<Output>(padded).notice).toBeUndefined();

    // Case-sensitive miss + deduplication
    h = startHarness();
    routePage(
      experimentPage([experimentMetadata({ control_number: 1346343, legacy_name: 'DUNE' })]),
    );
    const partial = await run({
      query: 'legacy_name:"cern-lhc-atlas" or legacy_name:"DUNE" or legacy_name:"cern-lhc-atlas"',
    });
    const out = structured<Output>(partial);
    expect(out.notice).toContain('legacy_name:"cern-lhc-atlas"');
    expect(out.notice?.match(/cern-lhc-atlas/g)).toHaveLength(1);
    expect(fullText(partial)).toContain('legacy_name:"cern-lhc-atlas"');

    // Scoped to legacy_name only; legacy_ICN list stays untouched
    h = startHarness();
    routePage(emptyBody());
    await run({ query: 'legacy_ICN:"Tokyo U." or legacy_ICN:"CERN"' });
    expect(params()?.get('q')).toBe('legacy_ICN:"Tokyo U." or legacy_ICN:"CERN"');

    // Free text with `or` stays untouched
    h = startHarness();
    routePage(emptyBody());
    await run({ query: 'Detector or Collider' });
    expect(params()?.get('q')).toBe('Detector or Collider');
  });

  it('suppresses the missing-entry notice when hasMore is true or page > 1', async () => {
    routePage(
      experimentPage([experimentMetadata({ control_number: 1346343, legacy_name: 'DUNE' })], {
        next: true,
        total: 2,
      }),
    );
    const paged = structured<Output>(
      await run({ query: 'legacy_name:"CERN-LHC-ATLAS" OR legacy_name:"DUNE"', limit: 1 }),
    );
    expect(paged.notice).toBe('More results: request page 2 with limit 1.');

    h = startHarness();
    routePage(
      experimentPage([experimentMetadata({ control_number: 1346343, legacy_name: 'DUNE' })], {
        total: 2,
      }),
    );
    const page2 = structured<Output>(
      await run({ query: 'legacy_name:"CERN-LHC-ATLAS" OR legacy_name:"DUNE"', page: 2 }),
    );
    expect(page2.notice).toBeUndefined();
  });
});

describe('declared error contracts', () => {
  it('declares the window reason and the four shared reasons, with tool-specific recovery text', () => {
    expect(errors.map((e) => e.reason)).toEqual([
      'beyond_result_window',
      'invalid_query',
      'inspire_rate_limited',
      'pacer_shed',
      'upstream_unreadable',
    ]);
    for (const reason of ['beyond_result_window', 'invalid_query']) {
      expect(errors.find((e) => e.reason === reason)).toMatchObject({
        code: JsonRpcErrorCode.ValidationError,
        severity: 'notice',
      });
      expect(hint(reason)).toContain('cern_inspire_search_experiments');
    }
    expect(hint('upstream_unreadable')).toContain('cern_inspire_search_experiments');
  });

  it('routes an unreadable body to a later retry of the same page and limit, never a smaller limit that shifts the page', () => {
    expect(hint('upstream_unreadable')).toBe(
      'Retry this call in a few seconds; if it fails again, INSPIRE is likely serving an error page, so wait a minute before retrying cern_inspire_search_experiments with the same page and limit.',
    );
  });

  it('routes a page past the window to a narrower query, never a retry of the same page', () => {
    expect(hint('beyond_result_window')).toBe(
      'Narrow the query with a more specific name, legacy name, or accelerator until it matches under 10,000 records, then page again with cern_inspire_search_experiments.',
    );
  });

  it('spells the recovery placeholders in capitals, which survive a markdown-to-HTML render', () => {
    for (const { reason } of errors) expect(hint(reason)).not.toMatch(/<[A-Za-z]/);
  });
});

describe('next-step descriptions', () => {
  it('names the affid:N query a host institution recid feeds', () => {
    const description =
      searchExperimentsTool.output.shape.experiments.element.shape.institutions.element.shape.recid
        .description ?? '';

    expect(description).toContain('affid:N');
    expect(description).toContain('cern_inspire_search_literature');
    expect(description).toContain('cern_inspire_get_citation_summary');
  });

  it('documents multi-entry OR exact lists and accent folding in descriptions', () => {
    expect(searchExperimentsTool.description).toContain('legacy_name:"NAME"');
    expect(searchExperimentsTool.description).toContain('OR');
    expect(searchExperimentsTool.description).toContain('ASCII');
    expect(searchExperimentsTool.description).toContain('accented');
    expect(searchExperimentsTool.input.shape.query.description).toContain('legacy_name:"NAME"');
    expect(searchExperimentsTool.input.shape.query.description).toContain('OR');
  });

  it('describes numberOfPapers as a stored count that can differ from the literatureQuery match, either way', () => {
    const description =
      searchExperimentsTool.output.shape.experiments.element.shape.numberOfPapers.description ?? '';

    expect(description).toBe(
      "INSPIRE's stored paper count; it can differ from the number of records literatureQuery matches.",
    );
  });
});

describe('required enrichment', () => {
  it('writes every required field on a zero-result page', async () => {
    routePage(emptyBody());

    const result = await run({ query: 'Zzzz' });

    const out = structured<Output>(result);
    expect(out).toMatchObject({
      experiments: [],
      page: 1,
      limit: 5,
      hasMore: false,
      totalCount: 0,
      truncated: false,
      shown: 0,
      cap: 5,
    });
    expect(out.nextPage).toBeUndefined();
    expect(out.notice).toBeTypeOf('string');
    expect(fullText(result)).toContain('**0 total**');
    expect(bodyText(result)).toBe(
      [
        '## INSPIRE experiments, page 1',
        '**Page:** 1 · **Limit:** 5 · **Experiments on this page:** 0 · **More pages:** no',
      ].join('\n'),
    );
  });

  it('writes every required field on an under-cap page and sets no notice', async () => {
    routePage(pageOf(3));

    const result = await run({ query: 'LHC', limit: 10 });

    const out = structured<Output>(result);
    expect(out.experiments).toHaveLength(3);
    expect(out).toMatchObject({ totalCount: 3, truncated: false, shown: 3, cap: 10 });
    expect(out.notice).toBeUndefined();
    expect(fullText(result)).toContain('**3 total**');
  });

  it('keeps a page of exactly limit records under the cap when nothing else matched', async () => {
    routePage(pageOf(5));

    const out = structured<Output>(await run({ query: 'LHC', limit: 5 }));

    expect(out).toMatchObject({ shown: 5, cap: 5, truncated: false, totalCount: 5 });
    expect(out.notice).toBeUndefined();
  });

  it.each([5, 25])(
    'offers the next page rather than a larger limit when limit %i leaves more records',
    async (limit) => {
      routePage(pageOf(limit, { next: true, total: 333 }));

      const result = await run({ query: 'neutrino', limit });

      const out = structured<Output>(result);
      expect(out).toMatchObject({ truncated: true, shown: limit, cap: limit, totalCount: 333 });
      expect(out.notice).toBe(`More results: request page 2 with limit ${limit}.`);
      expect(fullText(result)).toContain(out.notice as string);
    },
  );

  it('reports the match total, not the page length, as totalCount', async () => {
    routePage(pageOf(2, { total: 2 }));

    const out = structured<Output>(await run({ query: 'LHC' }));

    expect(out).toMatchObject({ totalCount: 2, shown: 2, truncated: false });
  });
});

describe('paging', () => {
  /** Records numbered from `first`, so a later page carries its own recids and names. */
  const rows = (first: number, count: number) =>
    Array.from({ length: count }, (_, i) => experiment(first + i));

  const pageParam = (n = 0) => h.requests[n]?.params.get('page');

  it("returns the first page's rows when no page is given", async () => {
    routePage(pageOf(3, { total: 3 }));

    const out = structured<Output>(await run({ query: 'LHC' }));

    expect(out.experiments.map((e) => e.recid)).toEqual(['1100001', '1100002', '1100003']);
    expect(out).toMatchObject({ shown: 3, cap: 5, totalCount: 3, truncated: false });
    expect(params()?.get('size')).toBe('5');
  });

  it('sends page 1 for an omitted or blank page, returns the same rows, and echoes it on both surfaces', async () => {
    routePage(pageOf(3, { total: 3 }));

    const omitted = await run({ query: 'LHC' });
    const blank = await run({ query: 'LHC', page: '' } as Input);

    expect([pageParam(0), pageParam(1)]).toEqual(['1', '1']);
    expect(structured<Output>(blank).experiments).toEqual(structured<Output>(omitted).experiments);
    for (const result of [omitted, blank]) {
      expect(structured<Output>(result)).toMatchObject({ page: 1, limit: 5, hasMore: false });
      expect(bodyText(result)).toContain('## INSPIRE experiments, page 1');
    }
  });

  it('sends the requested page with the limit as its size, for a recid lookup too', async () => {
    routePage(pageOf(1));

    await run({ query: 'neutrino', page: 3, limit: 7 });
    await run({ query: '1108541', page: 2 });

    expect([pageParam(0), h.requests[0]?.params.get('size')]).toEqual(['3', '7']);
    expect([pageParam(1), h.requests[1]?.params.get('q')]).toEqual(['2', 'control_number:1108541']);
  });

  it("leaves INSPIRE's last page untruncated: hasMore follows links.next, not the match total", async () => {
    routePage(experimentPage(rows(326, 8), { total: 333 }));

    const result = await run({ query: 'neutrino', page: 14, limit: 25 });

    const out = structured<Output>(result);
    expect(out).toMatchObject({
      page: 14,
      limit: 25,
      hasMore: false,
      truncated: false,
      shown: 8,
      totalCount: 333,
    });
    expect(out.nextPage).toBeUndefined();
    expect(out.notice).toBeUndefined();
    expect(fullText(result)).not.toContain('Next page');
  });

  it('marks a page with a next link truncated and points at the next page', async () => {
    routePage(pageOf(5, { next: true, total: 333 }));

    const result = await run({ query: 'neutrino' });

    const out = structured<Output>(result);
    expect(out).toMatchObject({
      page: 1,
      limit: 5,
      hasMore: true,
      truncated: true,
      shown: 5,
      cap: 5,
      totalCount: 333,
      nextPage: 2,
      notice: 'More results: request page 2 with limit 5.',
    });
    expect(fullText(result)).toContain('**Next page:** 2');
    expect(fullText(result)).toContain('More results: request page 2 with limit 5.');
    expect(bodyText(result)).toContain('**More pages:** yes');
  });

  it('counts the next page from the requested page', async () => {
    routePage(experimentPage(rows(301, 25), { next: true, total: 333 }));

    const out = structured<Output>(await run({ query: 'neutrino', page: 13, limit: 25 }));

    expect(out.nextPage).toBe(14);
    expect(out.notice).toBe('More results: request page 14 with limit 25.');
    expect(pageParam()).toBe('13');
  });

  it('names the limit in the next-page notice, so sending exactly what it says keeps limit 25 rather than the default 5', async () => {
    routePage(pageOf(25, { next: true, total: 333 }));

    const result = await run({ query: 'neutrino', limit: 25 });
    const recipe = /request page (\d+) with limit (\d+)\./.exec(
      structured<Output>(result).notice ?? '',
    );
    await run({ query: 'neutrino', page: Number(recipe?.[1]), limit: Number(recipe?.[2]) });

    expect(recipe?.slice(1)).toEqual(['2', '25']);
    expect(fullText(result)).toContain(recipe?.[0]);
    expect(h.requests.map((r) => [r.params.get('page'), r.params.get('size')])).toEqual([
      ['1', '25'],
      ['2', '25'],
    ]);
    expect(searchExperimentsTool.enrichment?.nextPage?.description).toContain('same limit');
  });

  it('reports a page past the end alone: the query did match', async () => {
    routePage(experimentPage([], { total: 333 }));

    const result = await run({ query: 'neutrino', page: 15, limit: 25 });

    const out = structured<Output>(result);
    expect(out).toMatchObject({
      experiments: [],
      shown: 0,
      totalCount: 333,
      truncated: false,
      hasMore: false,
    });
    expect(out.nextPage).toBeUndefined();
    expect(out.notice).toBe('Page 15 is past the last page (14); request a lower page.');
    expect(fullText(result)).toContain(out.notice as string);
    expect(fullText(result)).not.toContain('No INSPIRE experiment matched');
  });

  it('numbers the last page from the effective limit when a reduced limit runs past the end', async () => {
    routePage(experimentPage([], { total: 2001 }));

    const result = await run({ query: 'LHC', page: 4, limit: 1001 });
    const out = structured<Output>(result);

    expect(out.notice).toBe(
      'limit 1001 reduced to 1000. Page 4 is past the last page (3); request a lower page.',
    );
    expect(fullText(result)).toContain(out.notice as string);
  });

  it('gives the zero-hit notice, not the past-the-end one, when nothing matched on a later page', async () => {
    routePage(emptyBody());

    const out = structured<Output>(await run({ query: 'Zzzz', page: 3 }));

    expect(out.notice?.startsWith('No INSPIRE experiment matched "Zzzz". ')).toBe(true);
    expect(out.notice).not.toContain('past the last page');
  });

  it('fails page × limit over 10,000 as beyond_result_window, before any request', async () => {
    const result = await run({ query: 'neutrino', page: 401, limit: 25 });

    const error = errorEnvelope(result);
    expect(error.code).toBe(JsonRpcErrorCode.ValidationError);
    expect(error.data?.reason).toBe('beyond_result_window');
    expect(error.data).toMatchObject({ page: 401, limit: 25 });
    expect(error.message).toContain('page 401 × limit 25');
    expect(error.data?.recovery?.hint).toBe(hint('beyond_result_window'));
    expect(fullText(result)).toContain('reason beyond_result_window');
    expect(fullText(result)).toContain(`Recovery: ${hint('beyond_result_window')}`);
    expect(h.requests).toHaveLength(0);
  });

  it.each([
    [400, 25, false],
    [401, 25, true],
    [2000, 5, false],
    [2001, 5, true],
    [10_000, 1, false],
    [10_001, 1, true],
  ])('page %i × limit %i: past the window is %s', async (page, limit, rejected) => {
    routePage(emptyBody());

    const result = await run({ query: 'LHC', page, limit });

    expect(result.isError === true).toBe(rejected);
    expect(h.requests).toHaveLength(rejected ? 0 : 1);
  });

  it('checks the window against the effective limit, not the requested one', async () => {
    routePage(pageOf(1, { total: 20_000 }));

    const allowed = await run({ query: 'LHC', page: 10, limit: 1001 });
    const refused = await run({ query: 'LHC', page: 11, limit: 1_000_000 });

    expect(allowed.isError).toBeFalsy();
    expect(structured<Output>(allowed).notice).toContain('limit 1001 reduced to 1000.');
    expect(h.requests[0]?.params.get('size')).toBe('1000');
    expect(errorEnvelope(refused).data).toMatchObject({
      reason: 'beyond_result_window',
      page: 11,
      limit: 1000,
    });
    expect(h.requests).toHaveLength(1);
  });

  it('withholds a next page that would cross the window, under a reduced limit too, and says to narrow', async () => {
    routePage(experimentPage(rows(9001, 1000), { next: true, total: 20_000 }));

    const result = await run({ query: 'LHC', page: 10, limit: 1_000_000 });

    const out = structured<Output>(result);
    expect(out).toMatchObject({
      truncated: true,
      hasMore: true,
      shown: 1000,
      cap: 1000,
      limit: 1000,
    });
    expect(out.nextPage).toBeUndefined();
    expect(out.notice).toBe(
      'INSPIRE serves only the first 10,000 results of a query; narrow it with a more specific name, legacy name, or accelerator to reach the rest. limit 1000000 reduced to 1000.',
    );
    expect(fullText(result)).not.toContain('Next page');
  });

  it('offers the last reachable next page at the 10,000-result window edge', async () => {
    routePage(experimentPage(rows(9951, 25), { next: true, total: 20_000 }));

    const out = structured<Output>(await run({ query: 'LHC', page: 399, limit: 25 }));

    expect(out.nextPage).toBe(400);
    expect(out.notice).toBe('More results: request page 400 with limit 25.');
  });

  it('names the page and numbers rows from (page − 1) × limit + 1 in content[]', async () => {
    routePage(experimentPage(rows(11, 2), { next: true, total: 40 }));

    const result = await run({ query: 'LHC', page: 3, limit: 5 });

    const text = bodyText(result);
    expect(text).toContain('## INSPIRE experiments, page 3');
    expect(text).toContain(
      '**Page:** 3 · **Limit:** 5 · **Experiments on this page:** 2 · **More pages:** yes',
    );
    expect(lines(result).filter((line) => line.startsWith('### '))).toEqual([
      '### 11. CERN-LHC-EXP11 — EXP11',
      '### 12. CERN-LHC-EXP12 — EXP12',
    ]);
    expect(structured<Output>(result)).toMatchObject({ page: 3, limit: 5, hasMore: true });
  });

  it('numbers rows from the effective limit when the requested one was reduced', async () => {
    routePage(experimentPage(rows(1001, 1), { total: 1001 }));

    const result = await run({ query: 'LHC', page: 2, limit: 1001 });

    expect(bodyText(result)).toContain('**Page:** 2 · **Limit:** 1000');
    expect(bodyText(result)).toContain('### 1001. CERN-LHC-EXP1001 — EXP1001');
  });
});

describe('zero-hit notice', () => {
  it('names the query, then points at the common name, the accelerator, and literature search', async () => {
    routePage(emptyBody());

    const text = structured<Output>(await run({ query: 'Zzzz' })).notice ?? '';

    expect(text.startsWith('No INSPIRE experiment matched "Zzzz". ')).toBe(true);
    expect(text).toContain('collaboration');
    expect(text).toContain('accelerator');
    expect(text).toContain('cern_inspire_search_literature');
  });

  it('spells the collaboration placeholder in capitals on both surfaces, never as an HTML-shaped tag', async () => {
    routePage(emptyBody());

    const result = await run({ query: 'Zzzz' });

    const text = structured<Output>(result).notice ?? '';
    expect(text).toContain('using "collaboration:NAME".');
    expect(text).not.toMatch(/<[A-Za-z]|&[a-z]+;/);
    expect(fullText(result)).toContain('using "collaboration:NAME".');
    expect(fullText(result)).not.toMatch(/<[A-Za-z]/);
  });

  it('names a recid that matches no experiment record, without name advice, on both surfaces', async () => {
    h.route('/experiments/999999999', new Response(null, { status: 404 }));
    routePage(emptyBody());

    const result = await run({ query: '999999999' });

    const notice =
      'No INSPIRE experiment record has recid 999999999; search by experiment, collaboration, or accelerator name instead.';
    expect(structured<Output>(result).notice).toBe(notice);
    expect(fullText(result)).toContain(notice);
    expect(fullText(result)).not.toContain('common name');
  });

  it('echoes the query through callerEcho(): newlines flatten and brackets are escaped', async () => {
    routePage(emptyBody());

    const result = await run({ query: 'ATLAS\r\n# injected\n[x](http://evil) <b>' });

    const text = structured<Output>(result).notice ?? '';
    expect(text).not.toMatch(/[\r\n]/);
    expect(text).toContain('ATLAS # injected \\[x\\](http://evil) &lt;b>');
    expect(fullText(result)).not.toMatch(/^# injected/m);
  });

  it('echoes a wildcard query as written on both surfaces, so it can be sent again', async () => {
    routePage(emptyBody());

    const result = await run({ query: 'CERN-LHC-*' });

    expect(structured<Output>(result).notice).toMatch(
      /^No INSPIRE experiment matched "CERN-LHC-\*"\. /,
    );
    expect(fullText(result)).toContain('No INSPIRE experiment matched "CERN-LHC-*". ');
  });

  it('still escapes a link-shaped query in the content[] echo', async () => {
    routePage(emptyBody());

    const result = await run({ query: '[x](javascript:alert(1))' });

    expect(fullText(result)).toContain('"\\[x\\](javascript:alert(1))"');
    expect(fullText(result)).not.toContain('[x](');
  });
});

describe('lifecycle fields', () => {
  const only = async (
    overrides: Parameters<typeof experimentMetadata>[0],
    drop: ('date_started' | 'date_completed')[] = [],
  ) => {
    h = startHarness();
    routePage(experimentPage([omit(experimentMetadata(overrides), ...drop)]));
    const result = await run({ query: 'ATLAS' });
    return { result, record: structured<Output>(result).experiments[0] };
  };

  it('turns the 9999 sentinel into ongoing: true and no completion date', async () => {
    const { result, record } = await only({ date_started: '2009', date_completed: '9999' });

    expect(record?.ongoing).toBe(true);
    expect(record).not.toHaveProperty('dateCompleted');
    expect(record?.dateStarted).toBe('2009');
    expect(bodyText(result)).toContain('**Dates:** started 2009 · **Ongoing:** yes');
    expect(bodyText(result)).not.toContain('9999');
  });

  it('keeps a real completion date and marks the experiment finished', async () => {
    const { result, record } = await only({
      date_proposed: '1984',
      date_approved: '1987',
      date_started: '1992',
      date_completed: '2011-09-30',
    });

    expect(record).toMatchObject({
      dateProposed: '1984',
      dateApproved: '1987',
      dateStarted: '1992',
      dateCompleted: '2011-09-30',
      ongoing: false,
    });
    expect(bodyText(result)).toContain(
      '**Dates:** proposed 1984 · approved 1987 · started 1992 · completed 2011-09-30 · **Ongoing:** no',
    );
  });

  it('says Not available for a record with no dates and leaves ongoing unknown', async () => {
    const { result, record } = await only({}, ['date_started', 'date_completed']);

    expect(record).not.toHaveProperty('ongoing');
    expect(bodyText(result)).toContain('**Dates:** Not available · **Ongoing:** not recorded');
  });

  it.each<
    [
      string,
      Parameters<typeof experimentMetadata>[0],
      ('date_started' | 'date_completed')[],
      string,
    ]
  >([
    [
      'only a proposal date',
      { date_proposed: '2015' },
      ['date_started', 'date_completed'],
      'proposed 2015',
    ],
    ['only a start date', { date_started: '2020-01-01' }, ['date_completed'], 'started 2020-01-01'],
  ])(
    'leaves ongoing unknown for a record with %s and no completion date, never inferring it',
    async (_label, dates, drop, rendered) => {
      const { result, record } = await only(dates, drop);

      expect(record).not.toHaveProperty('ongoing');
      expect(record).not.toHaveProperty('dateCompleted');
      expect(result.structuredContent).toEqual(expect.schemaMatching(searchExperimentsTool.output));
      expect(bodyText(result)).toContain(`**Dates:** ${rendered} · **Ongoing:** not recorded`);
    },
  );

  it("echoes INSPIRE's stored paper count with the label that says it is INSPIRE's", async () => {
    const { result, record } = await only({ number_of_papers: 18497 });

    expect(record?.numberOfPapers).toBe(18497);
    expect(bodyText(result)).toContain('**Papers (INSPIRE count):** 18497');
  });

  it('prints a paper count of zero rather than dropping it', async () => {
    const { result, record } = await only({ number_of_papers: 0 });

    expect(record?.numberOfPapers).toBe(0);
    expect(bodyText(result)).toContain('**Papers (INSPIRE count):** 0');
  });

  it('builds the literature query from the legacy name', async () => {
    const { result, record } = await only({ legacy_name: 'CERN-LHC-ATLAS' });

    expect(record?.literatureQuery).toBe('accelerator_experiments.legacy_name:"CERN-LHC-ATLAS"');
    expect(bodyText(result)).toContain(
      '**Literature query:** accelerator_experiments.legacy_name:"CERN-LHC-ATLAS"',
    );
  });
});

describe('records and format() parity', () => {
  it('lists linked phases in order without following links or widening the literature query', async () => {
    routePage(
      experimentPage([
        {
          control_number: 1109214,
          legacy_name: 'FNAL-E-0740',
          related_records: [
            {
              record: { $ref: 'https://inspirehep.net/api/experiments/1110315' },
              relation: 'successor',
            },
            {
              record: { $ref: 'https://inspirehep.net/experiments/1108251' },
              relation: 'predecessor',
            },
            { record: { $ref: 'https://inspirehep.net/experiments/1346343/' }, relation: 'parent' },
            {
              record: { $ref: 'https://inspirehep.net/api/experiments/1109214' },
              relation: 'commented',
            },
            { record: { $ref: 'https://inspirehep.net/api/experiments/123' } },
            { record: { $ref: 'https://inspirehep.net/api/experiments/456' }, relation: '[type]' },
          ],
        },
      ]),
    );
    const result = await run({ query: '1109214' });
    const [record] = structured<Output>(result).experiments;
    expect(record?.relatedRecords).toEqual([
      { recid: '1110315', relation: 'successor' },
      { recid: '1108251', relation: 'predecessor' },
      { recid: '1346343', relation: 'parent' },
      { recid: '1109214', relation: 'commented' },
      { recid: '123' },
      { recid: '456', relation: '[type]' },
    ]);
    expect(record?.literatureQuery).toBe('accelerator_experiments.legacy_name:"FNAL-E-0740"');
    expect(bodyText(result)).toContain(
      '**Related experiment recids:** successor 1110315; predecessor 1108251; parent 1346343; commented 1109214; 123 (no relation type); \\[type\\] 456',
    );
    expect(h.requests).toHaveLength(1);
  });

  const rich = () =>
    experimentMetadata({
      long_name: 'A Toroidal LHC ApparatuS',
      inspire_classification: ['Collider Experiments|Hadrons|p p'],
      project_type: ['experiment', 'collaboration'],
      date_proposed: '1992',
      date_approved: '1996',
      institutions: [
        { value: 'CERN', record: { $ref: 'https://inspirehep.net/api/institutions/902725' } },
        { value: 'Example Institute' },
      ],
      urls: [{ value: 'https://example.org/atlas', description: 'Home page' }],
      name_variants: ['ATLAS Experiment', 'A Toroidal LHC Apparatus'],
      core: true,
    });

  it('returns each record in the schema shape and renders every value into content[]', async () => {
    routePage(experimentPage([rich(), experiment(2)]));

    const result = await run({ query: 'ATLAS' });

    const out = structured<Output>(result);
    expect(out).toEqual(expect.schemaMatching(searchExperimentsTool.output));
    const text = bodyText(result);
    for (const leaf of leaves(out.experiments)) expect(text).toContain(String(leaf));
  });

  it('renders the facts of one record into labelled lines', async () => {
    routePage(experimentPage([rich()]));

    const text = bodyText(await run({ query: 'ATLAS' }));

    expect(text).toContain('## INSPIRE experiments, page 1');
    expect(text).toContain(
      '**Page:** 1 · **Limit:** 5 · **Experiments on this page:** 1 · **More pages:** no',
    );
    expect(text).toContain('### 1. CERN-LHC-ATLAS — ATLAS');
    expect(text).toContain(
      '**recid:** 1108541 · **Short name:** ATLAS · **Accelerator:** LHC · **Papers (INSPIRE count):** 18497 · **Core:** yes',
    );
    expect(text).toContain('**Long name:** A Toroidal LHC ApparatuS');
    expect(text).toContain('**Collaboration:** ATLAS (subgroups: ATLAS Higgs Working Group)');
    expect(text).toContain('**Institutions:** CERN (institution recid 902725); Example Institute');
    expect(text).toContain('**Classification:** Collider Experiments|Hadrons|p p');
    expect(text).toContain('**Project types:** experiment, collaboration');
    expect(text).toContain('**Name variants:** ATLAS Experiment, A Toroidal LHC Apparatus');
    expect(text).toContain('**URLs:**\n- https://example.org/atlas — Home page');
    expect(text).toContain('**Description:**\n> A general-purpose detector at the LHC.');
  });

  it('numbers records in relevance order', async () => {
    routePage(pageOf(3));

    const result = await run({ query: 'LHC' });

    expect(structured<Output>(result).experiments.map((e) => e.legacyName)).toEqual([
      'CERN-LHC-EXP1',
      'CERN-LHC-EXP2',
      'CERN-LHC-EXP3',
    ]);
    expect(lines(result).filter((line) => line.startsWith('### '))).toEqual([
      '### 1. CERN-LHC-EXP1 — EXP1',
      '### 2. CERN-LHC-EXP2 — EXP2',
      '### 3. CERN-LHC-EXP3 — EXP3',
    ]);
  });

  it('prints a core flag of false as no, and a collaboration without subgroups plainly', async () => {
    routePage(
      experimentPage([
        experimentMetadata({ core: false, collaboration: { value: 'ATLAS', subgroup_names: [] } }),
      ]),
    );

    const text = bodyText(await run({ query: 'ATLAS' }));

    expect(text).toContain('**Core:** no');
    expect(text).toContain('**Collaboration:** ATLAS\n');
    expect(text).not.toContain('subgroups');
  });

  it('renders a sparse record without inventing sections or values', async () => {
    routePage(
      experimentPage([{ control_number: 5, legacy_name: 'FNAL-E-0001', date_completed: '1975' }]),
    );

    const result = await run({ query: 'FNAL-E-0001' });

    const [only] = structured<Output>(result).experiments;
    expect(only).toEqual({
      recid: '5',
      legacyName: 'FNAL-E-0001',
      institutions: [],
      classification: [],
      projectTypes: [],
      dateCompleted: '1975',
      ongoing: false,
      urls: [],
      nameVariants: [],
      relatedRecords: [],
      literatureQuery: 'accelerator_experiments.legacy_name:"FNAL-E-0001"',
    });
    expect(bodyText(result)).toBe(
      [
        '## INSPIRE experiments, page 1',
        '**Page:** 1 · **Limit:** 5 · **Experiments on this page:** 1 · **More pages:** no',
        '',
        '### 1. FNAL-E-0001',
        '**recid:** 5',
        '**Dates:** completed 1975 · **Ongoing:** no',
        '**Literature query:** accelerator_experiments.legacy_name:"FNAL-E-0001"',
      ].join('\n'),
    );
  });

  it('labels a record without a legacy name', async () => {
    routePage(experimentPage([{ control_number: 6, experiment: { value: 'Nameless' } }]));

    const result = await run({ query: '6' });

    expect(structured<Output>(result).experiments[0]?.legacyName).toBe('');
    expect(bodyText(result)).toContain('### 1. (no legacy name) — Nameless');
  });

  it('renders no content blocks other than text', async () => {
    routePage(pageOf(1));

    const result = await run({ query: 'ATLAS' });

    expect(result.content.every((block) => block.type === 'text')).toBe(true);
  });
});

describe('upstream text stays out of inline markdown slots', () => {
  const NEL = String.fromCharCode(0x85);
  const LS = String.fromCharCode(0x2028);
  const attack = '\r\n# Injected heading\n**Core:** forged';

  const record = (decorate: (text: string) => string) =>
    experimentMetadata({
      legacy_name: decorate('CERN-LHC-ATLAS'),
      experiment: { value: decorate('ATLAS'), short_name: decorate('ATL') },
      long_name: decorate('A Toroidal LHC ApparatuS'),
      accelerator: { value: decorate('LHC') },
      collaboration: {
        value: decorate('ATLAS'),
        subgroup_names: [decorate('Higgs Working Group')],
      },
      institutions: [{ value: decorate('CERN') }],
      inspire_classification: [decorate('Collider Experiments|Hadrons|p p')],
      project_type: [decorate('experiment')],
      date_proposed: decorate('1992'),
      date_approved: decorate('1996'),
      date_started: decorate('2009'),
      date_completed: decorate('2040'),
      urls: [{ value: 'https://example.org/atlas', description: decorate('Home page') }],
      name_variants: [decorate('ATLAS Experiment')],
    });

  const render = async (decorate: (text: string) => string) => {
    h = startHarness();
    routePage(experimentPage([record(decorate)]));
    return run({ query: 'ATLAS' });
  };

  it('keeps the markdown structure of a benign record when every inline field carries line breaks', async () => {
    const benign = await render((text) => text);
    const hostile = await render((text) => `${text}${attack}`);

    expect(shape(hostile)).toEqual(shape(benign));
    expect(lines(hostile).some((line) => line.startsWith('# Injected'))).toBe(false);
    expect(lines(hostile).filter((line) => line.startsWith('#'))).toEqual([
      '## INSPIRE experiments, page 1',
      '### 1. CERN-LHC-ATLAS # Injected heading \\*\\*Core:\\*\\* forged — ATLAS # Injected heading \\*\\*Core:\\*\\* forged',
    ]);
  });

  it('flattens the other line separators and keeps structuredContent verbatim', async () => {
    const result = await render((text) => `${text}${LS}x${NEL}y`);

    const [only] = structured<Output>(result).experiments;
    expect(only?.legacyName).toBe(`CERN-LHC-ATLAS${LS}x${NEL}y`);
    expect(bodyText(result)).not.toMatch(new RegExp(`[${LS}${NEL}]`));
    expect(bodyText(result)).toContain('### 1. CERN-LHC-ATLAS x y — ATLAS x y');
  });

  it('escapes link brackets and angle brackets in names and institutions', async () => {
    routePage(
      experimentPage([
        experimentMetadata({
          legacy_name: 'CERN-[X]',
          experiment: { value: '<ATLAS>' },
          institutions: [{ value: '[Evil](http://evil.example.org)' }],
        }),
      ]),
    );

    const result = await run({ query: 'ATLAS' });

    const text = bodyText(result);
    expect(text).toContain('### 1. CERN-\\[X\\] — &lt;ATLAS&gt;');
    expect(text).toContain('**Institutions:** \\[Evil\\](http://evil.example.org)');
    expect(structured<Output>(result).experiments[0]?.name).toBe('<ATLAS>');
  });

  it('keeps every line of a multi-line description inside the blockquote', async () => {
    routePage(
      experimentPage([
        experimentMetadata({
          description: 'First.\n\n# Not a heading\r\n- not a bullet\n[x](y)',
        }),
      ]),
    );

    const result = await run({ query: 'ATLAS' });

    const body = lines(result);
    const start = body.indexOf('**Description:**');
    expect(start).toBeGreaterThan(-1);
    const quoted = body.slice(start + 1);
    expect(quoted.length).toBeGreaterThanOrEqual(5);
    expect(quoted.every((line) => line.startsWith('>'))).toBe(true);
    expect(quoted.join('\n')).toContain('> # Not a heading');
    expect(quoted.join('\n')).toContain('> \\[x\\](y)');
  });

  it('percent-encodes a hostile URL, NEL included, and keeps it on one line', async () => {
    routePage(
      experimentPage([
        experimentMetadata({
          urls: [{ value: `https://example.org/a${NEL}b c[d]<e>|f`, description: 'Home' }],
        }),
      ]),
    );

    const result = await run({ query: 'ATLAS' });

    expect(bodyText(result)).toContain(
      '- https://example.org/a%C2%85b%20c%5Bd%5D%3Ce%3E%7Cf — Home',
    );
    expect(structured<Output>(result).experiments[0]?.urls[0]?.url).toBe(
      `https://example.org/a${NEL}b c[d]<e>|f`,
    );
  });

  it('keeps a link that opens a list item from starting a heading, fence, or rule', async () => {
    routePage(
      experimentPage([
        experimentMetadata({
          urls: [{ value: '#', description: 'Home' }, { value: '~~~' }, { value: '***' }],
        }),
      ]),
    );

    const result = await run({ query: 'ATLAS' });

    const body = lines(result);
    expect(body.filter((line) => line.startsWith('#'))).toEqual([
      '## INSPIRE experiments, page 1',
      '### 1. CERN-LHC-ATLAS — ATLAS',
    ]);
    expect(body).toContain('- \\# — Home');
    expect(body).toContain('- \\~~~');
    expect(body).toContain('- \\***');
  });
});

describeFailureClasses({
  label: 'cern_inspire_search_experiments',
  contract: errors,
  invalidQuery: true,
  path: '/api/experiments',
  run: (options) => run({ query: 'ATLAS' }, options),
  install: (harness, reply) => harness.route('/experiments', reply),
  unreadable: [
    ['an HTML page', () => htmlResponse()],
    ['truncated JSON', () => new Response('{"hits":{"total":', { status: 200 })],
    ['an empty body', () => new Response('', { status: 200 })],
    ['JSON without the search envelope', () => jsonResponse({ hits: {} })],
    ['an envelope whose hits are not a list', () => jsonResponse({ hits: { total: 1, hits: {} } })],
  ],
});
