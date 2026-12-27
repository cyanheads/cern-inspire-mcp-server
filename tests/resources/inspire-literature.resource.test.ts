/**
 * @fileoverview Tests for the `inspire://literature/{recid}` resource: param
 * validation, the dossier it returns (same data as `cern_inspire_get_paper` with
 * the default author cap), the declared `paper_not_found` contract with the
 * recid in its data, a failed HEPData availability lookup failing the read with
 * its own error, and the upstream failure classes the resource declares. The
 * handler runs on an `InspireService` over a
 * fake fetch; no live network.
 * @module tests/resources/inspire-literature.resource.test
 */

import { JsonRpcErrorCode, McpError } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { createPacer } from '@cyanheads/mcp-ts-core/utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { allResourceDefinitions } from '@/mcp-server/resources/definitions/index.js';
import { inspireLiteratureResource } from '@/mcp-server/resources/definitions/inspire-literature.resource.js';
import { getPaperTool, paperDossierSchema } from '@/mcp-server/tools/definitions/get-paper.tool.js';
import { MARKUP_AS_TEXT, PUBLISHER_MARKUP } from '../fixtures/inspire-markup.js';
import {
  CONFERENCE_PAPERS,
  dataPage,
  dossierMetadata,
  emptyBody,
  HIGGS,
  htmlResponse,
  jsonResponse,
  literaturePage,
  MATERIAL_PAPERS,
  mergedRecidResponse,
  multilingualPaper,
  notFoundBody,
  REFERENCE_PAPERS,
  rateLimitResponse,
  supervisorEntry,
  THESES,
  TWO_RECORD_PAPERS,
  WITHDRAWN_PAPERS,
} from '../fixtures/inspire-upstream.js';
import {
  type ServiceHarness,
  settleWithFakeTimers,
  startHarness,
  stopHarness,
} from '../fixtures/service-harness.js';

vi.mock('@/services/inspire/inspire-service.js', async (importOriginal) =>
  (await import('../fixtures/active-service.js')).withActiveService(await importOriginal()),
);

let h: ServiceHarness;

/** The resource's params schema, which a `resource()` definition may leave undefined. */
function paramsSchema() {
  const schema = inspireLiteratureResource.params;
  if (!schema) throw new Error('the resource declares no params schema');
  return schema;
}

beforeEach(() => {
  h = startHarness();
});

afterEach(() => {
  stopHarness();
  vi.useRealTimers();
});

const routeRecord = (metadata = dossierMetadata(3)) =>
  h.route('/literature', jsonResponse(literaturePage([metadata])));
const routeData = (body: unknown = dataPage()) => h.route('/data', jsonResponse(body));

const read = async (recid: string) =>
  await inspireLiteratureResource.handler(
    paramsSchema().parse({ recid }),
    createMockContext({
      errors: inspireLiteratureResource.errors,
      uri: new URL(`inspire://literature/${recid}`),
    }),
  );

/** Rejection of `read`, run on fake timers so a retry ladder settles instantly. */
const readFailure = async (recid: string): Promise<McpError> => {
  const outcome = await settleWithFakeTimers(() => read(recid));
  if (outcome.ok) throw new Error('expected the read to fail');
  expect(outcome.error).toBeInstanceOf(McpError);
  return outcome.error as McpError;
};

