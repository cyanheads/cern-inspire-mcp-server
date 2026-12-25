/**
 * @fileoverview Contributor, supervisor, thesis, publication-link, and attachment
 * metadata through the dossier normalization seam.
 */
import { describe, expect, it } from 'vitest';
import { toLiteratureHit, toPaperLookup } from '@/services/inspire/normalize.js';
import type { RawLiteratureMetadata } from '@/services/inspire/types.js';
import { MARKUP_AS_TEXT, PUBLISHER_MARKUP } from '../fixtures/inspire-markup.js';
import {
  CONFERENCE_PAPERS,
  hit,
  MATERIAL_PAPERS,
  REFERENCE_PAPERS,
  supervisorEntry,
  THESES,
  WITHDRAWN_PAPERS,
} from '../fixtures/inspire-upstream.js';

const lookup = (
  metadata: RawLiteratureMetadata,
  cap = 25,
  offset = 0,
  maxReferences = 0,
  referenceOffset = 0,
) =>
  toPaperLookup(
    { control_number: 1500425, ...metadata },
    undefined,
    { resolvedAs: 'recid' },
    { status: 'none' },
    cap,
    offset,
    maxReferences,
    referenceOffset,
  );

describe('dossier metadata', () => {
  it('preserves multiple ordered roles without inferring an author role', () => {
    const result = lookup({
      authors: [
        { full_name: 'Editor', inspire_roles: ['editor', 'supervisor'] },
        { full_name: 'Unknown' },
      ],
    });
    expect(result.paper.authors).toEqual([
      { name: 'Editor', affiliations: [], roles: ['editor', 'supervisor'] },
      { name: 'Unknown', affiliations: [] },
    ]);
  });

  it('returns only public attachments with supplied metadata and no inferred fulltext', () => {
    const result = lookup({
      documents: [
        { url: 'https://example.org/hidden', hidden: true },
        { filename: 'missing.pdf' },
        { url: '  ' },
        {
          url: 'https://example.org/full',
          filename: 'fulltext.pdf',
          description: 'Proceedings',
          material: 'publication',
          fulltext: true,
          hidden: false,
        },
        { url: 'https://example.org/supplement', fulltext: false },
        { url: 'https://example.org/sparse.pdf' },
      ],
    });
    expect(result.paper.documents).toEqual([
      {
        url: 'https://example.org/full',
        filename: 'fulltext.pdf',
        description: 'Proceedings',
        material: 'publication',
        fulltext: true,
      },
      { url: 'https://example.org/supplement', fulltext: false },
      { url: 'https://example.org/sparse.pdf' },
    ]);
    expect(lookup({}).paper.documents).toEqual([]);
  });
  it('keeps roleless contributor identifiers and normalized paging independent of the upstream count', () => {
    const result = lookup(
      {
        author_count: 99,
        authors: [
          { full_name: '' },
          {
            full_name: 'Editor',
            ids: [{ schema: 'ORCID', value: '0000' }],
            affiliations: [{ value: 'CERN' }],
          },
        ],
      },
      1,
    );
    expect(result.authorsInRecord).toBe(1);
    expect(result.paper.authorCount).toBe(99);
    expect(result.paper.authors).toEqual([
      { name: 'Editor', orcid: '0000', affiliations: [{ name: 'CERN' }] },
    ]);
    expect(result.paper.nextAuthorOffset).toBeUndefined();
  });
});

const INSTITUTIONS = 'https://inspirehep.net/api/institutions';
const linked = (name: string, recid: number) => ({
  name,
  record: { $ref: `${INSTITUTIONS}/${recid}` },
});

