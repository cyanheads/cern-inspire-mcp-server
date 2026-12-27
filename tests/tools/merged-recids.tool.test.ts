/** @fileoverview Merged record lookups at the INSPIRE HTTP and MCP boundaries. */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { createPacer } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, expect, it, vi } from 'vitest';
import { exportCitationsTool } from '@/mcp-server/tools/definitions/export-citations.tool.js';
import { getCitationSummaryTool } from '@/mcp-server/tools/definitions/get-citation-summary.tool.js';
import { searchAuthorsTool } from '@/mcp-server/tools/definitions/search-authors.tool.js';
import { searchExperimentsTool } from '@/mcp-server/tools/definitions/search-experiments.tool.js';
import { searchHepdataTool } from '@/mcp-server/tools/definitions/search-hepdata.tool.js';
import { searchInstitutionsTool } from '@/mcp-server/tools/definitions/search-institutions.tool.js';
import { searchLiteratureTool } from '@/mcp-server/tools/definitions/search-literature.tool.js';
import { controlNumber } from '@/services/inspire/identifiers.js';
import { mergeSelectors } from '@/services/inspire/merge-selectors.js';
import { emptyBody, facetResponder, jsonResponse } from '../fixtures/inspire-upstream.js';
import { measureGrowth } from '../fixtures/measure-growth.js';
import {
  hangingFetch,
  settleWithFakeTimers,
  startHarness,
  stopHarness,
} from '../fixtures/service-harness.js';
import { errorEnvelope, fullText, structured, type ToolResult } from '../fixtures/tool-result.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);
afterEach(stopHarness);

function notice(result: ToolResult, message: string) {
  expect(structured<{ notice?: string }>(result).notice).toContain(message);
  expect(fullText(result)).toContain(message);
}

const page = (...records: object[]) =>
  jsonResponse({
    hits: { total: records.length, hits: records.map((metadata) => ({ metadata })) },
  });
const survivor = (control_number: number, ...refs: string[]) => ({
  control_number,
  deleted_records: refs.map(($ref) => ({ $ref })),
});
const institution = survivor(1241251, 'https://inspirehep.net/api/institutions/905879');

it('keeps ordinary names and direct live recids to one request each', async () => {
  const h = startHarness();
  h.route('/institutions', () => page({ control_number: 902725, legacy_ICN: 'CERN' }));
  for (const query of ['CERN', '902725']) {
    expect(
      structured<{ shown: number }>(await runToolContract(searchInstitutionsTool, { query })).shown,
    ).toBe(1);
  }
  expect(h.requests.map((r) => r.params.get('q'))).toEqual(['CERN', 'control_number:902725']);
});

for (const [tool, collection, id, next] of [
  [searchAuthorsTool, 'authors', 1011248, 1011247],
  [getCitationSummaryTool, 'authors', 1011248, 1011247],
  [searchExperimentsTool, 'experiments', 1121609, 1109294],
  [searchInstitutionsTool, 'institutions', 905879, 1241251],
] as const) {
  it(`${tool.name} distinguishes a missing record from an unavailable survivor search`, async () => {
    const h = startHarness();
    const args = tool === getCitationSummaryTool ? { author: String(id) } : { query: String(id) };
    h.route(`/${collection}`, () => page(), { once: true });
    h.route(`/${collection}/${id}`, new Response(null, { status: 404 }), { once: true });
    const missing = await runToolContract(tool, args);
    if (tool === getCitationSummaryTool) {
      expect(errorEnvelope(missing).data?.reason).toBe('author_not_found');
    } else {
      expect(structured(missing)).toMatchObject({ totalCount: 0 });
    }
    h.route(`/${collection}`, () => page(), { once: true });
    h.route(
      `/${collection}/${id}`,
      new Response(null, { status: 301, headers: { Location: `/api/${collection}/${next}` } }),
    );
    h.route(`/${collection}`, new Response(null, { status: 404 }));
    const failed = await runToolContract(tool, args);
    expect(h.requests.at(-1)?.params.get('q')).toBe(`control_number:${next}`);
    expect(errorEnvelope(failed).data?.reason).toBe('upstream_unreadable');
    expect(fullText(failed)).toContain('search endpoint returned HTTP 404');
    expect(fullText(failed)).toContain('Recovery:');
  });

  it(`${tool.name} follows same-collection redirects after a miss`, async () => {
    const h = startHarness();
    h.route(`/${collection}`, (req) =>
      new URL(req.url).searchParams.get('q') === `control_number:${next}`
        ? page({ control_number: next })
        : jsonResponse(emptyBody()),
    );
    h.route(
      `/${collection}/${id}`,
      new Response(null, { status: 301, headers: { Location: `/api/${collection}/${next}` } }),
    );
    h.route('/literature/facets', facetResponder());
    const result = await runToolContract(
      tool,
      tool === getCitationSummaryTool ? { author: String(id) } : { query: `0${id}` },
    );
    notice(result, `${id} merged into ${next}`);
    expect(h.requests[1]?.redirect).toBe('manual');
    expect(h.requests[2]?.params.get('q')).toBe(`control_number:${next}`);
    if (tool === getCitationSummaryTool)
      expect(h.requests[3]?.params.get('q')).toBe(`authors.recid:${next}`);
  });
}

