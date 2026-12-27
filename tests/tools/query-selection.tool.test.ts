/**
 * @fileoverview Query selection contracts shared by the tools that send a caller
 * query: query characterization, empty recognized clauses (the literature tools
 * and the HEPData search), the arXiv version-suffix rewrite on every request of
 * a literature call, export filters, and reference-fallback verification.
 * @module tests/tools/query-selection.tool.test
 */
import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportCitationsTool } from '@/mcp-server/tools/definitions/export-citations.tool.js';
import { getCitationSummaryTool } from '@/mcp-server/tools/definitions/get-citation-summary.tool.js';
import { getPaperTool } from '@/mcp-server/tools/definitions/get-paper.tool.js';
import { searchHepdataTool } from '@/mcp-server/tools/definitions/search-hepdata.tool.js';
import { searchLiteratureTool } from '@/mcp-server/tools/definitions/search-literature.tool.js';
import {
  BIBTEX_ENTRIES,
  badRequestBody,
  dataPage,
  dossierMetadata,
  emptyBody,
  exportBody,
  facetResponder,
  jsonResponse,
  literatureBreakdownBody,
  literatureMetadata,
  literaturePage,
  pagedLiterature,
  textResponse,
  zeroCitationSummaryBody,
} from '../fixtures/inspire-upstream.js';
import { routeIndexedRecids } from '../fixtures/recid-presence.js';
import { type ServiceHarness, startHarness, stopHarness } from '../fixtures/service-harness.js';
import { errorEnvelope, fullText, structured } from '../fixtures/tool-result.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);

let h: ServiceHarness;
beforeEach(() => {
  h = startHarness();
});
afterEach(() => {
  stopHarness();
});

const validQueries = [
  'a: Witten',
  'a Witten',
  'a:(Witten or Maldacena)',
  'a:(not Witten)',
  'a: not Witten and Maldacena',
  '(t:higgs and not a:Witten)',
  't "a:"',
  't:"and or not"',
  't:/foo a: or bar/',
  't /foo a: or bar/',
  '/foo a: or bar/',
  'refersto:t:/foo a: not/',
  'https://example.org/a:',
  'doi:10.1016/j.physletb.2012.08.020',
  'arxiv:1207.7214',
  'authors.full_name:Witten',
  'refersto:recid:451647',
  'citedby:recid:1124337',
];

/** arXiv-shaped text that is not an arXiv clause value: sent as written, with no rewrite notice. */
const unrewrittenArxivForms = [
  'arxiv:1207.7214',
  'refersto:author:edward.witten.1',
  't "refersto:arxiv:1207.7214v2"',
  'refersto:(arxiv:1207.7214v2)',
  't "arxiv:1207.7214v2"',
  't 1207.7214v2',
  'arxiv:/1207\\.7214v2/',
  'https://arxiv.org/abs/1207.7214v2',
  'doi:10.48550/arXiv.1207.7214v2',
];

describe('query characterization', () => {
  it.each([
    'D-branes or dE/dx or date-added 2025 or first-author Witten',
    't J/psi or t: not J/psi or t:(J/psi or (Type-II and R-parity))',
    't (J/psi or upsilon) and production of J/psi',
    'metadata.field: ((J/psi or doi:10.1234/x) and R-parity)',
    'refersto:(doi:10.1234/x or J/psi) and t doi:10.1234/y',
    'doi:10.1016/j.physletb.2012.08.* or doi 10.1016/x? or J/psi*',
    'dois.value:10.1002/(A) or 10.1002/(A) or DOI:"10.1002/(A)"',
    'doi:/foo and J\\/psi/ or "J/psi or doi:10.1023/A" or J\\/psi',
    "t 'J/psi or upsilon' and a D'Hoker and t:J/psi",
    'de 2024-06->2024-07 or year-2012 or da-2023 or jy-2025',
    'find t J/psi or arxiv:(J/psi or R-parity)',
    'refersto:t:(J/psi or R-parity) or citedby: t:(J/psi or Type-II)',
    't: not (J/psi or (R-parity or Type-II)) and t /J\\/psi/',
    'doi:10.1234/x->10.1234/y or t-channel:foo',
    'title: (t:(doi:10.1234/foo) and J/psi) or t: (J/psi or doi:10.1234/foo)',
  ])('preserves query syntax and field values in %s', async (query) => {
    h.route('/literature', jsonResponse(literaturePage()));
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(structured<{ notice?: string }>(result).notice).toBeUndefined();
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([query]);
  });

  it.each(validQueries)('preserves legitimate selectors: %s', async (query) => {
    routeIndexedRecids(h, 451647);
    routeIndexedRecids(h, 1124337);
    h.route('/literature', jsonResponse(literaturePage()));
    const result = await runToolContract(searchLiteratureTool, { query });
    expect(result.isError).toBeFalsy();
    expect(h.requests.at(-1)?.params.get('q')).toBe(
      query.startsWith('doi:') ? 'doi:"10.1016/j.physletb.2012.08.020"' : query,
    );
  });

  it.each(unrewrittenArxivForms)(
    'preserves the version in %s with no version notice on either surface',
    async (query) => {
      h.route('/literature', jsonResponse(literaturePage()));
      const result = await runToolContract(searchLiteratureTool, { query });
      expect(structured<{ notice?: string }>(result).notice ?? '').not.toContain('version');
      expect(fullText(result)).not.toContain('version suffix');
      expect(h.requests[0]?.params.get('q')).toBe(
        query.startsWith('doi:') ? 'doi:"10.48550/arXiv.1207.7214v2"' : query,
      );
    },
  );
});