describe('supervisors', () => {
  it('lists them apart from the contributors, in the contributor shape and record order', () => {
    const result = lookup({
      author_count: 1,
      authors: [{ full_name: 'Student' }],
      supervisors: [
        supervisorEntry(1, 'CERN'),
        { full_name: 'Unlinked, Sam', inspire_roles: ['supervisor'] },
        { full_name: '  ' },
        supervisorEntry(2),
      ],
    });
    expect(result.paper.supervisors).toEqual([
      {
        name: 'Roe, Richard 1',
        roles: ['supervisor'],
        recid: '3000001',
        bai: 'Richard.Roe.1',
        affiliations: [{ name: 'CERN' }],
      },
      { name: 'Unlinked, Sam', roles: ['supervisor'], affiliations: [] },
      {
        name: 'Roe, Richard 2',
        roles: ['supervisor'],
        recid: '3000002',
        bai: 'Richard.Roe.2',
        affiliations: [],
      },
    ]);
    expect(result.paper.authors).toEqual([{ name: 'Student', affiliations: [] }]);
    expect(result.paper.authorCount).toBe(1);
    expect(result.authorsInRecord).toBe(1);
  });

  it.each([
    [25, 0],
    [0, 0],
    [1, 0],
    [1, 1],
    [1, 2],
    [3, 9],
  ])(
    'lists all six at budget %i offset %i and leaves contributor paging as it was',
    (cap, offset) => {
      const contributors: RawLiteratureMetadata = {
        authors: [{ full_name: 'Student A' }, { full_name: 'Student B' }],
      };
      const supervisors = Array.from({ length: 6 }, (_, i) => supervisorEntry(i + 1));
      const without = lookup(contributors, cap, offset);
      const result = lookup({ ...contributors, supervisors }, cap, offset);
      const { supervisors: listed, ...rest } = result.paper;
      expect(listed?.map((s) => s.name)).toEqual(supervisors.map((s) => s.full_name));
      expect(rest).toEqual(without.paper);
      expect(result.authorsInRecord).toBe(without.authorsInRecord);
    },
  );

  it.each<[string, RawLiteratureMetadata]>([
    ['absent', {}],
    ['an empty list', { supervisors: [] }],
    [
      'only nameless entries',
      { supervisors: [{}, { full_name: '' }, { inspire_roles: ['supervisor'] }] },
    ],
  ])('stays absent, not empty, when supervisors is %s', (_label, metadata) => {
    expect('supervisors' in lookup(metadata).paper).toBe(false);
  });
});

describe('thesis details', () => {
  it.each([
    [
      'a PhD at one linked institution, without a defense date (2680186)',
      THESES.phd,
      { degreeType: 'PhD', institutions: [{ name: 'Calcutta U.', recid: '903457' }], date: '2023' },
    ],
    [
      "a Master's listing its institution unlinked and linked (2859264)",
      THESES.master,
      {
        degreeType: 'Master',
        institutions: [{ name: 'Minas Gerais U.', recid: '908193' }],
        defenseDate: '2024-10-25',
        date: '2024-12-13',
      },
    ],
    [
      'a PhD at two distinct institutions, one unlinked (2866041)',
      THESES.joint,
      {
        degreeType: 'PhD',
        institutions: [
          { name: 'Laboratoire de Physique de Clermont, France' },
          { name: 'Tech. U., Dortmund (main)', recid: '1088595' },
        ],
        date: '2024',
      },
    ],
  ])('reads %s', (_label, metadata, thesis) => {
    expect(lookup(metadata).paper.thesis).toEqual(thesis);
  });

  it.each([
    [
      'a name-only entry after the linked one',
      [linked('X U.', 1), { name: 'X U.' }],
      [{ name: 'X U.', recid: '1' }],
    ],
    [
      'a spelling variant',
      [{ name: 'Minas Gerais U' }, linked('Minas Gerais U.', 908193)],
      [{ name: 'Minas Gerais U' }, { name: 'Minas Gerais U.', recid: '908193' }],
    ],
    [
      'a case variant',
      [{ name: 'minas gerais u.' }, linked('Minas Gerais U.', 908193)],
      [{ name: 'minas gerais u.' }, { name: 'Minas Gerais U.', recid: '908193' }],
    ],
    [
      'two unlinked entries of one name',
      [{ name: 'X U.' }, { name: 'X U.' }],
      [{ name: 'X U.' }, { name: 'X U.' }],
    ],
    [
      'two linked entries of one name',
      [linked('X U.', 1), linked('X U.', 2)],
      [
        { name: 'X U.', recid: '1' },
        { name: 'X U.', recid: '2' },
      ],
    ],
    [
      'interleaved duplicates of two institutions',
      [{ name: 'A U.' }, linked('B U.', 2), linked('A U.', 1), { name: 'B U.' }, { name: 'C U.' }],
      [{ name: 'B U.', recid: '2' }, { name: 'A U.', recid: '1' }, { name: 'C U.' }],
    ],
    [
      'an entry whose record reference names no recid',
      [{ name: 'X U.', record: { $ref: `${INSTITUTIONS}/` } }, { name: 'X U.' }],
      [{ name: 'X U.' }, { name: 'X U.' }],
    ],
    [
      'a nameless linked entry',
      [{ record: { $ref: `${INSTITUTIONS}/7` } }, { name: '' }, { name: 'Y U.' }],
      [{ name: 'Y U.' }],
    ],
  ])('keeps institutions as recorded with %s', (_label, institutions, expected) => {
    expect(lookup({ thesis_info: { degree_type: 'PhD', institutions } }).paper.thesis).toEqual({
      degreeType: 'PhD',
      institutions: expected,
    });
  });

  it.each([
    [
      'only a degree type',
      { degree_type: 'Habilitation' },
      { degreeType: 'Habilitation', institutions: [] },
    ],
    [
      'only a defense date',
      { defense_date: '2020-01-31' },
      { defenseDate: '2020-01-31', institutions: [] },
    ],
    ['only a date', { date: '1999' }, { date: '1999', institutions: [] }],
  ] as const)('keeps thesis_info holding %s', (_label, thesisInfo, thesis) => {
    expect(lookup({ thesis_info: thesisInfo }).paper.thesis).toEqual(thesis);
  });

  it.each<[string, RawLiteratureMetadata]>([
    ['absent', {}],
    ['empty', { thesis_info: {} }],
    [
      'blank and nameless',
      {
        thesis_info: {
          degree_type: ' ',
          date: '',
          institutions: [{ name: '' }, { record: { $ref: `${INSTITUTIONS}/7` } }],
        },
      },
    ],
  ])('leaves thesis absent when thesis_info is %s', (_label, metadata) => {
    expect('thesis' in lookup(metadata).paper).toBe(false);
  });
});

