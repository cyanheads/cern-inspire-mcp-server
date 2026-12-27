/** @fileoverview Literature query preparation through MCP tools and a fake INSPIRE HTTP boundary. */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportCitationsTool } from '@/mcp-server/tools/definitions/export-citations.tool.js';
import { getCitationSummaryTool } from '@/mcp-server/tools/definitions/get-citation-summary.tool.js';
import { searchLiteratureTool } from '@/mcp-server/tools/definitions/search-literature.tool.js';
import { CALL_BUDGET_MS } from '@/services/inspire/inspire-service.js';
import { literatureQueryClauses } from '@/services/inspire/literature-query-clauses.js';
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
import { measureGrowth } from '../fixtures/measure-growth.js';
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
    'refersto:a:de Wit:1984pk',
    'refersto:(Maldacena:1997re)',
    'refersto:Maldacena:1997RE',
    'refersto:https://example.org/foo:2020ab',
  ])('leaves native selectors and field values intact: %s', async (query) => {
    const h = startHarness();
    h.route('/authors', jsonResponse(emptyBody()));
    h.route('/literature', jsonResponse(literaturePage()));
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(result.isError).toBeFalsy();
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual(
      query.startsWith('authors.recid:')
        ? ['deleted_records.$ref:"https://inspirehep.net/api/authors/1124337"', query]
        : [query],
    );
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
          case 'doi:"10.1023/A:1026654312961"':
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
        ['arxiv:1207.7214', 'doi:"10.1023/A:1026654312961"', sent, sent].sort(),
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
      ['a \'t Hooft and t:""', 0],
      ['a:\u201c\u201d', 0],
    ] as const)(`${tool.name} rejects %s before querying the selection`, async (query, calls) => {
      const h = startHarness();
      h.route('/literature', jsonResponse(emptyBody()));
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      const error = errorEnvelope(result);
      expect(error.data?.reason).toBe('invalid_query');
      if (query.startsWith('refersto:')) {
        expect(error.data?.recovery?.hint).toContain('recid:N');
        expect(fullText(result)).toContain('recid:N');
      }
      expect(h.requests).toHaveLength(calls);
    });

    it(`${tool.name} normalizes curly double quotes before version stripping and emits notices on both surfaces`, async () => {
      const h = startHarness();
      const query = 't \u201chiggs boson pair production\u201d and arxiv:\u201c1207.7214v2\u201d';
      const sent = 't "higgs boson pair production" and arxiv:"1207.7214"';
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([{ control_number: 1124337 }])),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      expect(result.isError).toBeFalsy();
      expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
      const output = structured<{
        notice?: string;
        effectiveQuery?: string;
        target?: { query: string };
      }>(result);
      expect(output.notice).toContain('Curly double quotes');
      expect(output.notice).toContain(sent);
      expect(output.notice).toContain('1207.7214v2');
      expect(fullText(result)).toContain('Curly double quotes');
      expect(fullText(result)).toContain(sent);
      if (tool === getCitationSummaryTool) {
        expect(output.effectiveQuery).toBe(sent);
        expect(output.target?.query).toBe(sent);
      }
    });

    it.each(['t "literal \u201cquote\u201d"', 't:/\u201cregex\u201d/', 'a \u2019t Hooft'])(
      `${tool.name} leaves %s untouched with no curly-quote notice`,
      async (query) => {
        const h = startHarness();
        h.route('/literature', (request) =>
          new URL(request.url).searchParams.has('format')
            ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
            : jsonResponse(literaturePage([{ control_number: 1124337 }])),
        );
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(result.isError).toBeFalsy();
        expect(h.requests.some(({ params }) => params.get('q') === query)).toBe(true);
        const output = structured<{ notice?: string }>(result);
        expect(output.notice ?? '').not.toContain('Curly double quotes');
      },
    );

    it.each([
      ['refersto:arxiv:hep\u2013th/9711200', 'refersto:recid:451647'],
      ['refersto:hep\u2013th/9711200', 'refersto:recid:451647'],
      ['citedby:hep\u2014th/9711200v2', 'citedby:recid:451647'],
    ])(`${tool.name} resolves Unicode-dashed old-style arXiv operand %s`, async (query, sent) => {
      const h = startHarness();
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.get('q') === 'arxiv:hep-th/9711200') {
          return jsonResponse(
            literaturePage([
              { control_number: 451647, arxiv_eprints: [{ value: 'hep-th/9711200' }] },
            ]),
          );
        }
        return params.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([{ control_number: 1124337 }]));
      });
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      expect(result.isError).toBeFalsy();
      expect(h.requests.some(({ params }) => params.get('q') === 'arxiv:hep-th/9711200')).toBe(
        true,
      );
      expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
    });

    it(`${tool.name} leaves Unicode dashes in DOI operands untouched`, async () => {
      const h = startHarness();
      h.route('/literature', jsonResponse(emptyBody()));
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, {
        query: 'refersto:doi:10.1016/j.physletb\u20132012',
      });
      expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
        'doi:"10.1016/j.physletb\u20132012"',
      ]);
    });

    it.each([
      ['refersto:doi:10.48550/arXiv.1207.7214', 'refersto:recid:1124337'],
      ['citedby:10.48550/arXiv.1207.7214', 'citedby:recid:1124337'],
    ])(
      `${tool.name} resolves 10.48550/arXiv DOI relation %s via arxiv: fallback`,
      async (query, sent) => {
        const h = startHarness();
        h.route('/literature', (request) => {
          const params = new URL(request.url).searchParams;
          if (params.get('q') === 'doi:"10.48550/arXiv.1207.7214"') {
            return jsonResponse(
              literaturePage([
                { control_number: 1124337, dois: [{ value: '10.1016/j.physletb.2012.08.020' }] },
              ]),
            );
          }
          if (params.get('q') === 'arxiv:1207.7214') {
            return jsonResponse(
              literaturePage([
                { control_number: 1124337, arxiv_eprints: [{ value: '1207.7214' }] },
              ]),
            );
          }
          return params.has('format')
            ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
            : jsonResponse(literaturePage([{ control_number: 1124337 }]));
        });
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(result.isError).toBeFalsy();
        expect(
          h.requests.some(({ params }) => params.get('q') === 'doi:"10.48550/arXiv.1207.7214"'),
        ).toBe(true);
        expect(h.requests.some(({ params }) => params.get('q') === 'arxiv:1207.7214')).toBe(true);
        expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
      },
    );

    it(`${tool.name} rejects a fabricated 10.48550/arXiv DOI relation in 2 resolve requests`, async () => {
      const h = startHarness();
      h.route('/literature', jsonResponse(emptyBody()));
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, {
        query: 'refersto:doi:10.48550/arXiv.9999.99999',
      });
      expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
        'doi:"10.48550/arXiv.9999.99999"',
        'arxiv:9999.99999',
      ]);
    });

    it(`${tool.name} does not fall back to arxiv: when a 10.48550/arXiv DOI already has ambiguous DOI carriers`, async () => {
      const h = startHarness();
      h.route(
        '/literature',
        jsonResponse(
          literaturePage([
            { control_number: 111, dois: [{ value: '10.48550/arXiv.1207.7214' }] },
            { control_number: 222, dois: [{ value: '10.48550/arXiv.1207.7214' }] },
          ]),
        ),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, {
        query: 'refersto:doi:10.48550/arXiv.1207.7214',
      });
      expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
        'doi:"10.48550/arXiv.1207.7214"',
      ]);
    });

    it.each([
      ["a 't Hooft and refersto:arxiv:hep-th/9711200", "a 't Hooft and refersto:recid:451647"],
      ["a D'Hoker and refersto:arxiv:hep-th/9711200", "a D'Hoker and refersto:recid:451647"],
      [
        "a 't Hooft and a D'Hoker and refersto:arxiv:hep-th/9711200",
        "a 't Hooft and a D'Hoker and refersto:recid:451647",
      ],
    ])(
      `${tool.name} resolves trailing relation clauses past apostrophes in %s`,
      async (query, sent) => {
        const h = startHarness();
        h.route('/literature', (request) => {
          const params = new URL(request.url).searchParams;
          if (params.get('q') === 'arxiv:hep-th/9711200') {
            return jsonResponse(
              literaturePage([
                { control_number: 451647, arxiv_eprints: [{ value: 'hep-th/9711200' }] },
              ]),
            );
          }
          return params.has('format')
            ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
            : jsonResponse(literaturePage([{ control_number: 1124337 }]));
        });
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(result.isError).toBeFalsy();
        expect(h.requests.some(({ params }) => params.get('q') === 'arxiv:hep-th/9711200')).toBe(
          true,
        );
        expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
        const output = structured<{ notice?: string }>(result);
        expect(output.notice).toContain('refersto:recid:451647');
        expect(fullText(result)).toContain('refersto:recid:451647');
      },
    );

    it(`${tool.name} strips arXiv version suffixes past a leading apostrophe`, async () => {
      const h = startHarness();
      const query = "a 't Hooft and arxiv:hep-th/9409089v2";
      const sent = "a 't Hooft and arxiv:hep-th/9409089";
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([{ control_number: 376940 }])),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      expect(result.isError).toBeFalsy();
      expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
      const output = structured<{ notice?: string }>(result);
      expect(output.notice).toContain('arxiv:hep-th/9409089v2');
      expect(output.notice).toContain('arxiv:hep-th/9409089');
      expect(fullText(result)).toContain('arxiv:hep-th/9409089');
    });

    it.each([
      [
        'refersto:Maldacena:1997re',
        'texkey "Maldacena:1997re"',
        451647,
        ['Maldacena:1997re'],
        'refersto:recid:451647',
      ],
      [
        'citedby:texkey:Maldacena:1997re',
        'texkey "Maldacena:1997re"',
        451647,
        ['Maldacena:1997re'],
        'citedby:recid:451647',
      ],
      [
        'refersto:texkey Maldacena:1997re',
        'texkey "Maldacena:1997re"',
        451647,
        ['Maldacena:1997re'],
        'refersto:recid:451647',
      ],
      [
        'refersto texkey "de Wit:1984pk"',
        'texkey "de Wit:1984pk"',
        202378,
        ['deWit:1984wbb', 'de Wit:1984pk'],
        'refersto:recid:202378',
      ],
      [
        'refersto:de Wit:1984pk',
        'texkey "de Wit:1984pk"',
        202378,
        ['deWit:1984wbb', 'de Wit:1984pk'],
        'refersto:recid:202378',
      ],
      [
        'citedby:\u201cde Wit:1984pk\u201d',
        'texkey "de Wit:1984pk"',
        202378,
        ['deWit:1984wbb', 'de Wit:1984pk'],
        'citedby:recid:202378',
      ],
      [
        "refersto:'tHooft:1973jz",
        'texkey "\'tHooft:1973jz"',
        80491,
        ['tHooft:1973alw', "'tHooft:1973jz"],
        'refersto:recid:80491',
      ],
      [
        'refersto:van der Bij:1984bw',
        'texkey "van der Bij:1984bw"',
        204555,
        ['vanderBij:1984bw', 'van der Bij:1984bw'],
        'refersto:recid:204555',
      ],
      [
        'citedby:van den der Bij:1984bw',
        'texkey "van den der Bij:1984bw"',
        204556,
        ['van den der Bij:1984bw'],
        'citedby:recid:204556',
      ],
    ])(
      `${tool.name} resolves texkey relation %s to %s`,
      async (query, resolveQ, recid, texkeys, sent) => {
        const h = startHarness();
        h.route('/literature', (request) => {
          const params = new URL(request.url).searchParams;
          if (params.get('q') === resolveQ) {
            return jsonResponse(literaturePage([{ control_number: recid, texkeys }]));
          }
          return params.has('format')
            ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
            : jsonResponse(literaturePage([{ control_number: 1124337 }]));
        });
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(result.isError).toBeFalsy();
        expect(h.requests.filter(({ params }) => params.get('q') === resolveQ)).toHaveLength(1);
        expect(h.requests.some(({ params }) => params.get('q') === sent)).toBe(true);
        const output = structured<{ notice?: string }>(result);
        expect(output.notice).toContain('INSPIRE paper selectors resolved');
        expect(output.notice).toContain(sent);
        expect(fullText(result)).toContain(sent);
      },
    );

    it.each([
      ['refersto:Witten Maldacena:1997re', emptyBody()],
      ['refersto:a Maldacena:1997re', emptyBody()],
      ['refersto:higgs Maldacena:1997re', emptyBody()],
      ['citedby:Witten Maldacena:1997re', emptyBody()],
      [
        'refersto:Witten Maldacena:1997re',
        literaturePage([
          { control_number: 111, texkeys: ['Witten Maldacena:1997re'] },
          { control_number: 222, texkeys: ['Witten Maldacena:1997re'] },
        ]),
      ],
    ])(
      `${tool.name} leaves speculative unquoted multi-token texkey %s untouched when unresolved or ambiguous`,
      async (query, resolveBody) => {
        const h = startHarness();
        h.route('/literature', (request) => {
          const params = new URL(request.url).searchParams;
          if (params.get('q')?.startsWith('texkey ')) {
            return jsonResponse(resolveBody);
          }
          return params.has('format')
            ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
            : jsonResponse(literaturePage([{ control_number: 451647 }]));
        });
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(result.isError).toBeFalsy();
        expect(h.requests.some(({ params }) => params.get('q') === query)).toBe(true);
        const output = structured<{ notice?: string }>(result);
        expect(output.notice ?? '').not.toContain('INSPIRE paper selectors resolved');
      },
    );

    it.each([
      ['refersto:maldacena:1997re', emptyBody()],
      ['citedby:texkey:NotARealAuthor:2099zzz', emptyBody()],
      ['refersto:texkey:Witten Maldacena:1997re', emptyBody()],
      ['refersto:texkey Witten Maldacena:1997re', emptyBody()],
      ['refersto:"Witten Maldacena:1997re"', emptyBody()],
      [
        'refersto:Maldacena:1997re',
        literaturePage([{ control_number: 451647, texkeys: ['Other:1997re'] }]),
      ],
      [
        'refersto:Maldacena:1997re',
        literaturePage([
          { control_number: 111, texkeys: ['Maldacena:1997re'] },
          { control_number: 222, texkeys: ['Maldacena:1997re'] },
        ]),
      ],
    ])(
      `${tool.name} rejects unresolvable or ambiguous texkey %s as invalid_query`,
      async (query, body) => {
        const h = startHarness();
        h.route('/literature', jsonResponse(body));
        h.route('/literature/facets', facetResponder());
        const result = await runToolContract(tool, { query });
        expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
        expect(h.requests).toHaveLength(1);
      },
    );

    it(`${tool.name} keeps an unpublished recid (401 probe) intact so sibling recids still return with a notice`, async () => {
      const h = startHarness();
      const query = 'recid:1593170 or recid:1124337';
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.get('fields') === 'control_number' && params.get('q') === query) {
          return jsonResponse(literaturePage([{ control_number: 1124337 }]));
        }
        return params.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([{ control_number: 1124337 }]));
      });
      h.route(
        '/literature/1593170',
        jsonResponse({ message: 'Unauthorized', status: 401 }, { status: 401 }),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      expect(result.isError).toBeFalsy();
      const notice =
        'INSPIRE holds a literature record that it does not publish for recid 1593170.';
      expect(structured<{ notice?: string }>(result).notice).toContain(notice);
      expect(fullText(result)).toContain(notice);
      expect(h.requests.some(({ params }) => params.get('q') === query)).toBe(true);
    });

    it(`${tool.name} keeps HTTP 401 from search/export/facets as an HTTP error`, async () => {
      const h = startHarness();
      const unauthorized = jsonResponse({ message: 'Unauthorized', status: 401 }, { status: 401 });
      h.route('/literature', unauthorized);
      h.route('/literature/facets', unauthorized);
      const result = await runToolContract(tool, { query: 't higgs' });
      const error = errorEnvelope(result);
      expect(error.data?.status).toBe(401);
      expect(error.data?.reason).not.toBe('invalid_query');
    });
  }

  it.each([404, 410, 200, 401])(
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
          : status === 401
            ? 'INSPIRE holds a literature record that it does not publish for recid 2829718.'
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

  it('looks up a quoted or bare relation DOI once even with literal escapes and additional selectors', async () => {
    const h = startHarness();
    const doi = '10.1234/A"B\\C';
    const lookup = 'doi:"10.1234/A\\"B\\\\C"';
    h.route('/literature', (request) => {
      const q = new URL(request.url).searchParams.get('q');
      return jsonResponse(
        q === lookup
          ? literaturePage([{ control_number: 1379634, dois: [{ value: doi }] }])
          : emptyBody(),
      );
    });
    const query = `refersto:${lookup} or J/psi or citedby:doi:${doi} or doi:${doi}`;
    const sent = `refersto:recid:1379634 or "J/psi" or citedby:recid:1379634 or ${lookup}`;
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([lookup, sent]);
    expect(structured<{ notice: string }>(result).notice).toContain(sent);
    expect(fullText(result)).toContain(sent);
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

  it('deduplicates repeated texkey clauses while keeping case-distinct texkeys separate', async () => {
    const h = startHarness();
    const query = 'refersto:Maldacena:1997re or citedby:texkey:"Maldacena:1997re"';
    const sent = 'refersto:recid:451647 or citedby:recid:451647';
    h.route('/literature', (request) => {
      const q = new URL(request.url).searchParams.get('q');
      if (q === 'texkey "Maldacena:1997re"') {
        return jsonResponse(
          literaturePage([{ control_number: 451647, texkeys: ['Maldacena:1997re'] }]),
        );
      }
      return jsonResponse(literaturePage([{ control_number: 1124337 }]));
    });
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(result.isError).toBeFalsy();
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
      'texkey "Maldacena:1997re"',
      sent,
    ]);
  });

  it('still rejects bare numbers followed by a texkey token as invalid_query', async () => {
    const h = startHarness();
    h.route('/literature', jsonResponse(emptyBody()));
    const result = await runToolContract(searchLiteratureTool, {
      query: 'refersto:1124337 Maldacena:1997re',
    });
    expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
    expect(h.requests).toHaveLength(0);
  });

  it('rejects explicit quoted form even when the same text also appeared speculatively', async () => {
    const h = startHarness();
    h.route('/literature', jsonResponse(emptyBody()));
    const result = await runToolContract(searchLiteratureTool, {
      query: 'refersto:Witten Maldacena:1997re or refersto:"Witten Maldacena:1997re"',
    });
    expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
    expect(h.requests).toHaveLength(1);
  });

  it.each([
    [
      'refersto:math.AG/0601001',
      'arxiv:math.AG/0601001',
      'math.AG/0601001',
      'refersto:recid:708123',
    ],
    [
      'citedby:math.AG/0601001v2',
      'arxiv:math.AG/0601001',
      'math.AG/0601001',
      'citedby:recid:708123',
    ],
    [
      'refersto:q\u2013bio.GN/0601001',
      'arxiv:q-bio.GN/0601001',
      'q-bio.GN/0601001',
      'refersto:recid:708124',
    ],
  ])(
    'resolves bare old-style arXiv ID with subject class in %s',
    async (query, resolveQ, carried, sent) => {
      const h = startHarness();
      const recid = Number(sent.split(':').at(-1));
      h.route('/literature', (request) => {
        const q = new URL(request.url).searchParams.get('q');
        if (q === resolveQ) {
          return jsonResponse(
            literaturePage([{ control_number: recid, arxiv_eprints: [{ value: carried }] }]),
          );
        }
        return jsonResponse(literaturePage([{ control_number: 1124337 }]));
      });
      const result = await runToolContract(searchLiteratureTool, { query });
      expect(result.isError).toBeFalsy();
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([resolveQ, sent]);
    },
  );

  it.each([
    [
      "a 't Hooft and refersto:arxiv:hep-th/9711200 and t Higgs'",
      { kind: 'arxiv', relation: 'refersto', id: 'hep-th/9711200' },
    ],
    [
      "refersto:'tHooft:1973jz and t Higgs'",
      { kind: 'texkey', relation: 'refersto', id: "'tHooft:1973jz" },
    ],
    [
      'a \'t Hooft and t:"a \' b" and refersto:arxiv:hep-th/9711200',
      { kind: 'arxiv', relation: 'refersto', id: 'hep-th/9711200' },
    ],
  ])(
    'extracts relation clause past leading apostrophe + trailing quote in %s',
    (query, expected) => {
      expect(literatureQueryClauses(query)).toEqual([expect.objectContaining(expected)]);
    },
  );

  it.each([
    'spacedTexkey',
    'fourWordTexkey',
    'repeatedOpener',
    'nestedOpeners',
    'overlappingPrefixes',
    'unclosedOpener',
    'escapedDoi',
    'escapedDoiMissingClose',
    'longLineBreak',
    'crlfRuns',
  ] as const)(
    'bounds literatureQueryClauses on %s over a 64x span using thread CPU',
    { timeout: 0 },
    (shape) => {
      const input = (size: number) => {
        const unit = {
          spacedTexkey: 'refersto:de Wit:1984pk or ',
          fourWordTexkey: 'refersto:van den der Bij:1984bw or ',
          repeatedOpener: 'refersto:de ',
          nestedOpeners: 'refersto:(',
          overlappingPrefixes: 'refersto:texkey:texkey:',
          unclosedOpener: 'refersto:"de ',
          escapedDoi: '\\"\\\\',
          escapedDoiMissingClose: '\\"',
          longLineBreak: '§1 x',
          crlfRuns: '  \r\n',
        }[shape];
        const text = unit.repeat(Math.ceil(size / unit.length));
        if (shape === 'escapedDoi') return `refersto:doi:"10.1234/${text}"`;
        if (shape === 'escapedDoiMissingClose') return `refersto:doi:"10.1234/${text}`;
        if (shape === 'longLineBreak') return `${text}\ny`;
        return text;
      };
      for (const size of [10_000, 20_000, 40_000, 80_000, 160_000, 320_000]) {
        const growth = measureGrowth(
          literatureQueryClauses,
          { small: input(5_000), large: input(size) },
          { maxLargeMs: 100, maxRatio: 256 },
        );
        expect(growth.withinLimits, `${shape} ${size}: ${growth.summary}`).toBe(true);
      }
    },
  );
});