describe('literal compounds and exact DOIs', () => {
  const doi = '10.1002/1521-3978(200203)50:2<185::AID-PROP185>3.0.CO;2-S';
  it.each([
    ['doi:10.1234/A"B\\C and J/psi', 'doi:"10.1234/A\\"B\\\\C" and "J/psi"'],
    [
      'doi:10.1234/foo and arxiv:1207.7214V2 or J/psi',
      'doi:"10.1234/foo" and arxiv:1207.7214 or "J/psi"',
    ],
    ['J/psi or doi:10.1234/A"B and t “Higgs”', '"J/psi" or doi:"10.1234/A\\"B" and t "Higgs"'],
    [`doi:10.1234/${'\\'.repeat(988)}`, `doi:"10.1234/${'\\\\'.repeat(988)}"`],
    [`J/${'粒'.repeat(998)}`, `"J/${'粒'.repeat(998)}"`],
    [
      'J/psi and doi:10.1234/x or citedby:recid:451647 and eprint 1207.7214v2',
      '"J/psi" and doi:"10.1234/x" or citedby:recid:451647 and eprint 1207.7214',
    ],
  ])(
    'escapes literals once after enforcing the original size limit, case %#',
    async (query, sent) => {
      routeIndexedRecids(h, 451647);
      h.route('/literature', jsonResponse(literaturePage()));
      const result = await runToolContract(searchLiteratureTool, { query });
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual(
        query.includes('citedby:recid:451647') ? ['recid:451647', sent] : [sent],
      );
      expect(structured<{ notice: string }>(result).notice).toContain(sent);
      expect(fullText(result)).toContain(sent);
    },
  );

  it('rejects empty fields after an embedded literal DOI quote before any request', async () => {
    const result = await runToolContract(searchLiteratureTool, { query: 'doi:10.1234/A"B and a:' });
    expect(h.requests).toHaveLength(0);
    expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
  });

  it.each(['a theorem', 'AC Stark shift'])('names a possible operator in %s', async (query) => {
    h.route('/literature', jsonResponse(emptyBody()));
    const result = await runToolContract(searchLiteratureTool, {
      query: `cn atlas and (${query})`,
    });
    expect(structured<{ notice: string }>(result).notice).toContain(
      `may read "${query.split(' ')[0]}" as a field operator`,
    );
    expect(fullText(result)).toContain(`"${query}"`);
  });

  it('does not suggest quoting when matched records are not citeable', async () => {
    const summary = { ...zeroCitationSummaryBody(), hits: { total: { value: 12 } } };
    h.route('/literature/facets', facetResponder({ summary }));
    const result = await runToolContract(getCitationSummaryTool, { query: 'R parity violation' });
    expect(structured<{ notice: string }>(result).notice).not.toContain('field operator');
    expect(fullText(result)).not.toContain('field operator');
  });

  for (const tool of [searchLiteratureTool, exportCitationsTool, searchHepdataTool]) {
    it(`${tool.name} skips the hint past the last page`, async () => {
      h.route(
        '/literature',
        tool === searchLiteratureTool
          ? jsonResponse(literaturePage([], { total: 1 }))
          : pagedLiterature(['One:2020a']),
      );
      h.route('/data', jsonResponse(dataPage([], { total: 1 })));
      const result = await runToolContract(tool, { query: 'R parity violation', page: 3, size: 1 });
      expect(structured<{ notice: string }>(result).notice).toContain('past the last page');
      expect(fullText(result)).not.toContain('field operator');
    });
  }

  it('uses the quoted query for the optional breakdown too', async () => {
    h.route('/literature', jsonResponse(literaturePage()));
    h.route('/literature/facets', jsonResponse(literatureBreakdownBody({ total: 1 })));
    const query = `doi:${doi} or J/psi`;
    const sent = `doi:"${doi}" or "J/psi"`;
    const result = await runToolContract(searchLiteratureTool, { query, include_breakdown: true });
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([sent, sent]);
    expect(structured(result)).toMatchObject({ breakdown: { totalPapers: 1 } });
    expect(fullText(result)).toContain(sent);
  });

  it('checks the paper limit before escaping its DOI, keeping the carrier check', async () => {
    const paper = `10.1234/${'\\'.repeat(248)}`;
    h.route('/literature', jsonResponse(literaturePage()));
    const result = await runToolContract(getPaperTool, { paper });
    expect(h.requests.map(({ params }) => params.get('q'))).toEqual([
      `doi:"10.1234/${'\\\\'.repeat(248)}"`,
    ]);
    const error = errorEnvelope(result);
    expect(error.data?.reason).toBe('paper_not_found');
    expect(fullText(result)).toContain(error.data?.recovery?.hint);
  });

  it('fetches paper 1379634 by its publisher DOI with the verified projection', async () => {
    h.route('/literature', (request) => {
      const params = new URL(request.url).searchParams;
      if (params.get('q') === `doi:"${doi}"`)
        return jsonResponse(literaturePage([{ control_number: 1379634, dois: [{ value: doi }] }]));
      if (params.get('q') === 'recid:1379634')
        return jsonResponse(
          literaturePage([
            { ...dossierMetadata(1), control_number: 1379634, dois: [{ value: doi }] },
          ]),
        );
      return jsonResponse(emptyBody());
    });
    h.route('/data', jsonResponse(dataPage([])));
    const result = await runToolContract(getPaperTool, { paper: doi });
    expect(h.requests[0]?.params.get('q')).toBe(`doi:"${doi}"`);
    expect(structured(result)).toMatchObject({ recid: '1379634', resolvedAs: 'doi', dois: [doi] });
    expect(fullText(result)).toContain('1379634');
  });

  for (const tool of [
    searchLiteratureTool,
    getCitationSummaryTool,
    exportCitationsTool,
    searchHepdataTool,
  ]) {
    it.each([
      [
        'J/psi production and ((Type-II seesaw or R-parity) and not J-PARC) or t:(J/psi or upsilon)',
        '"J/psi" production and (("Type-II" seesaw or "R-parity") and not "J-PARC") or t:(J/psi or upsilon)',
      ],
      [
        't:not (J/psi or (R-parity and Type-II)) and T-duality',
        't:not (J/psi or (R-parity and Type-II)) and "T-duality"',
      ],
    ])(`${tool.name} quotes compounds outside nested field groups %#`, async (query, sent) => {
      h.route(
        '/literature',
        tool === searchLiteratureTool
          ? jsonResponse(literaturePage())
          : pagedLiterature(['One:2020a']),
      );
      h.route('/data', jsonResponse(dataPage()));
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, { query });
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual(
        tool === getCitationSummaryTool ? [sent, sent] : [sent],
      );
      expect(structured<{ notice: string }>(result).notice).toContain(sent);
      expect(fullText(result)).toContain(sent);
    });

    it(`${tool.name} preserves spaced operators and suggests quoting on zero matches`, async () => {
      const query = 'R parity violation';
      h.route(
        '/literature',
        tool === searchLiteratureTool ? jsonResponse(emptyBody()) : pagedLiterature([]),
      );
      h.route('/data', jsonResponse(dataPage([])));
      h.route('/literature/facets', facetResponder({ summary: zeroCitationSummaryBody() }));
      const result = await runToolContract(tool, { query });
      expect(h.requests[0]?.params.get('q')).toBe(query);
      for (const text of [structured<{ notice: string }>(result).notice, fullText(result)]) {
        expect(text).toMatch(/may read "R" as a field operator/);
        expect(text).toContain('"R parity violation"');
      }
    });
  }

  for (const tool of [searchLiteratureTool, getCitationSummaryTool, exportCitationsTool]) {
    it.each([
      [`doi:${doi} OR t-channel`, `doi:"${doi}" OR "t-channel"`],
      [
        'find DOI 10.1234/A(B(C)) or T-duality and eprint 1207.7214v2',
        'find DOI "10.1234/A(B(C))" or "T-duality" and eprint 1207.7214',
      ],
      [
        '(J/psi or (doi: 10.1023/A:1026654312961 and doi 10.1016/A.))',
        '("J/psi" or (doi: "10.1023/A:1026654312961" and doi "10.1016/A."))',
      ],
    ])(`${tool.name} prepares %s on every selection request`, async (query, sent) => {
      h.route(
        '/literature',
        tool === searchLiteratureTool
          ? (request) =>
              jsonResponse(
                literaturePage(
                  [
                    new URL(request.url).searchParams.get('fields') === 'control_number'
                      ? { control_number: 1124337 }
                      : literatureMetadata(),
                  ],
                  { total: 2 },
                ),
              )
          : pagedLiterature(['One:2020a', 'Two:2020b']),
      );
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(tool, {
        query,
        document_types: ['published'],
        ...(tool === getCitationSummaryTool ? {} : { page: 2, size: 1 }),
      });
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual([sent, sent]);
      expect(structured<{ notice: string }>(result).notice).toContain(sent);
      expect(fullText(result)).toContain(sent);
    });
  }
});