describe('publication links', () => {
  it('makes an entry holding only conference links its own publication (1959589)', () => {
    expect(lookup(CONFERENCE_PAPERS.icm).paper.publications).toEqual([
      { year: 2023 },
      { cnum: 'C22-07-06.1', conferenceRecid: '1915801' },
    ]);
  });

  it('keeps journal, conference, and parent-record entries in record order (18076)', () => {
    expect(lookup(CONFERENCE_PAPERS.proceedings).paper.publications).toEqual([
      { journal: 'Phys.Rev.D', volume: '34', year: 1986, pages: '1642', articleId: '1642' },
      { cnum: 'C86-07-16', conferenceRecid: '965760', parentRecid: '256605' },
      { pages: '235-238', parentRecid: '568498' },
    ]);
  });

  it.each([
    [
      'journal data only',
      { journal_title: 'Phys.Lett.B', journal_volume: '716' },
      [{ journal: 'Phys.Lett.B', volume: '716' }],
    ],
    ['a CNUM only', { cnum: 'C22-07-06.1' }, [{ cnum: 'C22-07-06.1' }]],
    [
      'journal data and a CNUM',
      {
        journal_title: 'Phys.Rev.D',
        journal_volume: '34',
        page_start: '1642',
        cnum: 'C86-07-16',
        conference_record: { $ref: 'https://inspirehep.net/api/conferences/965760' },
      },
      [
        {
          journal: 'Phys.Rev.D',
          volume: '34',
          pages: '1642',
          cnum: 'C86-07-16',
          conferenceRecid: '965760',
        },
      ],
    ],
    [
      'a parent record only',
      { parent_record: { $ref: 'https://inspirehep.net/api/literature/568498' } },
      [{ parentRecid: '568498' }],
    ],
    [
      'a conference record only',
      { conference_record: { $ref: 'https://inspirehep.net/api/conferences/1915801' } },
      [{ conferenceRecid: '1915801' }],
    ],
    [
      'unreadable links and a blank CNUM',
      {
        cnum: ' ',
        conference_record: {},
        parent_record: { $ref: 'https://inspirehep.net/api/literature/' },
      },
      [],
    ],
  ])('reads an entry with %s', (_label, entry, publications) => {
    expect(lookup({ publication_info: [entry] }).paper.publications).toEqual(publications);
  });
});