describe('definition', () => {
  it('is registered under its URI template with the JSON mime type and a one-hour public cache hint', () => {
    expect(allResourceDefinitions).toContain(inspireLiteratureResource);
    expect(inspireLiteratureResource.name).toBe('inspire_literature');
    expect(inspireLiteratureResource.mimeType).toBe('application/json');
    expect(inspireLiteratureResource.cacheHint).toEqual({ ttlMs: 3_600_000, cacheScope: 'public' });
  });

  it('has no list(), since the corpus is 1.9 M records', () => {
    expect(inspireLiteratureResource.list).toBeUndefined();
  });

  it('validates its body against the get_paper dossier schema', () => {
    expect(inspireLiteratureResource.output).toBe(getPaperTool.output);
  });

  it('declares paper_not_found, then the three shared INSPIRE reasons, with codes and read-worded hints', () => {
    const errors = inspireLiteratureResource.errors ?? [];

    expect(errors.map((e) => [e.reason, e.code])).toEqual([
      ['paper_not_found', JsonRpcErrorCode.NotFound],
      ['inspire_rate_limited', JsonRpcErrorCode.RateLimited],
      ['pacer_shed', JsonRpcErrorCode.RateLimited],
      ['upstream_unreadable', JsonRpcErrorCode.ServiceUnavailable],
    ]);
    expect(errors[0]?.recovery).toBe(
      'Find the record with cern_inspire_search_literature using title words, an author, or the arXiv number, then call cern_inspire_get_paper with its recid.',
    );
    expect(errors[1]?.recovery).toContain('read the resource again');
    expect(errors[2]?.recovery).toContain('read the resource again');
    expect(errors[3]?.recovery).toContain('cern_inspire_search_literature using query "recid:N"');
  });
});

describe('params', () => {
  it.each(['1', '451647', '1124337', '123456789', '0000001'])('accepts recid %s', (recid) => {
    expect(paramsSchema().safeParse({ recid }).success).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['text', 'abc'],
    ['an arXiv ID', '1207.7214'],
    ['an ins-prefixed id', 'ins1124337'],
    ['ten digits', '1234567890'],
    ['a negative number', '-1'],
    ['padded with a space', ' 12'],
    ['a trailing newline', '12\n'],
    ['two ids', '1,2'],
  ])('rejects a recid that is %s', (_label, recid) => {
    expect(paramsSchema().safeParse({ recid }).success).toBe(false);
  });

  it('rejects a missing recid and a non-string recid', () => {
    expect(paramsSchema().safeParse({}).success).toBe(false);
    expect(paramsSchema().safeParse({ recid: 451647 }).success).toBe(false);
  });
});