for (const [tool, path] of [
  [searchInstitutionsTool, '/institutions'],
  [searchExperimentsTool, '/experiments'],
] as const) {
  it(`${tool.name} classifies a missing alternate search endpoint separately`, async () => {
    const h = startHarness();
    h.route(path, () => page(), { once: true });
    h.route(path, new Response(null, { status: 404 }));
    const result = await runToolContract(tool, { query: 'U. California: Berkeley' });
    expect(h.requests.map((r) => r.params.get('q'))).toEqual([
      'U. California: Berkeley',
      'U. California Berkeley',
    ]);
    expect(errorEnvelope(result).data?.reason).toBe('upstream_unreadable');
    expect(fullText(result)).toContain('search endpoint returned HTTP 404');
    expect(fullText(result)).toContain('Recovery:');
  });

  it(`${tool.name} propagates cancellation during the alternate search`, async () => {
    const controller = new AbortController();
    const h = startHarness({ signal: controller.signal });
    h.route(path, () => page(), { once: true });
    h.route(path, () => {
      controller.abort();
      return new Response(null, { status: 404 });
    });
    const input = { query: 'U. California: Berkeley', size: 1, page: 1 };
    const result =
      path === '/institutions'
        ? h.service.searchInstitutions(input, h.call())
        : h.service.searchExperiments(input, h.call());
    await expect(result).rejects.toMatchObject({ name: 'AbortError' });
    expect(h.requests).toHaveLength(2);
  });
}

it('remaps mixed exact lists before paging and checks only real misses', async () => {
  const h = startHarness();
  h.route('/institutions', () => page(institution), {
    when: (p) => p.get('fields') === 'control_number,deleted_records',
  });
  h.route('/institutions', () =>
    page({ control_number: 1241251 }, { control_number: 902725, legacy_ICN: 'CERN' }),
  );
  const result = await runToolContract(searchInstitutionsTool, {
    query: '0905879 or legacy_ICN:"CERN" or control_number:905879 or 5879',
  });
  notice(result, '905879 merged into 1241251');
  notice(result, 'No INSPIRE institution matched: recid 5879.');
  expect(h.requests.map((r) => r.params.get('q'))).toEqual([
    'deleted_records.$ref:"https://inspirehep.net/api/institutions/905879" OR deleted_records.$ref:"https://inspirehep.net/api/institutions/5879"',
    'control_number:1241251 OR legacy_ICN:"CERN" OR control_number:1241251 OR control_number:5879',
  ]);
});

for (const tool of [searchLiteratureTool, exportCitationsTool, getCitationSummaryTool]) {
  it(`${tool.name} applies one exact institution check before every selection`, async () => {
    const h = startHarness();
    h.route('/institutions', () => page(institution));
    h.route('/literature', (req) =>
      new URL(req.url).searchParams.has('format') ? new Response('') : page(),
    );
    h.route('/literature/facets', facetResponder());
    const tail =
      ' or affid:902725) and not t:"affid:905879" and t:/affid:905879/ and t:(affid:905879)';
    const result = await runToolContract(tool, {
      query: `(affid:"0905879"${tail}`,
      document_types: ['published'],
    });
    notice(result, '905879 merged into 1241251');
    expect(h.requests.map((r) => r.path)[0]).toBe('/api/institutions');
    expect(h.requests.slice(1).map((r) => r.params.get('q'))).toEqual(
      Array(2).fill(`(affid:"1241251"${tail}`),
    );
  });
}

it('preserves the HEPData page and grouping', async () => {
  const h = startHarness();
  h.route('/literature', () =>
    page(survivor(2851948, 'https://inspirehep.net/api/literature/2943663')),
  );
  h.route('/data', () => page());
  const result = await runToolContract(searchHepdataTool, {
    query: 'literature.control_number:(2943663 OR 123)',
    page: 2,
    size: 1001,
  });
  notice(result, '2943663 merged into 2851948');
  notice(result, 'size 1001 reduced to 1000');
  expect(h.requests[1]?.params.get('q')).toBe('literature.control_number:(2851948 OR 123)');
  expect(h.requests[1]?.params.get('page')).toBe('2');
});

