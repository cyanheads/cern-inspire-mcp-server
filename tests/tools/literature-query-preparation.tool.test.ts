/** @fileoverview Literature query preparation through MCP tools and a fake INSPIRE HTTP boundary. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportCitationsTool } from '@/mcp-server/tools/definitions/export-citations.tool.js';
import { getCitationSummaryTool } from '@/mcp-server/tools/definitions/get-citation-summary.tool.js';
import { searchLiteratureTool } from '@/mcp-server/tools/definitions/search-literature.tool.js';
import { CALL_BUDGET_MS } from '@/services/inspire/inspire-service.js';
import {
  BIBTEX_ENTRIES,
  emptyBody,
  exportBody,
  facetResponder,
  htmlResponse,
  jsonResponse,
  literaturePage,
  textResponse,
} from '../fixtures/inspire-upstream.js';
import { settleWithFakeTimers, startHarness, stopHarness } from '../fixtures/service-harness.js';
import { errorEnvelope, fullText, structured } from '../fixtures/tool-result.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);
afterEach(stopHarness);

const tools = [searchLiteratureTool, exportCitationsTool, getCitationSummaryTool];

describe('literature query preparation', () => {
  it.each([
    'refersto:author:edward.witten.1',
    'refersto a E.Witten.1',
    't:"refersto:arxiv:1207.7214 or recid:123"',
    'titles.title:/recid:123 or citedby:doi:10.1023\\/A/',
    't:(recid:123 or citedby:recid:456)',
    'authors.recid:1124337 and citedby:some_other_field:value',
    'citedby:(recid:123 or recid:456)',
  ])('leaves native selectors and field values intact: %s', async (query) => {
    const h = startHarness();
    h.route('/literature', jsonResponse(literaturePage()));
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(result.isError).toBeFalsy();
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([query]);
  });

  for (const tool of tools) {
    it(`${tool.name} resolves explicit paper identifiers once and uses the sent query everywhere`, async () => {
      const h = startHarness();
      const query =
        '(refersto:arxiv:1207.7214V2 or citedby:eprint:"1207.7214") and not citedby:doi:"10.1023/A:1026654312961"';
      const sent = '(refersto:recid:1124337 or citedby:recid:1124337) and not citedby:recid:451647';
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        switch (params.get('q')) {
          case 'arxiv:1207.7214':
            return jsonResponse(
              literaturePage([
                { control_number: 1124337, arxiv_eprints: [{ value: '1207.7214' }] },
              ]),
            );
          case 'doi:10.1023/A:1026654312961':
            return jsonResponse(
              literaturePage([
                { control_number: 451647, dois: [{ value: '10.1023/A:1026654312961' }] },
              ]),
            );
          default:
            return params.has('format')
              ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
              : jsonResponse(literaturePage([{ control_number: 1124337 }]));
        }
      });
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query, document_types: ['published'] });
      const output = structured<{
        notice?: string;
        effectiveQuery?: string;
        target?: { query: string };
      }>(result);
      expect(h.requests.map(({ params }) => params.get('q')).sort()).toEqual(
        ['arxiv:1207.7214', 'doi:10.1023/A:1026654312961', sent, sent].sort(),
      );
      for (const expected of [
        'refersto:arxiv:1207.7214V2',
        'citedby:eprint:"1207.7214"',
        'citedby:recid:451647',
      ]) {
        expect(output.notice).toContain(expected);
        expect(fullText(result)).toContain(expected);
      }
      if (tool === getCitationSummaryTool) {
        expect(output.effectiveQuery).toBe(sent);
        expect(output.target?.query).toBe(sent);
      }
    });

    it(`${tool.name} follows merged recids after an independent batched lookup`, async () => {
      const h = startHarness();
      const query = '(recid:"02829718" or recid:451647) and not citedby:recid:2829718';
      const sent = '(recid:"1797621" or recid:451647) and not citedby:recid:1797621';
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.get('q') === 'recid:2829718 or recid:451647') {
          expect(params.get('fields')).toBe('control_number');
          expect(params.get('size')).toBe('2');
          expect(params.has('doc_type')).toBe(false);
          return jsonResponse(literaturePage([{ control_number: 451647 }]));
        }
        if (params.get('q') === 'recid:1797621') {
          return jsonResponse(literaturePage([{ control_number: 1797621 }]));
        }
        if (params.get('q') === 'recid:2899999') return jsonResponse(emptyBody());
        return params.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([{ control_number: 1797621 }]));
      });
      h.route(
        '/literature/2829718',
        new Response(null, {
          status: 301,
          headers: { Location: '/api/literature/2899999' },
        }),
      );
      h.route(
        '/literature/2899999',
        new Response(null, {
          status: 301,
          headers: { Location: '/api/literature/1797621' },
        }),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query, document_types: ['published'] });
      expect(h.requests.map(({ params, path }) => params.get('q') ?? path)).toEqual([
        'recid:2829718 or recid:451647',
        '/api/literature/2829718',
        'recid:2899999',
        '/api/literature/2899999',
        'recid:1797621',
        sent,
        sent,
      ]);
      expect(structured<{ notice?: string }>(result).notice).toContain('recid:"1797621"');
      expect(fullText(result)).toContain('recid:"1797621"');
    });

    it.each([
      ['refersto:1124337', 0],
      ['refersto:arxiv:9999.99999', 1],
    ] as const)(`${tool.name} rejects %s before querying the selection`, async (query, calls) => {
      const h = startHarness();
      h.route('/literature', jsonResponse(emptyBody()));
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      const error = errorEnvelope(result);
      expect(error.data?.reason).toBe('invalid_query');
      expect(error.data?.recovery?.hint).toContain('recid:N');
      expect(fullText(result)).toContain('recid:N');
      expect(h.requests).toHaveLength(calls);
    });
  }

  it.each([404, 410, 200])(
    'keeps a missing original clause intact when the terminal redirect target returns %i',
    async (status) => {
      const h = startHarness();
      const query = 'not recid:2829718 or citedby:recid:01124337';
      const sent = 'not recid:2829718 or citedby:recid:1124337';
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.get('fields') !== 'control_number') return jsonResponse(emptyBody());
        if (params.get('q') === 'recid:2829718 or recid:1124337') {
          return jsonResponse(
            literaturePage([
              {
                control_number: 2829718,
                titles: [{ title: 'Fallback result, not index evidence' }],
              },
              { control_number: 1124337 },
            ]),
          );
        }
        return jsonResponse(emptyBody());
      });
      const ids = ['2829718', '2899999', '2999999', '1797621'];
      for (const [index, recid] of ids.entries()) {
        const redirect = ids[index + 1];
        h.route(
          `/literature/${recid}`,
          new Response(
            null,
            redirect
              ? { status: 301, headers: { Location: `/api/literature/${redirect}` } }
              : { status },
          ),
        );
      }
      const result = await runToolContract(searchLiteratureTool, { query });
      expect(
        h.requests.filter(({ redirect }) => redirect === 'manual').map(({ path }) => path),
      ).toEqual(ids.map((recid) => `/api/literature/${recid}`));
      expect(h.requests.at(-1)?.params.get('q')).toBe(sent);
      const output = structured<{ notice?: string; shown: number }>(result);
      expect(output.shown).toBe(0);
      const missing =
        status === 200
          ? 'INSPIRE serves a literature record that its search did not return for recid 2829718.'
          : 'No INSPIRE literature record was found for recid 2829718.';
      expect(output.notice).toContain(missing);
      expect(fullText(result)).toContain(missing);
      expect(output.notice).toContain('citedby:recid:01124337" sent as "citedby:recid:1124337');
    },
  );

  it('reuses converging redirect targets and stops a chain at the fourth redirect', async () => {
    const h = startHarness();
    h.route('/literature', jsonResponse(emptyBody()));
    const targets: Record<string, string> = {
      '11': '13',
      '12': '13',
      '13': '14',
      '14': '15',
      '15': '16',
    };
    for (const [recid, to] of Object.entries(targets)) {
      h.route(
        `/literature/${recid}`,
        new Response(null, {
          status: 301,
          headers: { Location: `/api/literature/${to}` },
        }),
      );
    }
    const result = await runToolContract(getCitationSummaryTool, { query: 'recid:11 or recid:12' });
    expect(errorEnvelope(result).data?.reason).toBe('upstream_unreadable');
    expect(fullText(result)).toContain('more than 3 merged records');
    expect(h.requests.map(({ params, path }) => params.get('q') ?? path)).toEqual([
      'recid:11 or recid:12',
      '/api/literature/11',
      '/api/literature/12',
      'recid:13',
      '/api/literature/13',
      'recid:14',
      '/api/literature/14',
      'recid:15',
      '/api/literature/15',
    ]);
  });

  it.each([
    [{ control_number: 21, arxiv_eprints: [{ value: '1234.5679' }] }],
    [
      { control_number: 21, arxiv_eprints: [{ value: '1234.5678' }] },
      { control_number: 22, arxiv_eprints: [{ value: '1234.5678' }] },
    ],
  ])('rejects ranked noncarriers and ambiguous identities', async (...hits) => {
    const h = startHarness();
    h.route('/literature', jsonResponse(literaturePage(hits)));
    const result = await runToolContract(getCitationSummaryTool, {
      query: 'citedby:arxiv:1234.5678',
    });
    expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
    expect(fullText(result)).toContain('did not identify exactly one INSPIRE paper');
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual(['arxiv:1234.5678']);
  });

  it('preserves balanced DOI parentheses and leaves separate query groups in place', async () => {
    const h = startHarness();
    h.route('/literature', (request) => {
      const params = new URL(request.url).searchParams;
      if (params.get('q') === 'doi:"10.1234/example(abc)def;12"') {
        return jsonResponse(
          literaturePage([
            {
              control_number: 42,
              dois: [{ value: '10.1234/example(abc)def;12' }],
            },
          ]),
        );
      }
      return jsonResponse(emptyBody());
    });
    const result = await runToolContract(searchLiteratureTool, {
      query: '(refersto:doi:10.1234/example(abc)def;12) and t:review',
    });
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
      'doi:"10.1234/example(abc)def;12"',
      '(refersto:recid:42) and t:review',
    ]);
    expect(structured<{ notice: string }>(result).notice).toContain('10.1234/example(abc)def;12');
    expect(fullText(result)).toContain('refersto:recid:42');
  });

  for (const tool of tools) {
    it.each([
      [
        'refersto:arxiv:1207.7214',
        'arxiv:1207.7214',
        'resolving a citation relation paper identifier',
      ],
      [
        'recid:11 or recid:12',
        'recid:11 or recid:12',
        'checking which literature recids are indexed',
      ],
    ])(`${tool.name} reports the search endpoint's 404 for %s`, async (query, lookup, context) => {
      const h = startHarness();
      h.route('/literature', new Response('private upstream diagnostic', { status: 404 }));
      const result = await runToolContract(tool, { query });
      const error = errorEnvelope(result);
      expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
      expect(error.data).toMatchObject({ reason: 'upstream_unreadable', status: 404 });
      expect(error.message).toContain(context);
      expect(fullText(result)).toContain(context);
      expect(fullText(result)).toContain(error.data?.recovery?.hint);
      expect(JSON.stringify(result)).not.toContain('private upstream diagnostic');
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([lookup]);
    });
  }

  it('fails a transient lookup without sending a citation query', async () => {
    const h = startHarness();
    h.route('/literature', () => htmlResponse());
    const outcome = await settleWithFakeTimers(() =>
      runToolContract(exportCitationsTool, { query: 'refersto:arxiv:1207.7214' }),
    );
    if (!outcome.ok) throw outcome.error;
    expect(errorEnvelope(outcome.value).data?.reason).toBe('upstream_unreadable');
    expect(fullText(outcome.value)).toContain('HTML page');
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual(
      Array(3).fill('arxiv:1207.7214'),
    );
  });

  it('spends the same deadline on resolution, then never starts the final search after expiry', async () => {
    vi.useFakeTimers();
    try {
      const h = startHarness();
      const start = Date.now();
      h.route('/literature', () => {
        vi.setSystemTime(start + CALL_BUDGET_MS + 1);
        return jsonResponse(literaturePage([{ control_number: 11 }]));
      });
      const result = await runToolContract(searchLiteratureTool, { query: 'recid:11' });
      expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.Timeout);
      expect(fullText(result)).toContain('budget ran out');
      expect(h.requests).toHaveLength(1);
      expect(h.requests[0]?.params.get('fields')).toBe('control_number');
    } finally {
      vi.useRealTimers();
    }
  });

  it('propagates caller cancellation from the preflight fetch', async () => {
    const controller = new AbortController();
    const h = startHarness({
      fetch: async (_request, init) => {
        const signal = init?.signal;
        controller.abort();
        signal?.throwIfAborted();
        throw new Error('The preflight fetch should have been cancelled');
      },
    });
    const result = await runToolContract(
      getCitationSummaryTool,
      { query: 'recid:11' },
      { context: { signal: controller.signal } },
    );
    expect(errorEnvelope(result).code).toBe(JsonRpcErrorCode.RequestCancelled);
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual(['recid:11']);
  });
});