describe('handler', () => {
  it('serves language tags and printed affiliations without contacts in the cached dossier', async () => {
    routeRecord(multilingualPaper());
    routeData();
    const paper = paperDossierSchema.parse(await read(HIGGS.recid));
    expect(paper.languages).toEqual(['en', 'fr', 'de']);
    expect(paper.titleTranslations).toEqual([
      { title: 'Einstein [text]', language: 'de' },
      { title: 'Untyped' },
    ]);
    expect(paper.authors[0]).not.toHaveProperty('rawAffiliations');
    expect(paper.authors[1]?.rawAffiliations).toEqual([
      'Lab [one]',
      'Institute',
      'Faculty Paris',
      'College',
    ]);
    expect(paper.supervisors?.[0]?.rawAffiliations).toEqual(['University', 'Campus']);
    expect(JSON.stringify(paper)).not.toContain('example.invalid');
  });

  it('shares contributor roles and public document metadata at the first 25 entries', async () => {
    routeRecord(
      dossierMetadata(30, {
        authors: Array.from({ length: 30 }, (_, index) => ({
          full_name: `Editor ${index}`,
          inspire_roles: ['editor', 'supervisor'],
        })),
        documents: [
          { url: 'https://example.org/full.pdf', filename: 'fulltext.pdf', fulltext: true },
          { url: 'https://example.org/hidden', hidden: true },
        ],
      }),
    );
    routeData();
    const paper = await read(HIGGS.recid);
    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper.authors).toHaveLength(25);
    expect(paper.authors[24]).toEqual({
      name: 'Editor 24',
      affiliations: [],
      roles: ['editor', 'supervisor'],
    });
    expect(paper.authorOffset).toBe(0);
    expect(paper.nextAuthorOffset).toBe(25);
    expect(paper.documents).toEqual([
      { url: 'https://example.org/full.pdf', filename: 'fulltext.pdf', fulltext: true },
    ]);
    expect(h.requests).toHaveLength(2);
  });
  it('reads the record and its HEPData availability in two requests, with no resolve step', async () => {
    routeRecord(dossierMetadata(3));
    routeData();

    const paper = await read(HIGGS.recid);

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper).toMatchObject({ recid: HIGGS.recid, resolvedAs: 'recid', authorCount: 3 });
    expect(paper.hepdata).toMatchObject({ status: 'available', latestVersion: 2, tableCount: 3 });
    expect(h.requests.map((r) => r.path).sort()).toEqual(['/api/data', '/api/literature']);
    expect(h.requests.find((r) => r.path === '/api/literature')?.params.get('q')).toBe(
      `recid:${HIGGS.recid}`,
    );
    expect(h.requests.find((r) => r.path === '/api/data')?.params.get('q')).toBe(
      `literature.control_number:${HIGGS.recid}`,
    );
  });

  it('caps the authors at 25 and keeps the full count in authorCount', async () => {
    routeRecord(dossierMetadata(2_932));
    routeData();

    const paper = await read(HIGGS.recid);

    expect(paper.authors).toHaveLength(25);
    expect(paper.authorCount).toBe(2_932);
    expect(paper.authorOffset).toBe(0);
    expect(paper.nextAuthorOffset).toBe(25);
    expect(paper.authors[24]?.name).toBe('Doe, Jane 25');
  });

  it('returns the same dossier cern_inspire_get_paper returns for the same record', async () => {
    routeRecord(dossierMetadata(40));
    routeData();
    const paper = await read(HIGGS.recid);
    h = startHarness();
    routeRecord(dossierMetadata(40));
    routeData();

    const result = await runToolContract(getPaperTool, { paper: HIGGS.recid });

    const { truncated, shown, cap, notice, ...tool } = result.structuredContent as Record<
      string,
      unknown
    >;
    expect({ truncated, shown, cap, notice }).toEqual({
      truncated: true,
      shown: 25,
      cap: 25,
      notice: `Showing positions 1–25 of 40 available contributors; call cern_inspire_get_paper with paper "${HIGGS.recid}", author_offset 25 and max_authors 25 to continue. You may also raise max_authors.`,
    });
    expect(paper).toEqual(tool);
  });

  it('requests no reference projections and omits all five reference fields even when upstream includes references', async () => {
    routeRecord(REFERENCE_PAPERS.eightfold9159);
    routeData(emptyBody());

    const paper = await read('9159');

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(
      h.requests.find((r) => r.path === '/api/literature')?.params.get('fields'),
    ).not.toContain('references');
    expect('references' in paper).toBe(false);
    expect('referenceCount' in paper).toBe(false);
    expect('linkedReferenceCount' in paper).toBe(false);
    expect('referenceOffset' in paper).toBe(false);
    expect('nextReferenceOffset' in paper).toBe(false);
  });

  it('serves withdrawn status, public notes, related records, and material labels identically to cern_inspire_get_paper', async () => {
    const combined = {
      ...WITHDRAWN_PAPERS.rhic633725,
      publication_info: MATERIAL_PAPERS.astrometry1466282.publication_info,
      dois: MATERIAL_PAPERS.astrometry1466282.dois,
    };
    routeRecord(combined);
    routeData(emptyBody());
    const paper = await read('633725');
    h = startHarness();
    routeRecord(combined);
    routeData(emptyBody());
    const result = await runToolContract(getPaperTool, { paper: '633725' });

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper.withdrawn).toBe(true);
    expect(paper.notes).toHaveLength(1);
    expect(paper.relatedRecords).toEqual([{ recid: '793126', relation: 'successor' }]);
    expect(paper.publications[1]?.material).toBe('erratum');
    expect(paper.doiMaterials).toEqual([
      { doi: '10.1103/PhysRevD.94.029902', material: 'erratum' },
    ]);
    const { truncated, shown, cap, notice, ...tool } = result.structuredContent as Record<
      string,
      unknown
    >;
    expect({ truncated, shown, cap, notice }).toEqual({
      truncated: false,
      shown: 0,
      cap: 25,
      notice: undefined,
    });
    expect(paper).toEqual(tool);
  });

  it('returns a record without HEPData tables as hepdata none', async () => {
    routeRecord(dossierMetadata(1));
    routeData(emptyBody());

    expect((await read(HIGGS.recid)).hepdata).toEqual({ status: 'none' });
  });

  it('returns the supervisors, thesis details, and conference links cern_inspire_get_paper returns', async () => {
    const thesis = {
      ...THESES.master,
      supervisors: [
        ...THESES.master.supervisors,
        ...Array.from({ length: 29 }, (_, i) => supervisorEntry(i + 3)),
      ],
      publication_info: CONFERENCE_PAPERS.proceedings.publication_info,
    };
    const recid = String(thesis.control_number);
    routeRecord(thesis);
    routeData(emptyBody());
    const paper = await read(recid);
    h = startHarness();
    routeRecord(thesis);
    routeData(emptyBody());

    const result = await runToolContract(getPaperTool, { paper: recid });

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper.supervisors).toHaveLength(30);
    expect(paper.authors[0]?.affiliations).toEqual([{ name: 'Minas Gerais U.', recid: '908193' }]);
    expect(paper.supervisors?.[0]?.affiliations).toEqual([
      { name: 'Minas Gerais U.', recid: '908193' },
    ]);
    expect(paper.thesis).toEqual({
      degreeType: 'Master',
      institutions: [{ name: 'Minas Gerais U.', recid: '908193' }],
      defenseDate: '2024-10-25',
      date: '2024-12-13',
    });
    expect(paper.publications).toEqual([
      { journal: 'Phys.Rev.D', volume: '34', year: 1986, pages: '1642', articleId: '1642' },
      { cnum: 'C86-07-16', conferenceRecid: '965760', parentRecid: '256605' },
      { pages: '235-238', parentRecid: '568498' },
    ]);
    const { truncated, shown, cap, notice, ...tool } = result.structuredContent as Record<
      string,
      unknown
    >;
    expect({ truncated, shown, cap, notice }).toEqual({
      truncated: false,
      shown: 1,
      cap: 25,
      notice: undefined,
    });
    expect(paper).toEqual(tool);
  });

  it('names the supervisors, thesis details, and conference links in its description', () => {
    expect(inspireLiteratureResource.description).toMatch(/every thesis supervisor/);
    expect(inspireLiteratureResource.description).toMatch(/thesis details/);
    expect(inspireLiteratureResource.description).toMatch(/conference and proceedings links/);
  });

  it('carries a two-record paper’s other record in hepdata.otherRecords, each linked by record number', async () => {
    routeRecord(dossierMetadata(1, { control_number: 1797621 }));
    routeData(dataPage(TWO_RECORD_PAPERS['1797621']));

    const paper = await read('1797621');

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper.hepdata).toMatchObject({
      recordDoi: '10.17182/hepdata.98625',
      hepdataUrl: 'https://www.hepdata.net/record/98625',
      otherRecords: [
        {
          inspireDataRecid: '2890786',
          recordDoi: '10.17182/hepdata.156903',
          latestVersion: 1,
          tableCount: 1,
          hepdataUrl: 'https://www.hepdata.net/record/156903',
        },
      ],
    });
  });

  it("fails the read with the availability lookup's own error instead of serving a degraded body", async () => {
    routeRecord(dossierMetadata(1));
    h.route('/data', new Response('down', { status: 503 }));

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({ status: 503 });
  });

  it.each([
    [
      'a 429',
      () => rateLimitResponse('7'),
      JsonRpcErrorCode.RateLimited,
      { reason: 'inspire_rate_limited', retryAfter: 7 },
    ],
    [
      'an HTML page',
      () => htmlResponse(),
      JsonRpcErrorCode.ServiceUnavailable,
      { reason: 'upstream_unreadable' },
    ],
  ])('fails the read when the availability lookup gets %s', async (_label, reply, code, data) => {
    routeRecord(dossierMetadata(1));
    h.route('/data', reply);

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(code);
    expect(error.data).toMatchObject(data);
  });

  it('returns JSON and renders nothing: line breaks, brackets, and non-markup angle brackets stay as received', async () => {
    routeRecord(dossierMetadata(1, { titles: [{ title: 'Title\r\nwith [brackets] <tags>' }] }));
    routeData();

    const paper = await read(HIGGS.recid);

    expect(paper.title).toBe('Title\r\nwith [brackets] <tags>');
  });

  it('converts publisher markup in the title, alternate titles, and abstract to text', async () => {
    routeRecord(
      dossierMetadata(1, {
        titles: [
          { title: PUBLISHER_MARKUP.aps1331113Title },
          { title: PUBLISHER_MARKUP.deGruyter2830751Title },
        ],
        abstracts: [{ source: 'Elsevier', value: PUBLISHER_MARKUP.elsevier3200944Abstract }],
      }),
    );
    routeData();

    const paper = await read(HIGGS.recid);

    expect(paper).toEqual(expect.schemaMatching(inspireLiteratureResource.output));
    expect(paper).toMatchObject({
      title: MARKUP_AS_TEXT.aps1331113Title,
      alternateTitles: [MARKUP_AS_TEXT.deGruyter2830751Title],
      abstract: MARKUP_AS_TEXT.elsevier3200944Abstract,
      abstractSource: 'Elsevier',
    });
  });
});