it('fits both preflight chunks and an unsplit 1,000-character exact list within the HTTP request line', async () => {
  const h = startHarness();
  const ids = Array.from({ length: 190 }, (_, i) => String(i < 50 ? i + 1 : 1));
  ids.push('905879');
  const query = ids.join(' or ');
  expect(query.length).toBeLessThanOrEqual(1000);
  h.route('/institutions', (req) => {
    const p = new URL(req.url).searchParams;
    if (p.has('page')) return page({ control_number: 1241251 });
    return p.get('q')?.includes('/905879"') ? page(institution) : page();
  });
  const result = await runToolContract(searchInstitutionsTool, { query, page: 2, limit: 1 });
  notice(result, '905879 merged into 1241251');
  expect(h.requests.length).toBeGreaterThan(2);
  expect(h.requests.every((r) => r.url.href.length <= 4094)).toBe(true);
  expect(h.requests.filter((r) => r.params.has('page'))).toHaveLength(1);
  expect(h.requests.at(-1)?.params.get('q')).toBe(
    `control_number:(${ids.slice(0, -1).join(' OR ')} OR 1241251)`,
  );
});

it('keeps field groups, nested text, ranges, escaped terms and regexes out of selector resolution', () => {
  const query = String.raw`t:(affid:1) or t: affid:2 or t:"x affid:3" or t:/x affid:4/ or t:foo\ affid:5 or affid:[6 TO 7] or affid:8* or refersto:affid:9 or authors.recid:10`;
  expect(mergeSelectors(query, '/literature').map((s) => s.recid)).toEqual(['10']);
});

it.each([
  ['/literature', 't affid:905879 or t : (affid:905879) or date:2020 or metadata.affid:905879', []],
  [
    '/literature',
    'not affid :905879 or affid:not 000905879 or authors.recid : 1011248',
    ['905879', '905879', '1011248'],
  ],
  ['/data', 'literature.control_number : (2943663 OR 1797621)', ['2943663', '1797621']],
  ['/experiments', 'control_number :1121609 and not control_number:123', ['1121609', '123']],
] as const)('recognizes only numeric selectors in %s query %s', (path, query, ids) => {
  expect(mergeSelectors(query, path).map((s) => s.recid)).toEqual(ids);
});

it('keeps grouped mixed exact lists intact', async () => {
  const h = startHarness();
  h.route('/institutions', () => page(institution), { once: true });
  h.route('/institutions', () =>
    page({ control_number: 1241251 }, { control_number: 902725, legacy_ICN: 'CERN' }),
  );
  const result = await runToolContract(searchInstitutionsTool, {
    query: '(905879 OR (control_number : "902725" OR legacy_ICN:"CERN"))',
  });
  notice(result, '905879 merged into 1241251');
  expect(h.requests.at(-1)?.params.get('q')).toBe(
    '(control_number:1241251 OR (control_number:902725 OR legacy_ICN:"CERN"))',
  );
});

it('keeps complex selectors independent by collection', async () => {
  const h = startHarness();
  h.route('/institutions', () => page(institution));
  h.route('/authors', () => page(survivor(1011247, 'https://inspirehep.net/api/authors/1011248')));
  h.route('/literature', () => page());
  const query =
    '(affid 905879 or AFFID : (00905879 or (902725 OR 5879))) and not authors.recid:1011248';
  const result = await runToolContract(searchLiteratureTool, { query });
  notice(result, '905879 merged into 1241251');
  notice(result, '1011248 merged into 1011247');
  expect(h.requests).toHaveLength(3);
  expect(h.requests[2]?.params.get('q')).toBe(
    '(affid 1241251 or AFFID : (1241251 or (902725 OR 5879))) and not authors.recid:1011247',
  );
});

it.each([
  ['400', () => new Response('invalid', { status: 400 })],
  ['401', () => new Response('unauthorized', { status: 401 })],
  ['404', () => new Response(null, { status: 404 })],
  ['503', () => new Response(null, { status: 503 })],
  ['HTML', () => new Response('<html>')],
  ['partial', () => jsonResponse({ hits: { hits: [], total: 1 } })],
  ['bad metadata', () => page({ control_number: '1 or 2' })],
  ['other collection', () => page(survivor(1, 'https://inspirehep.net/api/authors/905879'))],
  ['other host', () => page(survivor(1, 'https://example.org/api/institutions/905879'))],
  ['suffix', () => page(survivor(1, 'https://inspirehep.net/api/institutions/1905879'))],
  ['conflict', () => page(institution, { ...institution, control_number: 3 })],
] as const)('discloses unchecked IDs after %s without declaring misses', async (_, reply) => {
  const h = startHarness();
  h.route('/institutions', reply, { once: true });
  h.route('/institutions', () => page({ control_number: 902725, legacy_ICN: 'CERN' }));
  const result = await runToolContract(searchInstitutionsTool, {
    query: '905879 or legacy_ICN:"CERN"',
  });
  notice(result, 'Could not check');
  expect(fullText(result)).not.toContain('No INSPIRE institution matched');
  expect(h.requests).toHaveLength(2);
  expect(h.requests[1]?.params.get('q')).toBe('control_number:905879 OR legacy_ICN:"CERN"');
});