describe('characterization of pre-change behavior preserved by #38 and #39', () => {
  it('omits withdrawn on non-withdrawn records even when the title mentions retraction or withdrawal', () => {
    const metadata: RawLiteratureMetadata = {
      control_number: 999901,
      titles: [{ title: 'RETRACTED ARTICLE: Withdrawn draft' }],
    };
    const searchRow = toLiteratureHit(hit(metadata, '999901'));
    const dossier = lookup(metadata).paper;
    expect('withdrawn' in searchRow).toBe(false);
    expect('withdrawn' in dossier).toBe(false);
  });

  it.each(['data', 'preprint', 'reprint', 'translation', 'software'])(
    'keeps a sole %s DOI as search doi',
    (material) => {
      const metadata: RawLiteratureMetadata = {
        control_number: 999902,
        titles: [{ title: 'Non-correction material DOI' }],
        dois: [{ value: '10.5281/zenodo.12345', material }],
      };
      expect(toLiteratureHit(hit(metadata, '999902')).doi).toBe('10.5281/zenodo.12345');
    },
  );

  it('keeps dois as a deduplicated string[] and omits doiMaterials when only untagged or publication DOIs exist', () => {
    const dossier = lookup(MATERIAL_PAPERS.astrometry1466282).paper;
    expect(dossier.dois).toEqual(['10.1103/PhysRevD.94.029902', '10.1103/PhysRevD.93.103010']);
    const untaggedOnly = lookup({
      dois: [
        { value: '10.1016/j.physletb.2012.08.020' },
        { value: '10.1016/j.physletb.2012.08.020', material: 'publication' },
      ],
    }).paper;
    expect(untaggedOnly.dois).toEqual(['10.1016/j.physletb.2012.08.020']);
    expect('doiMaterials' in untaggedOnly).toBe(false);
  });
});

describe('withdrawn, public notes, and related literature records (#38)', () => {
  it('emits withdrawn: true on search rows and dossiers for captured withdrawn records', () => {
    const frbHit = toLiteratureHit(hit(WITHDRAWN_PAPERS.frb1887326, '1887326'));
    expect(frbHit.withdrawn).toBe(true);
    expect(frbHit.publication).toBe('Nature 656 (2026) 260');
    expect(frbHit.doi).toBe('10.1038/s41586-022-04841-8');

    const frbDossier = lookup(WITHDRAWN_PAPERS.frb1887326).paper;
    expect(frbDossier.withdrawn).toBe(true);
    expect(frbDossier.notes).toEqual([
      { text: 'Updated to conform to the accepted version', source: 'arXiv' },
    ]);
    expect(frbDossier.relatedRecords).toEqual([]);

    const teleDossier = lookup(WITHDRAWN_PAPERS.teleparallel2802028).paper;
    expect(teleDossier.withdrawn).toBe(true);
    expect(teleDossier.notes).toEqual([
      { text: 'Withdrawn in light of new results', source: 'arXiv' },
    ]);
    expect(teleDossier.relatedRecords).toEqual([]);

    const rhicDossier = lookup(WITHDRAWN_PAPERS.rhic633725).paper;
    expect(rhicDossier.withdrawn).toBe(true);
    expect(rhicDossier.notes).toEqual([
      {
        text: 'Please note that the charged pion results from Au+Au collisions at sqrt{s_{NN}}=130 GeV at RHIC presented in this manuscript are superseded by the new results in a more comprehensive analysis. The paper reference is arXiv:0808.2041',
      },
    ]);
    expect(rhicDossier.relatedRecords).toEqual([{ recid: '793126', relation: 'successor' }]);
  });

  it('omits withdrawn when false or absent, and populates notes and relatedRecords on non-withdrawn records (1260785)', () => {
    const searchRow = toLiteratureHit(hit(WITHDRAWN_PAPERS.preliminary1260785, '1260785'));
    expect('withdrawn' in searchRow).toBe(false);

    const explicitFalse = toLiteratureHit(
      hit({ control_number: 1, titles: [{ title: 'Current' }], withdrawn: false }, '1'),
    );
    expect('withdrawn' in explicitFalse).toBe(false);
    expect('withdrawn' in lookup({ withdrawn: false }).paper).toBe(false);

    const dossier = lookup(WITHDRAWN_PAPERS.preliminary1260785).paper;
    expect('withdrawn' in dossier).toBe(false);
    expect(dossier.notes).toEqual([{ text: 'Preliminary results' }]);
    expect(dossier.relatedRecords).toEqual([{ recid: '1268151', relation: 'successor' }]);
  });

  it('drops hidden or blank public_notes and omits blank sources while keeping valid notes verbatim', () => {
    const dossier = lookup({
      public_notes: [
        { value: 'Secret internal note', source: 'INSPIRE', hidden: true },
        { value: '   ', source: 'arXiv' },
        { source: 'arXiv' },
        { value: 'Visible note', source: '  ', hidden: false },
        { value: 'Sourced note', source: 'arXiv' },
      ],
    }).paper;
    expect(dossier.notes).toEqual([
      { text: 'Visible note' },
      { text: 'Sourced note', source: 'arXiv' },
    ]);
    expect(lookup({}).paper.notes).toEqual([]);
  });

  it('accepts only INSPIRE literature $ref links in related_records and keeps optional open relation strings', () => {
    const dossier = lookup({
      related_records: [
        { record: { $ref: 'https://inspirehep.net/api/literature/793126' }, relation: 'successor' },
        { record: { $ref: 'https://inspirehep.net/literature/12345/' }, relation: 'predecessor' },
        { record: { $ref: 'https://inspirehep.net/api/literature/67890' } },
        { record: { $ref: 'https://inspirehep.net/api/literature/42' }, relation: '  ' },
        { record: { $ref: 'https://inspirehep.net/api/literature/101' }, relation: 'commented' },
        { record: { $ref: 'https://inspirehep.net/api/literature/202' }, relation: 'parent' },
        {
          record: { $ref: 'https://inspirehep.net/api/literature/303' },
          relation: 'future_relation',
        },
        // Rejected: non-literature collections, other hosts, malformed refs, >10 digits
        { record: { $ref: 'https://inspirehep.net/api/institutions/902725' }, relation: 'parent' },
        { record: { $ref: 'https://inspirehep.net/api/data/1860001' }, relation: 'parent' },
        { record: { $ref: 'https://example.test/api/literature/793126' }, relation: 'successor' },
        {
          record: { $ref: 'https://inspirehep.net/api/literature/unknown' },
          relation: 'successor',
        },
        {
          record: { $ref: 'https://inspirehep.net/api/literature/12345678901' },
          relation: 'successor',
        },
        { record: {}, relation: 'successor' },
        { relation: 'successor' },
      ],
    }).paper;
    expect(dossier.relatedRecords).toEqual([
      { recid: '793126', relation: 'successor' },
      { recid: '12345', relation: 'predecessor' },
      { recid: '67890' },
      { recid: '42' },
      { recid: '101', relation: 'commented' },
      { recid: '202', relation: 'parent' },
      { recid: '303', relation: 'future_relation' },
    ]);
    expect(lookup({}).paper.relatedRecords).toEqual([]);
  });
});