describe('empty recognized clauses', () => {
  for (const [definition, example] of [
    [searchLiteratureTool, 'a Witten'],
    [getCitationSummaryTool, 'a Witten'],
    [exportCitationsTool, 'a Witten'],
    [searchHepdataTool, 't higgs'],
  ] as const) {
    it.each([
      'a:',
      '(a:)',
      'a: and t higgs',
      't: or a Witten',
      'a: not',
      'a:(not)',
      'a: not not',
      'a:""',
      "a:''",
      'a: " "',
      'a:("")',
      'a: not ""',
      't:',
      'k:',
      'cn:',
      'date:',
      'refersto:',
      'a: and arxiv:1207.7214v2',
    ])(`${definition.name} rejects %s before requests`, async (query) => {
      h.route('/literature', jsonResponse(badRequestBody(), { status: 400 }));
      h.route('/literature/facets', jsonResponse(badRequestBody(), { status: 400 }));
      h.route('/data', jsonResponse(badRequestBody(), { status: 400 }));
      const result = await runToolContract(definition, { query });
      expect(h.requests).toHaveLength(0);
      const error = errorEnvelope(result);
      expect(error.data?.reason).toBe('invalid_query');
      expect(error.data?.recovery?.hint).toContain(example);
      expect(fullText(result)).toContain(error.data?.recovery?.hint);
      expect(h.requests).toHaveLength(0);
    });
  }

  it.each([
    'collaborations.value:LHCb',
    'keywords.value:"Inclusive"',
    'literature.control_number:1797621',
    'dois.value:"10.17182/hepdata.98625"',
    'top pair differential cross section 13 TeV',
    ...validQueries,
  ])('cern_inspire_search_hepdata forwards %s to the data collection unchanged', async (query) => {
    h.route('/literature', jsonResponse(emptyBody()));
    h.route('/data', jsonResponse(dataPage()));
    const result = await runToolContract(searchHepdataTool, { query });
    expect(result.isError).toBeFalsy();
    expect(h.requests).toHaveLength(query === 'literature.control_number:1797621' ? 2 : 1);
    expect(h.requests.at(-1)?.path).toBe('/api/data');
    expect(h.requests.at(-1)?.params.get('q')).toBe(query);
  });
});