it.each(['https://example.org/api/authors/1', '/api/literature/2', '/api/authors/123oops'])(
  'rejects unexpected redirect %s',
  async (location) => {
    const h = startHarness();
    h.route('/authors', () => page());
    h.route('/authors/123', () => new Response(null, { status: 301, headers: { location } }));
    const outcome = await settleWithFakeTimers(() =>
      runToolContract(searchAuthorsTool, { query: 'control_number:123' }),
    );
    if (!outcome.ok) throw outcome.error;
    expect(errorEnvelope(outcome.value).data?.reason).toBe('upstream_unreadable');
    expect(fullText(outcome.value)).toContain('upstream_unreadable');
    expect(new Set(h.requests.map((r) => r.path))).toEqual(
      new Set(['/api/authors', '/api/authors/123']),
    );
  },
);

it('follows a chain but never treats a non-literature HTTP 401 as a missing profile', async () => {
  const h = startHarness();
  h.route('/authors', () => page());
  h.route('/authors/123', () => new Response(null, { status: 302, headers: { location: '124' } }));
  h.route(
    '/authors/124',
    () =>
      new Response(null, {
        status: 308,
        headers: { location: 'https://inspirehep.net/api/authors/125' },
      }),
  );
  h.route('/authors/125', () => new Response(null, { status: 401 }));
  await expect(
    h.service.resolveAuthor({ matchedAs: 'recid', q: 'control_number:123' }, h.call()),
  ).rejects.toMatchObject({ data: { status: 401 } });
  expect(h.requests).toHaveLength(6);
});

it('does not consume the required page budget when the merge endpoint hangs', async () => {
  const h = startHarness({
    fetch: (input, init) =>
      String(input).includes('/institutions')
        ? hangingFetch()(input, init)
        : Promise.resolve(page()),
  });
  const outcome = await settleWithFakeTimers(() =>
    runToolContract(searchLiteratureTool, { query: 'affid:905879' }),
  );
  if (!outcome.ok) throw outcome.error;
  notice(outcome.value, 'Could not check');
  expect(h.requests).toHaveLength(2);
  expect(h.requests[0]?.signal?.aborted).toBe(true);
});

it('returns a healthy page with disclosure when only the shorter optional pacer wait is shed', async () => {
  const h = startHarness({
    pacer: createPacer({ name: 'test', limits: [{ requests: 1, perMs: 20000 }] }),
  });
  h.route('/literature', () => page());
  const outcome = await settleWithFakeTimers(async () => {
    await h.pacer.run(async () => undefined);
    return runToolContract(searchLiteratureTool, { query: 'affid:905879' });
  });
  if (!outcome.ok) throw outcome.error;
  notice(outcome.value, 'Could not check');
  expect(h.requests.map((r) => r.path)).toEqual(['/api/literature']);
});

it('propagates cancellation mid-check and never starts the page', async () => {
  const controller = new AbortController();
  const h = startHarness({ signal: controller.signal });
  h.route('/institutions', () => {
    controller.abort();
    return page();
  });
  await expect(
    h.service.resolveMergeSelectors('affid:123', '/literature', h.call()),
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(h.requests).toHaveLength(1);
});

it.each(['digits', 'openers', 'nested', 'overlap', 'longLine', 'breaks'] as const)(
  'bounds merge selectors on %s over 64x using thread CPU',
  { timeout: 0 },
  (shape) => {
    const make = (n: number) => {
      const unit = {
        digits: '1',
        openers: 'affid:"',
        nested: 'affid:(',
        overlap: 'affid:affid:',
        longLine: '§1 x',
        breaks: '  \r\n',
      }[shape];
      return `control_number: ${unit.repeat(Math.ceil(n / unit.length))}${shape === 'longLine' ? '\ny' : '!'}`;
    };
    for (const size of [10000, 20000, 40000, 80000, 160000, 320000]) {
      const growth = measureGrowth(
        (q) => {
          controlNumber(q);
          mergeSelectors(q, '/literature');
        },
        { small: make(5000), large: make(size) },
        { maxRatio: 256, maxLargeMs: 150 },
      );
      expect(growth.withinLimits, growth.summary).toBe(true);
    }
  },
);