describe('a recid INSPIRE merged into another record', () => {
  const MERGED = '2829718';
  const SURVIVOR = '1797621';

  it('serves the surviving record, with mergedFrom naming the recid in the URI', async () => {
    h.route('/literature', (request) =>
      jsonResponse(
        new URL(request.url).searchParams.get('q') === `recid:${SURVIVOR}`
          ? literaturePage([dossierMetadata(3, { control_number: Number(SURVIVOR) })])
          : emptyBody(),
      ),
    );
    routeData();
    h.route(`/literature/${MERGED}`, mergedRecidResponse(SURVIVOR));

    const body = await read(MERGED);

    expect(body).toMatchObject({ recid: SURVIVOR, mergedFrom: MERGED, resolvedAs: 'recid' });
    expect(inspireLiteratureResource.output?.parse(body)).toMatchObject({ mergedFrom: MERGED });
    expect(h.requests.filter((r) => r.path === `/api/literature/${MERGED}`)).toHaveLength(1);
  });
});

describe('paper_not_found', () => {
  it('fails an empty record read with the declared reason, NotFound, and the recid in its data, once INSPIRE answers 404 for the recid', async () => {
    h.route('/literature', jsonResponse(emptyBody()));
    routeData(emptyBody());
    h.route('/literature/99999999', jsonResponse(notFoundBody(), { status: 404 }));

    const error = await read('99999999').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message: 'No INSPIRE literature record has recid 99999999.',
      data: { reason: 'paper_not_found', recid: '99999999' },
    });
    expect(h.requests.map((r) => r.path).sort()).toEqual([
      '/api/data',
      '/api/literature',
      '/api/literature/99999999',
    ]);
  });

  it('fails an unpublished recid (HTTP 401 on record probe) with paper_not_found and the unpublished explanation', async () => {
    h.route('/literature', jsonResponse(emptyBody()));
    routeData(emptyBody());
    h.route(
      '/literature/1593170',
      jsonResponse({ message: 'Unauthorized', status: 401 }, { status: 401 }),
    );

    const error = await read('1593170').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message: 'INSPIRE holds a literature record that it does not publish for recid 1593170.',
      data: { reason: 'paper_not_found', recid: '1593170' },
    });
  });

  it('fails a merged recid whose target is unpublished (301 -> 401) with paper_not_found naming both recids', async () => {
    h.route('/literature', jsonResponse(emptyBody()));
    routeData(emptyBody());
    h.route('/literature/2829718', mergedRecidResponse('1593170'));
    h.route(
      '/literature/1593170',
      jsonResponse({ message: 'Unauthorized', status: 401 }, { status: 401 }),
    );

    const error = await read('2829718').catch((e: unknown) => e);

    expect(error).toBeInstanceOf(McpError);
    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      message:
        'INSPIRE holds a literature record that it does not publish for recid 1593170 (merged from recid 2829718).',
      data: { reason: 'paper_not_found', recid: '2829718' },
    });
  });

  it('keeps an HTTP 401 from /literature search as an HTTP error, not paper_not_found', async () => {
    h.route('/literature', jsonResponse({ message: 'Unauthorized', status: 401 }, { status: 401 }));
    routeData(emptyBody());

    const error = await readFailure('1593170');

    expect(error.data?.reason).not.toBe('paper_not_found');
    expect(error.data?.status).toBe(401);
  });

  it('fails a literature hit that carries no metadata', async () => {
    h.route('/literature', jsonResponse({ hits: { total: 1, hits: [{ id: '5' }] } }));
    routeData(emptyBody());

    await expect(read('5')).rejects.toMatchObject({ data: { reason: 'paper_not_found' } });
  });

  it('reports not found, not the lookup failure, when the record is missing and the availability lookup failed', async () => {
    h.route('/literature', jsonResponse(emptyBody()));
    h.route('/data', new Response('down', { status: 503 }));
    h.route('/literature/99999999', jsonResponse(notFoundBody(), { status: 404 }));

    const error = await readFailure('99999999');

    expect(error).toMatchObject({
      code: JsonRpcErrorCode.NotFound,
      data: { reason: 'paper_not_found' },
    });
  });
});