describe('arXiv version suffixes', () => {
  const notice = (pairs: [string, string][]) =>
    `INSPIRE indexes arXiv IDs without a version suffix, so the suffix was removed: ${pairs
      .map(([written, sent]) => `"${written}" sent as "${sent}"`)
      .join('; ')}.`;

  /** Answers a literature search, a citation export, and the `fields=control_number` count. */
  const literatureResponder = (request: Request) => {
    const params = new URL(request.url).searchParams;
    if (params.has('format')) return textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)));
    return jsonResponse(
      params.get('fields') === 'control_number'
        ? literaturePage([{ control_number: 1124337, document_type: ['article'] }])
        : literaturePage(),
    );
  };

  const nested = '(cn atlas and eprint 1207.7214v12) or not arxiv:hep-th/9711200V3';
  const nestedSent = '(cn atlas and eprint 1207.7214) or not arxiv:hep-th/9711200';
  const nestedNotice = notice([
    ['eprint 1207.7214v12', 'eprint 1207.7214'],
    ['arxiv:hep-th/9711200V3', 'arxiv:hep-th/9711200'],
  ]);

  for (const definition of [searchLiteratureTool, exportCitationsTool, getCitationSummaryTool]) {
    it(`${definition.name} sends unrewritten arXiv text as written, with no version notice`, async () => {
      const query = 't "refersto:arxiv:1207.7214v2" and arxiv:1207.7214';
      h.route('/literature', literatureResponder);
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(definition, { query, year_to: 2026 });
      expect(structured<{ notice?: string }>(result).notice ?? '').not.toContain('version');
      expect(fullText(result)).not.toContain('version suffix');
      expect(h.requests.length).toBeGreaterThan(0);
      expect(h.requests.every((request) => request.params.get('q') === query)).toBe(true);
    });

    it(`${definition.name} sends the unversioned IDs on every request and names each rewrite on both surfaces`, async () => {
      h.route('/literature', literatureResponder);
      h.route('/literature/facets', facetResponder());
      const result = await runToolContract(definition, {
        query: nested,
        document_types: ['published'],
      });
      const output = structured<{ notice?: string; effectiveQuery?: string }>(result);
      expect(output.notice).toContain(nestedNotice);
      expect(fullText(result)).toContain(nestedNotice);
      expect(h.requests).toHaveLength(2);
      expect(h.requests.map((request) => request.params.get('q'))).toEqual([
        nestedSent,
        nestedSent,
      ]);
    });

    it(`${definition.name} rejects an empty clause beside a versioned ID before any request`, async () => {
      const result = await runToolContract(definition, { query: 'a: and arxiv:1207.7214v2' });
      expect(errorEnvelope(result).data?.reason).toBe('invalid_query');
      expect(h.requests).toHaveLength(0);
    });
  }

  it('cern_inspire_search_literature keeps the size-reduction and paging notices beside the rewrite', async () => {
    h.route('/literature', jsonResponse(literaturePage([literatureMetadata()], { next: true })));
    const result = await runToolContract(searchLiteratureTool, {
      query: 'arxiv:1207.7214v2',
      size: 1001,
    });
    const text = structured<{ notice?: string }>(result).notice ?? '';
    const expected = notice([['arxiv:1207.7214v2', 'arxiv:1207.7214']]);
    expect(text).toBe(
      `More results: request page 2 with size 1000. size 1001 reduced to 1000. ${expected}`,
    );
    expect(fullText(result)).toContain(expected);
    expect(h.requests[0]?.params.get('q')).toBe('arxiv:1207.7214');
  });

  it('cern_inspire_search_literature names the query it sent when nothing matched', async () => {
    h.route('/literature', jsonResponse(emptyBody()));
    const result = await runToolContract(searchLiteratureTool, { query: 'eprint 1207.7214v2' });
    const text = structured<{ notice?: string }>(result).notice ?? '';
    expect(text).toContain(notice([['eprint 1207.7214v2', 'eprint 1207.7214']]));
    expect(text).toContain('No INSPIRE literature matched "eprint 1207.7214".');
    expect(fullText(result)).toContain('No INSPIRE literature matched "eprint 1207.7214".');
  });

  it('cern_inspire_export_citations names the query it sent when nothing matched', async () => {
    h.route('/literature', textResponse(''));
    const result = await runToolContract(exportCitationsTool, { query: 'eprint 1207.7214v2' });
    const text = structured<{ notice?: string }>(result).notice ?? '';
    expect(text).toContain(notice([['eprint 1207.7214v2', 'eprint 1207.7214']]));
    expect(text).toContain('No INSPIRE literature matched "eprint 1207.7214";');
    expect(fullText(result)).toContain('No INSPIRE literature matched "eprint 1207.7214";');
  });

  it.each([1, 2])(
    'cern_inspire_export_citations sends the named-paper OR list unversioned on page %i, count request included',
    async (page) => {
      routeIndexedRecids(h, 451647);
      h.route('/literature', pagedLiterature(['Maldacena:1997re', 'ATLAS:2012yve']));
      const result = await runToolContract(exportCitationsTool, {
        query: 'recid:451647 or arxiv:1207.7214v2',
        page,
        size: 1,
      });
      const output = structured<{ entries: { texkey: string }[]; notice?: string }>(result);
      expect(output.entries.map((entry) => entry.texkey)).toEqual([
        page === 1 ? 'Maldacena:1997re' : 'ATLAS:2012yve',
      ]);
      const expected = notice([['arxiv:1207.7214v2', 'arxiv:1207.7214']]);
      expect(output.notice).toContain(expected);
      expect(fullText(result)).toContain(expected);
      if (page === 1) expect(output.notice).toContain('request page 2 with size 1');
      expect(h.requests).toHaveLength(page + 1);
      expect(h.requests[0]?.params.get('q')).toBe('recid:451647');
      for (const request of h.requests.slice(1)) {
        expect(request.params.get('q')).toBe('recid:451647 or arxiv:1207.7214');
      }
    },
  );

  it('cern_inspire_export_citations keeps the past-the-end notice beside the rewrite', async () => {
    routeIndexedRecids(h, 451647);
    h.route('/literature', pagedLiterature(['Maldacena:1997re', 'ATLAS:2012yve']));
    const result = await runToolContract(exportCitationsTool, {
      query: 'recid:451647 or 1207.7214V2',
      page: 5,
      size: 1,
    });
    const output = structured<{ entries: unknown[]; notice?: string }>(result);
    expect(output.entries).toEqual([]);
    expect(output.notice).toBe(
      `${notice([['1207.7214V2', '1207.7214']])} Page 5 is past the last page (2); request a lower page.`,
    );
    expect(fullText(result)).toContain(output.notice);
  });

  it('cern_inspire_get_citation_summary sends both facet requests unversioned and echoes the sent query as effectiveQuery and target.query', async () => {
    h.route('/literature/facets', facetResponder());
    const query = '(a Witten or arxiv:hep-th/9711200v3) and not t review';
    const sent = '(a Witten or arxiv:hep-th/9711200) and not t review';
    const result = await runToolContract(getCitationSummaryTool, { query });
    const output = structured<{
      effectiveQuery: string;
      notice?: string;
      target: { query: string };
    }>(result);
    const expected = notice([['arxiv:hep-th/9711200v3', 'arxiv:hep-th/9711200']]);
    expect(output.effectiveQuery).toBe(sent);
    expect(output.target.query).toBe(sent);
    expect(output.notice).toBe(expected);
    expect(fullText(result)).toContain(`**Query:** ${sent}`);
    expect(fullText(result)).toContain(`Query: ${sent}`);
    expect(fullText(result)).toContain(expected);
    expect(h.requests.map((request) => request.params.get('facet_name')).sort()).toEqual([
      'citation-summary',
      'citations-by-year',
    ]);
    expect(h.requests.every((request) => request.params.get('q') === sent)).toBe(true);
  });

  it('cern_inspire_get_citation_summary keeps the zero-summary notice beside the rewrite', async () => {
    h.route('/literature/facets', facetResponder({ summary: zeroCitationSummaryBody() }));
    const result = await runToolContract(getCitationSummaryTool, { query: 'arxiv:1207.7214v2' });
    const output = structured<{ notice?: string }>(result);
    expect(output.notice).toContain(notice([['arxiv:1207.7214v2', 'arxiv:1207.7214']]));
    expect(output.notice).toContain('No citeable papers matched');
    expect(fullText(result)).toContain(output.notice);
  });

  it.each(['arxiv:1207.7214v2', 'eprint 1207.7214V2', '1207.7214v2'])(
    'cern_inspire_search_hepdata sends %s as written, with no version notice',
    async (query) => {
      h.route('/data', jsonResponse(dataPage()));
      const result = await runToolContract(searchHepdataTool, { query });
      expect(result.isError).toBeFalsy();
      expect(fullText(result)).not.toContain('version suffix');
      expect(h.requests.map((request) => request.params.get('q'))).toEqual([query]);
    },
  );

  it('cern_inspire_get_paper resolves an upper-case V version suffix as the bare ID', async () => {
    h.route(
      '/literature',
      jsonResponse(
        literaturePage([literatureMetadata({ arxiv_eprints: [{ value: '1207.7214' }] })]),
      ),
      { once: true },
    );
    h.route('/literature', jsonResponse(literaturePage([dossierMetadata(3)])));
    h.route('/data', jsonResponse(dataPage()));
    const result = await runToolContract(getPaperTool, { paper: '1207.7214V2' });
    expect(structured<{ resolvedAs: string }>(result).resolvedAs).toBe('arxiv');
    expect(h.requests[0]?.params.get('q')).toBe('arxiv:1207.7214');
  });
});