describe('erratum and correction material selection (#39)', () => {
  it.each<
    [string, RawLiteratureMetadata, { doi?: string | undefined; publication?: string | undefined }]
  >([
    [
      '1241574 (erratum DOI before untagged DOI)',
      MATERIAL_PAPERS.atlas1241574,
      { doi: '10.1016/j.physletb.2013.08.010', publication: 'Phys.Lett.B 726 (2013) 88-119' },
    ],
    [
      '1450011 (erratum DOI before untagged DOI)',
      MATERIAL_PAPERS.higgsPair1450011,
      { doi: '10.1103/PhysRevLett.117.012001', publication: 'Phys.Rev.Lett. 117 (2016) 012001' },
    ],
    [
      '303390 (erratum-only DOI with non-correction journal pub omits doi)',
      MATERIAL_PAPERS.pdg303390,
      { doi: undefined, publication: 'Phys.Lett.B 239 (1990) 1-515' },
    ],
    [
      '1886270 (erratum first in both publication_info and dois)',
      MATERIAL_PAPERS.aluminum1886270,
      { doi: '10.1140/epja/s10050-021-00513-9', publication: 'Eur.Phys.J.A 57 (2021) 232' },
    ],
    [
      '554931 (addendum-only publication kept via fallback; untagged DOI preferred)',
      MATERIAL_PAPERS.nuclear554931,
      { doi: '10.1006/adnd.2001.0863', publication: 'Atom.Data Nucl.Data Tabl. 79 (2001) 47-64' },
    ],
    [
      '1735859 (addendum-only pub and duplicated addendum DOI kept via fallback)',
      MATERIAL_PAPERS.addendum1735859,
      { doi: '10.1103/PhysRevD.100.035035', publication: 'Phys.Rev.D 100 (2019) 035035' },
    ],
    [
      '459719 (standalone corrigendum keeps erratum pub and erratum DOI)',
      MATERIAL_PAPERS.corrigendum459719,
      { doi: '10.1016/S0370-2693(97)01004-6', publication: 'Phys.Lett.B 412 (1997) 240-241' },
    ],
    [
      '2104945 (additional-material-only DOI is never selected)',
      MATERIAL_PAPERS.additionalOnly2104945,
      { doi: undefined, publication: undefined },
    ],
    [
      '1876582 (conference-only publication_info and additional-material DOIs select neither)',
      MATERIAL_PAPERS.conferenceAdditional1876582,
      { doi: undefined, publication: undefined },
    ],
    [
      '1415087 (publication tag beats erratum and additional material)',
      MATERIAL_PAPERS.threeMaterials1415087,
      { doi: '10.1063/1.4803455', publication: 'J.Math.Phys. 54 (2013) 053506' },
    ],
  ])('selects search doi and publication for %s', (_label, metadata, expected) => {
    const row = toLiteratureHit(hit(metadata, String(metadata.control_number)));
    expect(row.doi).toBe(expected.doi);
    expect(row.publication).toBe(expected.publication);
    if (expected.doi === undefined) expect('doi' in row).toBe(false);
    if (expected.publication === undefined) expect('publication' in row).toBe(false);
  });

  it('prefers non-correction non-publication materials over corrections, and lets conference-only pubinfo allow fallback', () => {
    const nonCorrectionBeatsErratum = toLiteratureHit(
      hit(
        {
          control_number: 999910,
          titles: [{ title: 'Translation vs erratum' }],
          publication_info: [
            {
              journal_title: 'Phys.Rev.D',
              journal_volume: '10',
              year: 2020,
              artid: '1',
              material: 'erratum',
            },
            {
              journal_title: 'Phys.Rev.D',
              journal_volume: '9',
              year: 2019,
              artid: '2',
              material: 'translation',
            },
          ],
          dois: [
            { value: '10.1000/err', material: 'erratum' },
            { value: '10.1000/tr', material: 'translation' },
          ],
        },
        '999910',
      ),
    );
    expect(nonCorrectionBeatsErratum.publication).toBe('Phys.Rev.D 9 (2019) 2');
    expect(nonCorrectionBeatsErratum.doi).toBe('10.1000/tr');

    const conferenceDoesNotBlockFallback = toLiteratureHit(
      hit(
        {
          control_number: 999911,
          titles: [{ title: 'Conference-only pubinfo with sole erratum DOI' }],
          publication_info: [
            {
              cnum: 'C22-07-06.1',
              conference_record: { $ref: 'https://inspirehep.net/api/conferences/1' },
            },
          ],
          dois: [{ value: '10.1000/only-erratum', material: 'erratum' }],
        },
        '999911',
      ),
    );
    expect('publication' in conferenceDoesNotBlockFallback).toBe(false);
    expect(conferenceDoesNotBlockFallback.doi).toBe('10.1000/only-erratum');

    const additionalPubNeverSelected = toLiteratureHit(
      hit(
        {
          control_number: 999912,
          titles: [{ title: 'Additional material pubinfo only' }],
          publication_info: [
            {
              journal_title: 'J.Math.Phys.',
              journal_volume: '57',
              year: 2016,
              artid: '024101',
              material: 'additional material',
            },
          ],
        },
        '999912',
      ),
    );
    expect('publication' in additionalPubNeverSelected).toBe(false);
  });

  it('attaches publications[].material and deduplicated doiMaterials on dossiers without emitting material-only entries', () => {
    const astrometry = lookup(MATERIAL_PAPERS.astrometry1466282).paper;
    expect(astrometry.dois).toEqual(['10.1103/PhysRevD.94.029902', '10.1103/PhysRevD.93.103010']);
    expect(astrometry.publications).toEqual([
      {
        journal: 'Phys.Rev.D',
        volume: '93',
        year: 2016,
        articleId: '103010',
        freetext: 'Physical Review D 93 (2016) 103010',
      },
      {
        journal: 'Phys.Rev.D',
        volume: '94',
        year: 2016,
        articleId: '029902',
        material: 'erratum',
      },
    ]);
    expect(astrometry.doiMaterials).toEqual([
      { doi: '10.1103/PhysRevD.94.029902', material: 'erratum' },
    ]);

    const addendum = lookup(MATERIAL_PAPERS.addendum1735859).paper;
    expect(addendum.doiMaterials).toEqual([
      { doi: '10.1103/PhysRevD.100.035035', material: 'addendum' },
    ]);

    const edge = lookup({
      publication_info: [
        { material: 'erratum' },
        { journal_title: 'Phys.Rev.D', material: '  erratum  ' },
        { cnum: 'C22-07-06.1', material: '   ' },
      ],
      dois: [
        { value: '10.1000/a', material: 'publication' },
        { value: '10.1000/b', material: '  erratum  ' },
        { value: '10.1000/b', material: 'erratum' },
        { value: '10.1000/b', material: 'addendum' },
        { value: '  ', material: 'erratum' },
      ],
    }).paper;
    expect(edge.publications).toEqual([
      { journal: 'Phys.Rev.D', material: 'erratum' },
      { cnum: 'C22-07-06.1' },
    ]);
    expect(edge.doiMaterials).toEqual([
      { doi: '10.1000/b', material: 'erratum' },
      { doi: '10.1000/b', material: 'addendum' },
    ]);
  });
});