describe('upstream failures', () => {
  it('reports a 429 as inspire_rate_limited with the wait INSPIRE asked for', async () => {
    h.route('/literature', rateLimitResponse('120'));
    routeData();

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(error.data).toMatchObject({ reason: 'inspire_rate_limited', retryAfter: 120 });
  });

  it.each([
    ['an HTML page', () => htmlResponse()],
    ['truncated JSON', () => new Response('{"hits":', { status: 200 })],
    ['JSON without the search envelope', () => jsonResponse({ hits: {} })],
  ])('reports %s as upstream_unreadable', async (_label, reply) => {
    h.route('/literature', reply);
    routeData();

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(JsonRpcErrorCode.ServiceUnavailable);
    expect(error.data).toMatchObject({ reason: 'upstream_unreadable' });
  });

  it('reports a full outbound queue as pacer_shed with a retryAfter', async () => {
    h = startHarness({
      pacer: createPacer({ name: 'test', limits: [{ requests: 1, perMs: 60_000 }] }),
    });
    await h.pacer.run(async () => undefined);

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(JsonRpcErrorCode.RateLimited);
    expect(error.data).toMatchObject({ reason: 'pacer_shed' });
    expect((error.data as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
  });

  it.each([
    [503, JsonRpcErrorCode.ServiceUnavailable],
    [504, JsonRpcErrorCode.Timeout],
  ])('reports a persistent HTTP %i with its classified code', async (status, code) => {
    h.route('/literature', new Response('upstream trouble', { status }));
    routeData();

    const error = await readFailure(HIGGS.recid);

    expect(error.code).toBe(code);
    expect(error.data).toMatchObject({ status });
  });

  it('reports a cancelled read as the signal reason, not as a missing paper', async () => {
    const controller = new AbortController();
    controller.abort();
    const ctx = createMockContext({
      errors: inspireLiteratureResource.errors,
      signal: controller.signal,
    });

    const error = await Promise.resolve(
      inspireLiteratureResource.handler(paramsSchema().parse({ recid: HIGGS.recid }), ctx),
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toMatchObject({ data: { reason: 'paper_not_found' } });
    expect(h.requests).toHaveLength(0);
  });
});