describe('export filters', () => {
  it.each(['bibtex', 'latex-eu', 'latex-us'] as const)(
    'walks filtered %s pages through the last and past-end OR leftover',
    async (format) => {
      const keys = ['One:2020a', 'Two:2020b', 'Three:2020c', 'Four:2020d', 'Five:2020e'];
      const responder = pagedLiterature(keys, { leftover: true });
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        expect(params.getAll('doc_type')).toEqual(['published', 'review']);
        expect(params.getAll('subject')).toEqual(['Theory-HEP']);
        expect(params.get('earliest_date')).toBe('--1990');
        return responder(request);
      });
      for (let page = 1; page <= 4; page++) {
        const result = await runToolContract(exportCitationsTool, {
          query: 't:one or t:two',
          format,
          page,
          size: 2,
          document_types: ['published', 'review'],
          subjects: ['Theory-HEP'],
          year_to: 1990,
        });
        const output = structured<{
          entries: { texkey: string }[];
          truncated: boolean;
          appliedFilters: string;
        }>(result);
        expect(output.entries.map((entry) => entry.texkey)).toEqual(
          keys.slice((page - 1) * 2, page * 2),
        );
        expect(output.truncated).toBe(page < 3);
        expect(fullText(result)).toContain(output.appliedFilters);
        for (const entry of output.entries) expect(fullText(result)).toContain(entry.texkey);
      }
      expect(h.requests).toHaveLength(8);
      expect(h.requests[0]?.params.get('size')).toBe('3');
      expect(h.requests[0]?.params.has('page')).toBe(false);
    },
  );

  it.each([1, 3])('echoes filters on empty page %i', async (page) => {
    h.route('/literature', pagedLiterature([]));
    const result = await runToolContract(exportCitationsTool, {
      query: 't higgs',
      page,
      year_from: 2024,
    });
    const output = structured<{ entries: unknown[]; appliedFilters: string }>(result);
    expect(output.entries).toEqual([]);
    expect(output.appliedFilters).toBe('years=2024–');
    expect(fullText(result)).toContain('years=2024–');
  });

  it('shares blank handling and undocumented comma/case normalization', async () => {
    h.route('/literature', pagedLiterature([]));
    const input = exportCitationsTool.input.parse({
      query: 't higgs',
      document_types: 'PUBLISHED, review',
      subjects: 'theory-hep',
      year_from: '',
      year_to: '',
    });
    expect(input.document_types).toEqual(['published', 'review']);
    expect(input.subjects).toEqual(['Theory-HEP']);
    const result = await runToolContract(exportCitationsTool, input);
    expect(result.isError).toBeFalsy();
    expect(h.requests[0]?.params.has('earliest_date')).toBe(false);
  });

  it.each([
    { document_types: ['not-a-type'] },
    { subjects: ['not-a-subject'] },
    { year_from: 1899 },
  ])('rejects invalid filters %j without requests', async (filters) => {
    const result = await runToolContract(exportCitationsTool, { query: 't higgs', ...filters });
    expect(result.isError).toBe(true);
    expect(h.requests).toHaveLength(0);
  });
  it.each([1, 2])(
    'sends filters to every request on page %i and echoes both surfaces',
    async (page) => {
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES), 'application/x-bibtex')
          : jsonResponse({ hits: { total: 20, hits: [] } }),
      );
      const result = await runToolContract(exportCitationsTool, {
        query: 't higgs',
        page,
        document_types: ['published', 'review'],
        subjects: ['Theory-HEP'],
        year_from: 1980,
        year_to: 1990,
      });
      expect(result.isError).toBeFalsy();
      expect(h.requests).toHaveLength(2);
      for (const request of h.requests) {
        expect(request.params.getAll('doc_type')).toEqual(['published', 'review']);
        expect(request.params.getAll('subject')).toEqual(['Theory-HEP']);
        expect(request.params.get('earliest_date')).toBe('1980--1990');
      }
      const echo = 'document_types=published,review; subjects=Theory-HEP; years=1980–1990';
      expect(structured<{ appliedFilters: string }>(result).appliedFilters).toBe(echo);
      expect(fullText(result)).toContain(echo);
    },
  );
  it('rejects reversed year bounds before requests with typed recovery', async () => {
    h.route('/literature', textResponse('', 'application/x-bibtex'));
    const result = await runToolContract(exportCitationsTool, {
      query: 't higgs',
      year_from: 2024,
      year_to: 1990,
    });
    const error = errorEnvelope(result);
    expect(error.data?.reason).toBe('invalid_year_range');
    expect(fullText(result)).toContain(error.data?.recovery?.hint);
    expect(h.requests).toHaveLength(0);
  });
});