describe('references (#46)', () => {
  it('characterizes pre-change default: omits all five reference fields when maxReferences is 0 or omitted', () => {
    for (const budget of [undefined, 0]) {
      const paper = lookup(REFERENCE_PAPERS.eightfold9159, 25, 0, budget).paper;
      expect('references' in paper).toBe(false);
      expect('referenceCount' in paper).toBe(false);
      expect('linkedReferenceCount' in paper).toBe(false);
      expect('referenceOffset' in paper).toBe(false);
      expect('nextReferenceOffset' in paper).toBe(false);
    }
  });

  it('normalizes all 36 captured references of recid 9159 in order (23 linked, 13 unlinked)', () => {
    const paper = lookup(REFERENCE_PAPERS.eightfold9159, 25, 0, 50, 0).paper;
    expect(paper.referenceCount).toBe(36);
    expect(paper.linkedReferenceCount).toBe(23);
    expect(paper.referenceOffset).toBe(0);
    expect('nextReferenceOffset' in paper).toBe(false);
    expect(paper.references).toHaveLength(36);
    expect(paper.references?.filter((r) => r.recid !== undefined)).toHaveLength(23);
    expect(paper.references?.filter((r) => r.recid === undefined)).toHaveLength(13);
    expect(paper.references?.[0]).toEqual({ recid: '2477', publication: 'Phys.Rev. 125 1067' });
    expect(paper.references?.[7]).toEqual({ publication: 'Nuovo Cim. 26 803' });
    expect(paper.references?.[11]).toEqual({ publication: 'Phys.Rev. 104 1164' });
    expect(paper.references?.[35]).toEqual({
      recid: '46788',
      publication: 'Phys.Rev.Lett. 12 237',
    });
  });

  it('normalizes captured quant-ph edge cases and drops label-only splitter artifacts', () => {
    const paper = lookup(REFERENCE_PAPERS.quantPhEdgeCases, 25, 0, 50, 0).paper;
    expect(paper.referenceCount).toBe(6);
    expect(paper.linkedReferenceCount).toBe(1);
    expect(paper.references).toEqual([
      { label: '214', url: 'https://www.cdot.in' },
      {
        label: 'Agr10',
        authors: ['Agrawal, G.P.'],
        doi: '10.1002/9780470918524',
        isbn: '9780470505113',
        text: ': Fiber-Optic Communication Systems. 4 th edition. John & Sons',
      },
      {
        label: '132',
        reportNumbers: ['CERN-2022'],
        text: 'ATLAS Software and Computing HL-LHC Roadmap. Tech. rep. 182. Geneva: (Cited on p: 42). url:',
      },
      {
        label: '34',
        recid: '2697017',
        title: 'Quantum algorithm for linear systems of equations',
        authors: ['W., Harrow A.', 'A., Hassidim', 'S., Lloyd'],
        arxivId: '0811.3171',
        text: 'arXiv preprint',
      },
      { label: 'HY12', text: 'He, B' },
      {
        label: '14',
        title: 'Cesium D Line Data',
        authors: ['Steck, Daniel A.'],
        url: 'http://steck.us/alkalidata',
        text: 'available online at (revision 2.1.4, 23 December)',
      },
    ]);
  });

  it('drops empty/label-only entries, ignores non-literature $ref, converts title markup, and trims fields', () => {
    const paper = lookup(
      {
        references: [
          {},
          { reference: {} },
          { reference: { label: '  1  ' } },
          { reference: { label: '2', publication_info: { year: 2020 } } },
          { reference: { title: { title: '<i>   </i>' } } },
          {
            record: { $ref: 'https://inspirehep.net/api/institutions/902725' },
            reference: { label: '3' },
          },
          {
            record: { $ref: 'https://inspirehep.net/api/data/1860001' },
            reference: {
              label: ' 4 ',
              title: { title: PUBLISHER_MARKUP.aps1331113Title },
              authors: [{ full_name: '  ' }, { full_name: ' Doe, Jane ' }],
              publication_info: { pubinfo_freetext: 'Proc. Workshop 2025' },
              dois: ['  ', ' 10.1000/first ', '10.1000/second'],
              arxiv_eprint: ' 2501.00001 ',
              urls: [
                { value: '' },
                { value: ' https://example.org/first ' },
                { value: 'https://example.org/second' },
              ],
              isbn: ' 978-0-12-345678-9 ',
              report_numbers: ['', ' CERN-TH-2025-01 ', ' DESY-25-001 '],
              misc: ['  ', ' part one ', ' part two '],
            },
          },
          {
            record: { $ref: 'https://inspirehep.net/literature/12345/' },
            reference: { label: '5' },
          },
          {
            record: { $ref: 'https://example.test/api/literature/999' },
            reference: { label: '6', misc: ['external host ref ignored'] },
          },
          {
            record: { $ref: 'https://inspirehep.net/api/literature/12345678901' },
            reference: { label: '7', misc: ['overlong recid ignored'] },
          },
        ],
      },
      25,
      0,
      50,
      0,
    ).paper;

    expect(paper.referenceCount).toBe(4);
    expect(paper.linkedReferenceCount).toBe(1);
    expect(paper.references).toEqual([
      {
        label: '4',
        title: MARKUP_AS_TEXT.aps1331113Title,
        authors: ['Doe, Jane'],
        publication: 'Proc. Workshop 2025',
        doi: '10.1000/first',
        arxivId: '2501.00001',
        url: 'https://example.org/first',
        isbn: '978-0-12-345678-9',
        reportNumbers: ['CERN-TH-2025-01', 'DESY-25-001'],
        text: 'part one part two',
      },
      { label: '5', recid: '12345' },
      { label: '6', text: 'external host ref ignored' },
      { label: '7', text: 'overlong recid ignored' },
    ]);
  });

  it('returns zero counts and empty array when maxReferences > 0 on a 0-ref record (2802028)', () => {
    const paper = lookup(REFERENCE_PAPERS.zeroRefs2802028, 25, 0, 50, 0).paper;
    expect(paper.referenceCount).toBe(0);
    expect(paper.linkedReferenceCount).toBe(0);
    expect(paper.referenceOffset).toBe(0);
    expect(paper.references).toEqual([]);
    expect('nextReferenceOffset' in paper).toBe(false);
  });

  it('partitions references across pages and sets nextReferenceOffset only when more remain', () => {
    const seen: NonNullable<ReturnType<typeof lookup>['paper']['references']> = [];
    for (const [offset, expectedLen, expectedNext] of [
      [0, 10, 10],
      [10, 10, 20],
      [20, 10, 30],
      [30, 6, undefined],
      [36, 0, undefined],
      [50, 0, undefined],
    ] as const) {
      const paper = lookup(REFERENCE_PAPERS.eightfold9159, 25, 0, 10, offset).paper;
      expect(paper.referenceCount).toBe(36);
      expect(paper.linkedReferenceCount).toBe(23);
      expect(paper.referenceOffset).toBe(offset);
      expect(paper.nextReferenceOffset).toBe(expectedNext);
      expect(paper.references).toHaveLength(expectedLen);
      seen.push(...(paper.references ?? []));
    }
    expect(seen).toEqual(lookup(REFERENCE_PAPERS.eightfold9159, 25, 0, 50, 0).paper.references);
  });
});