describe('reference fallback selection verification', () => {
  it.each(['mostcited', 'mostrecent'] as const)(
    'preserves useful unfiltered first-page fallback under %s in one request',
    async (sort) => {
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES))
          : jsonResponse(literaturePage()),
      );
      const search = await runToolContract(searchLiteratureTool, {
        query: 'Bibliographic reference 2012',
        size: 1,
        sort,
      });
      expect(structured<{ papers: { recid: string }[] }>(search).papers[0]?.recid).toBe('1124337');
      expect(fullText(search)).toContain('Observation of a new particle');
      const exported = await runToolContract(exportCitationsTool, {
        query: 'Bibliographic reference 2012',
        size: 1,
        sort,
      });
      expect(structured<{ entries: unknown[] }>(exported).entries).toHaveLength(1);
      expect(h.requests).toHaveLength(2);
    },
  );

  it.each(['bibtex', 'latex-eu', 'latex-us'] as const)(
    'preserves filtered %s Boolean selection through exhausted pages',
    async (format) => {
      const keys = ['One:2020a', 'Two:2020b'];
      const responder = pagedLiterature(keys, { leftover: true });
      h.route('/literature', responder);
      for (const page of [1, 2, 3]) {
        const result = await runToolContract(exportCitationsTool, {
          query: '(arxiv:1207.7214 or arxiv:1207.7235)',
          document_types: ['published'],
          page,
          size: 1,
          format,
        });
        expect(
          structured<{ entries: { texkey: string }[] }>(result).entries.map(
            (entry) => entry.texkey,
          ),
        ).toEqual(keys.slice(page - 1, page));
        expect(structured<{ truncated: boolean }>(result).truncated).toBe(page === 1);
        if (page < 3) expect(fullText(result)).toContain(keys[page - 1]);
      }
      expect(h.requests).toHaveLength(6);
    },
  );

  for (const definition of [searchLiteratureTool, exportCitationsTool]) {
    it.each([
      'arxiv:1207.7214',
      'doi:10.1016/j.physletb.2012.08.020',
      '((arxiv:1207.7214))',
      'arxiv:1207.7214 or arxiv:1207.7235',
      'refersto:recid:451647',
    ])(`${definition.name} keeps valid filtered selection for %s`, async (query) => {
      routeIndexedRecids(h, 451647);
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.has('format')) return textResponse(exportBody(BIBTEX_ENTRIES));
        return jsonResponse(
          params.get('fields') === 'control_number'
            ? literaturePage([{ control_number: 1124337, document_type: ['article'] }])
            : literaturePage(),
        );
      });
      const result = await runToolContract(definition, {
        query,
        document_types: ['published'],
        size: 1,
      });
      expect(result.isError).toBeFalsy();
      const output = structured<{ papers?: unknown[]; entries?: unknown[] }>(result);
      expect(output.papers ?? output.entries).toHaveLength(1);
      const selection = h.requests.filter((request) => request.params.has('doc_type'));
      expect(selection).toHaveLength(2);
      const sent = query.startsWith('doi:') ? 'doi:"10.1016/j.physletb.2012.08.020"' : query;
      expect(selection.every((request) => request.params.get('q') === sent)).toBe(true);
    });

    it(`${definition.name} keeps later unfiltered reference fallback within the verified count`, async () => {
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES.slice(0, 1)))
          : jsonResponse(literaturePage([literatureMetadata()], { total: 2 })),
      );
      const result = await runToolContract(definition, {
        query: 'Bibliographic reference',
        page: 2,
        size: 1,
        sort: 'mostcited',
      });
      const output = structured<{ papers?: unknown[]; entries?: unknown[] }>(result);
      expect(output.papers ?? output.entries).toHaveLength(1);
      expect(fullText(result)).toMatch(/Observation of a new particle|ATLAS:2012/);
      expect(h.requests).toHaveLength(2);
    });

    it.each([
      { document_types: ['thesis'] },
      { document_types: ['published', 'thesis'] },
      { subjects: ['Theory-HEP', 'Experiment-HEP'] },
      { year_to: 2011 },
    ])(`${definition.name} suppresses a required-title fallback under %j`, async (filters) => {
      const query = '(arxiv:1207.7214 or doi:10.1016/j.physletb.2012.08.020)';
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.has('format')) return textResponse(exportBody(BIBTEX_ENTRIES));
        return jsonResponse(
          literaturePage([
            { control_number: 1124337, titles: [{ title: 'Required fallback title' }] },
          ]),
        );
      });
      const result = await runToolContract(definition, { query, size: 1, ...filters });
      expect(result.isError).toBeFalsy();
      const output = structured<{
        papers?: unknown[];
        entries?: unknown[];
        totalCount?: number;
        truncated: boolean;
      }>(result);
      expect(output.papers ?? output.entries).toEqual([]);
      expect(output.truncated).toBe(false);
      expect(fullText(result)).not.toContain('Required fallback title');
      expect(fullText(result)).not.toContain('ATLAS:2012yve');
      expect(h.requests).toHaveLength(2);
      expect(h.requests.map(({ params }) => params.get('q'))).toEqual(
        Array(2).fill('(arxiv:1207.7214 or doi:"10.1016/j.physletb.2012.08.020")'),
      );
      const count = h.requests.find((request) => request.params.get('fields') === 'control_number');
      expect(count).toBeDefined();
      expect(count?.params.has('page')).toBe(false);
      for (const key of ['doc_type', 'subject', 'earliest_date']) {
        expect(count?.params.getAll(key)).toEqual(h.requests[0]?.params.getAll(key));
      }
    });

    it(`${definition.name} suppresses a repeated exhausted page and keeps its verified total`, async () => {
      h.route('/literature', (request) =>
        new URL(request.url).searchParams.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES))
          : jsonResponse(literaturePage()),
      );
      const result = await runToolContract(definition, {
        query: 'arxiv:1207.7214',
        page: 2,
        size: 1,
        sort: 'mostcited',
      });
      const output = structured<{
        papers?: unknown[];
        entries?: unknown[];
        totalCount?: number;
        truncated: boolean;
      }>(result);
      expect(output.papers ?? output.entries).toEqual([]);
      expect(output.truncated).toBe(false);
      expect(h.requests).toHaveLength(2);
      expect(fullText(result)).not.toContain('Observation of a new particle');
    });

    it(`${definition.name} propagates required verification failure on both surfaces`, async () => {
      h.route('/literature', (request) => {
        const params = new URL(request.url).searchParams;
        if (params.get('fields') === 'control_number')
          return jsonResponse(badRequestBody('Count [bad](https://example.org) <value>.'), {
            status: 400,
          });
        return params.has('format')
          ? textResponse(exportBody(BIBTEX_ENTRIES))
          : jsonResponse(literaturePage());
      });
      const result = await runToolContract(definition, { query: 'arxiv:1207.7214', year_to: 2011 });
      const error = errorEnvelope(result);
      expect(error.data?.reason).toBe('invalid_query');
      expect(error.message).toBe(
        'INSPIRE rejected the request: Count [bad](https://example.org) <value>.',
      );
      expect(fullText(result)).toContain('Count \\[bad\\]');
      expect(fullText(result)).not.toContain('ATLAS:2012yve');
    });
  }
});
