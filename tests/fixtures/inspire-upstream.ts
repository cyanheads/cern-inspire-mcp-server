/**
 * @fileoverview Upstream INSPIRE response bodies in the shapes the design's API
 * Reference records, for service and tool tests. Papers carry real identifiers
 * (recids, arXiv IDs, DOIs); people are synthetic (`Doe, Jane`, `Jane.Doe.1`).
 * Builders take overrides so a test states only what it varies; absent upstream
 * fields stay absent.
 * @module tests/fixtures/inspire-upstream
 */

import type {
  CitationExportFormat,
  RawAuthorMetadata,
  RawCitationBucketSet,
  RawCitationSummaryResponse,
  RawCitationsByYearResponse,
  RawDataDoi,
  RawDataMetadata,
  RawExperimentMetadata,
  RawHit,
  RawInstitutionMetadata,
  RawLiteratureAuthor,
  RawLiteratureBreakdownResponse,
  RawLiteratureMetadata,
  RawSearchEnvelope,
} from '@/services/inspire/types.js';

export const INSPIRE_ORIGIN = 'https://inspirehep.net';

/** The paper a good share of the fixtures describe: the 2012 Higgs observation. */
export const HIGGS = {
  recid: '1124337',
  arxiv: '1207.7214',
  doi: '10.1016/j.physletb.2012.08.020',
};

/** hep-th/9711200, an old-style arXiv ID. */
export const MALDACENA = { recid: '451647', arxiv: 'hep-th/9711200' };

/** `value` without `keys`: how a test drops an optional upstream field (not sets it to `undefined`). */
export function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

// ─── Envelopes ──────────────────────────────────────────────────────────────

/** One search hit: `{ id, created, updated, links, metadata }`. */
export function hit<M>(metadata: M | undefined, id?: string): RawHit<M> {
  return {
    ...(id !== undefined && { id }),
    ...(metadata !== undefined && { metadata }),
  };
}

/** A search envelope; `total` defaults to the hit count, `next` adds `links.next`. */
export function searchBody<M>(
  hits: readonly RawHit<M>[],
  options: { next?: boolean; total?: number } = {},
): RawSearchEnvelope<M> {
  return {
    hits: { total: options.total ?? hits.length, hits: [...hits] },
    links: {
      self: 'https://inspirehep.net/api/literature?q=x',
      ...(options.next && { next: 'https://inspirehep.net/api/literature?q=x&page=2' }),
    },
  } as RawSearchEnvelope<M>;
}

/** The zero-hit page of any search endpoint. */
export const emptyBody = () => searchBody<never>([]);

// ─── Literature ─────────────────────────────────────────────────────────────

export function literatureMetadata(
  overrides: Partial<RawLiteratureMetadata> = {},
): RawLiteratureMetadata {
  return {
    control_number: Number(HIGGS.recid),
    titles: [
      {
        title:
          'Observation of a new particle in the search for the Standard Model Higgs boson with the ATLAS detector at the LHC',
      },
    ],
    first_author: { full_name: 'Doe, Jane', recid: 1000001 },
    author_count: 2932,
    collaborations: [{ value: 'ATLAS' }],
    earliest_date: '2012-09-17',
    document_type: ['article'],
    citation_count: 12345,
    citation_count_without_self_citations: 11800,
    arxiv_eprints: [{ value: HIGGS.arxiv, categories: ['hep-ex'] }],
    dois: [{ value: HIGGS.doi }],
    publication_info: [
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '716',
        year: 2012,
        page_start: '1',
        page_end: '29',
      },
    ],
    abstracts: [
      {
        source: 'arXiv',
        value: 'A search for the Standard Model Higgs boson in proton-proton collisions.',
      },
    ],
    ...overrides,
  };
}

/** A 1961-style record: no arXiv, no DOI, free-text publication info, no first author. */
export function sparseLiteratureMetadata(): RawLiteratureMetadata {
  return {
    control_number: 1000,
    titles: [{ title: 'Partial symmetries of weak interactions' }],
    earliest_date: '1961',
    document_type: ['article'],
    publication_info: [{ pubinfo_freetext: 'Nucl.Phys. 22 (1961) 579-588' }],
  };
}

/** A literature search page of one hit per metadata object, ids taken from `control_number`. */
export function literaturePage(
  metadata: readonly RawLiteratureMetadata[] = [literatureMetadata()],
  options: { next?: boolean; total?: number } = {},
) {
  return searchBody(
    metadata.map((m) =>
      hit(m, m.control_number === undefined ? undefined : String(m.control_number)),
    ),
    options,
  );
}

/** A dossier record: `n` synthetic authors with affiliations and ids, ahead of the usual fields. */
export function dossierMetadata(
  authorTotal: number,
  overrides: Partial<RawLiteratureMetadata> = {},
): RawLiteratureMetadata {
  const authors: RawLiteratureAuthor[] = Array.from({ length: authorTotal }, (_, i) => ({
    full_name: `Doe, Jane ${i + 1}`,
    affiliations: [{ value: 'Example Institute' }],
    record: { $ref: `https://inspirehep.net/api/authors/${2000000 + i}` },
    ids: [{ schema: 'INSPIRE BAI', value: `Jane.Doe.${i + 1}` }],
  }));
  return literatureMetadata({
    authors,
    author_count: authorTotal,
    accelerator_experiments: [
      {
        legacy_name: 'CERN-LHC-ATLAS',
        record: { $ref: 'https://inspirehep.net/api/experiments/1108541' },
      },
    ],
    keywords: [{ value: 'Higgs particle' }, { value: 'Higgs particle' }],
    inspire_categories: [{ term: 'Experiment-HEP' }],
    refereed: true,
    citeable: true,
    core: true,
    texkeys: ['ATLAS:2012yve'],
    ...overrides,
  });
}

/** Printed affiliations with synthetic contact text and mixed title language tags. */
export const multilingualPaper = () =>
  dossierMetadata(2, {
    titles: [{ title: 'Title' }, { title: 'Alternate' }],
    languages: ['en', 'fr', 'de'],
    title_translations: [
      { title: '<i>Einstein</i> [text]', language: 'de' },
      { title: 'Untyped' },
      { title: '  ', language: 'fr' },
    ],
    authors: [
      { full_name: 'A', raw_affiliations: [{ value: 'user@example.invalid' }] },
      {
        full_name: 'B',
        raw_affiliations: [
          { value: 'Lab [one] (user@example.invalid)' },
          { value: 'Institute' },
          { value: 'Faculty<editor@example.invalid> Paris' },
          { value: 'College(Email: author@example.invalid)' },
        ],
      },
    ],
    supervisors: [
      {
        full_name: 'C',
        raw_affiliations: [
          { value: 'University; email: other@example.invalid' },
          { value: 'Campus(user@example.invalid)' },
          { value: '(Email: other@example.invalid)' },
        ],
      },
    ],
  });

// ─── Theses and conference contributions ────────────────────────────────────

const INSPIRE_API = 'https://inspirehep.net/api';
const MINAS_GERAIS_AFFILIATION = {
  value: 'Minas Gerais U.',
  record: { $ref: `${INSPIRE_API}/institutions/908193` },
};

/** Supervisor `n` as the dossier selection returns one: name, profile record, BAI, role. */
export const supervisorEntry = (n: number, affiliation?: string): RawLiteratureAuthor => ({
  full_name: `Roe, Richard ${n}`,
  record: { $ref: `${INSPIRE_API}/authors/${3000000 + n}` },
  ids: [{ schema: 'INSPIRE BAI', value: `Richard.Roe.${n}` }],
  ...(affiliation !== undefined && { affiliations: [{ value: affiliation }] }),
  inspire_roles: ['supervisor'],
});

/**
 * Theses shaped as INSPIRE serves the dossier selection: the student in
 * `authors`, supervisors in their own `supervisors` array, and `thesis_info`.
 * Recids, institutions, and dates are the real records'; people are synthetic.
 */
export const THESES = {
  /** 2680186: a PhD at one linked institution, with a date and no defense date. */
  phd: {
    control_number: 2680186,
    author_count: 1,
    authors: [{ full_name: 'Doe, Jane 1' }],
    supervisors: [supervisorEntry(1)],
    document_type: ['thesis'],
    publication_info: [{ year: 2023 }],
    thesis_info: {
      date: '2023',
      institutions: [
        { record: { $ref: `${INSPIRE_API}/institutions/903457` }, name: 'Calcutta U.' },
      ],
      degree_type: 'PhD',
    },
  },
  /** 2859264: a Master's, its institution listed name-only and again with its record. */
  master: {
    control_number: 2859264,
    author_count: 1,
    authors: [{ full_name: 'Doe, Jane 2', affiliations: [MINAS_GERAIS_AFFILIATION] }],
    supervisors: [{ ...supervisorEntry(2), affiliations: [MINAS_GERAIS_AFFILIATION] }],
    document_type: ['thesis'],
    publication_info: [{ year: 2024 }],
    thesis_info: {
      date: '2024-12-13',
      institutions: [
        { name: 'Minas Gerais U.' },
        { record: { $ref: `${INSPIRE_API}/institutions/908193` }, name: 'Minas Gerais U.' },
      ],
      degree_type: 'Master',
      defense_date: '2024-10-25',
    },
  },
  /** 2866041: a PhD at two distinct institutions, the first unlinked. */
  joint: {
    control_number: 2866041,
    author_count: 1,
    authors: [{ full_name: 'Doe, Jane 3' }],
    supervisors: [supervisorEntry(3)],
    document_type: ['thesis'],
    publication_info: [{ year: 2024 }],
    thesis_info: {
      institutions: [
        { name: 'Laboratoire de Physique de Clermont, France' },
        {
          record: { $ref: `${INSPIRE_API}/institutions/1088595` },
          name: 'Tech. U., Dortmund (main)',
        },
      ],
      date: '2024',
      degree_type: 'PhD',
    },
  },
} satisfies Record<string, RawLiteratureMetadata>;

/**
 * Conference contributions shaped as INSPIRE serves `publication_info`: an entry
 * can hold only the conference number (`cnum`), the conference record, and the
 * parent record (the proceedings volume or book). Real recids and CNUMs.
 */
export const CONFERENCE_PAPERS = {
  /** 1959589: a year-only entry, then the conference link alone. */
  icm: {
    control_number: 1959589,
    author_count: 1,
    authors: [{ full_name: 'Doe, Jane' }],
    publication_info: [
      { year: 2023 },
      { conference_record: { $ref: `${INSPIRE_API}/conferences/1915801` }, cnum: 'C22-07-06.1' },
    ],
  },
  /** 18076: a journal entry, a conference entry in proceedings 256605, and pages in parent record 568498. */
  proceedings: {
    control_number: 18076,
    author_count: 2,
    authors: [{ full_name: 'Doe, Jane' }, { full_name: 'Roe, Richard' }],
    publication_info: [
      {
        journal_volume: '34',
        artid: '1642',
        year: 1986,
        page_start: '1642',
        journal_title: 'Phys.Rev.D',
      },
      {
        conference_record: { $ref: `${INSPIRE_API}/conferences/965760` },
        parent_record: { $ref: `${INSPIRE_API}/literature/256605` },
        cnum: 'C86-07-16',
      },
      {
        page_end: '238',
        page_start: '235',
        parent_record: { $ref: `${INSPIRE_API}/literature/568498` },
      },
    ],
  },
} satisfies Record<string, RawLiteratureMetadata>;

// ─── Withdrawn records, public notes, and related literature records ────────

/**
 * Real INSPIRE literature records carrying `withdrawn`, `public_notes`, and
 * `related_records` (captured live from INSPIRE-HEP).
 */
export const WITHDRAWN_PAPERS = {
  /** 1887326: withdrawn, arXiv public note, editorial-note DOI, no material on publication_info. */
  frb1887326: {
    control_number: 1887326,
    titles: [
      { title: 'Sub-second periodicity in a fast radio burst' },
      { title: 'Sub-second periodicity in a fast radio burst' },
      { title: 'Retraction Note: Sub-second periodicity in a fast radio burst' },
      { title: 'RETRACTED ARTICLE: Sub-second periodicity in a fast radio burst' },
    ],
    arxiv_eprints: [{ categories: ['astro-ph.HE'], value: '2107.08463' }],
    dois: [
      { value: '10.1038/s41586-022-04841-8' },
      { material: 'publication', value: '10.1038/s41586-022-04841-8' },
      { material: 'editorial note', value: '10.1038/s41586-026-10799-8' },
    ],
    publication_info: [
      {
        journal_title: 'Nature',
        journal_volume: '656',
        year: 2026,
        page_start: '260',
        artid: '260',
      },
      {
        journal_title: 'Nature',
        journal_volume: '607',
        year: 2022,
        page_start: '256',
        page_end: '259',
      },
    ],
    withdrawn: true,
    public_notes: [{ source: 'arXiv', value: 'Updated to conform to the accepted version' }],
  },
  /** 2802028 (arXiv:2406.17594): withdrawn with an arXiv withdrawal note and no related_records. */
  teleparallel2802028: {
    control_number: 2802028,
    titles: [{ title: 'The Classical Limit of Teleparallel Gravity' }],
    arxiv_eprints: [{ categories: ['physics.hist-ph', 'gr-qc'], value: '2406.17594' }],
    withdrawn: true,
    public_notes: [{ source: 'arXiv', value: 'Withdrawn in light of new results' }],
  },
  /** 633725: withdrawn, unsourced superseding note, and a successor link to 793126. */
  rhic633725: {
    control_number: 633725,
    titles: [
      {
        title:
          'Production of Charged Pions and Hadrons in Au+Au Collisions at $\\sqrt{s_{NN}}$=130GeV',
      },
    ],
    arxiv_eprints: [{ categories: ['nucl-ex'], value: 'nucl-ex/0311017' }],
    withdrawn: true,
    public_notes: [
      {
        value:
          'Please note that the charged pion results from Au+Au collisions at sqrt{s_{NN}}=130 GeV at RHIC presented in this manuscript are superseded by the new results in a more comprehensive analysis. The paper reference is arXiv:0808.2041',
      },
    ],
    related_records: [
      { record: { $ref: `${INSPIRE_API}/literature/793126` }, relation: 'successor' },
    ],
  },
  /** 1260785: non-withdrawn record with a public note and a successor link to 1268151. */
  preliminary1260785: {
    control_number: 1260785,
    titles: [
      {
        title:
          'Azimuthal anisotropy harmonics in ultra-central PbPb collisions at sqrts_NN = 2.76 TeV',
      },
    ],
    public_notes: [{ value: 'Preliminary results' }],
    related_records: [
      { record: { $ref: `${INSPIRE_API}/literature/1268151` }, relation: 'successor' },
    ],
  },
} satisfies Record<string, RawLiteratureMetadata>;

// ─── Material-tagged DOIs and publication_info ──────────────────────────────

/**
 * Real INSPIRE literature records whose `dois` or `publication_info` carry
 * `material` tags (erratum, addendum, editorial note, additional material, publication).
 */
export const MATERIAL_PAPERS = {
  /** 1241574: erratum DOI listed before the paper's untagged DOI. */
  atlas1241574: {
    control_number: 1241574,
    titles: [
      {
        title:
          'Measurements of Higgs boson production and couplings in diboson final states with the ATLAS detector at the LHC',
      },
    ],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '726',
        year: 2013,
        page_start: '88',
        page_end: '119',
      },
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '734',
        year: 2014,
        page_start: '406',
        page_end: '406',
        material: 'erratum',
      },
    ],
    dois: [
      { material: 'erratum', value: '10.1016/j.physletb.2014.05.011' },
      { value: '10.1016/j.physletb.2013.08.010' },
    ],
  },
  /** 1450011: erratum DOI listed before the paper's untagged DOI. */
  higgsPair1450011: {
    control_number: 1450011,
    titles: [
      {
        title:
          'Higgs Boson Pair Production in Gluon Fusion at Next-to-Leading Order with Full Top-Quark Mass Dependence',
      },
    ],
    document_type: ['article'],
    publication_info: [
      { journal_title: 'Phys.Rev.Lett.', journal_volume: '117', year: 2016, artid: '012001' },
      {
        journal_title: 'Phys.Rev.Lett.',
        journal_volume: '117',
        year: 2016,
        artid: '079901',
        material: 'erratum',
      },
    ],
    dois: [
      { material: 'erratum', value: '10.1103/PhysRevLett.117.079901' },
      { value: '10.1103/PhysRevLett.117.012001' },
    ],
  },
  /** 303390: non-correction journal pub, but the only recorded DOI is an erratum. */
  pdg303390: {
    control_number: 303390,
    titles: [{ title: 'Review of particle properties. Particle Data Group' }],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '239',
        year: 1990,
        page_start: '1',
        page_end: '515',
      },
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '253',
        year: 1991,
        page_start: '524',
        page_end: '527',
        material: 'erratum',
      },
    ],
    dois: [{ material: 'erratum', value: '10.1016/0370-2693(91)91762-K' }],
  },
  /** 1886270: erratum listed first in both publication_info and dois. */
  aluminum1886270: {
    control_number: 1886270,
    titles: [
      {
        title:
          'Measurement of the neutron total cross sections of aluminum at the back-n white neutron source of CSNS',
      },
    ],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Eur.Phys.J.A',
        journal_volume: '57',
        year: 2021,
        page_start: '252',
        artid: '252',
        material: 'erratum',
      },
      { journal_title: 'Eur.Phys.J.A', journal_volume: '57', year: 2021, artid: '232' },
    ],
    dois: [
      { material: 'erratum', value: '10.1140/epja/s10050-021-00556-y' },
      { value: '10.1140/epja/s10050-021-00513-9' },
    ],
  },
  /** 1466282: two publications (second is erratum) and erratum DOI first ahead of duplicate untagged DOIs. */
  astrometry1466282: {
    control_number: 1466282,
    titles: [
      {
        title:
          'Light propagation in the gravitational field of N arbitrarily moving bodies in the 1.5PN approximation for high-precision astrometry',
      },
    ],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Phys.Rev.D',
        journal_volume: '93',
        year: 2016,
        artid: '103010',
        pubinfo_freetext: 'Physical Review D 93 (2016) 103010',
      },
      {
        journal_title: 'Phys.Rev.D',
        journal_volume: '94',
        year: 2016,
        artid: '029902',
        material: 'erratum',
      },
    ],
    dois: [
      { material: 'erratum', value: '10.1103/PhysRevD.94.029902' },
      { value: '10.1103/PhysRevD.93.103010' },
      { value: '10.1103/PhysRevD.93.103010' },
    ],
  },
  /** 554931: standalone addendum pub with both untagged and addendum copies of the same DOI. */
  nuclear554931: {
    control_number: 554931,
    titles: [
      {
        title:
          "Tables of nuclear cross-sections and reaction rates: An Addendum to the paper 'Astrophysical reaction rates from statistical model calculations'",
      },
    ],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Atom.Data Nucl.Data Tabl.',
        journal_volume: '79',
        year: 2001,
        page_start: '47',
        page_end: '64',
        material: 'addendum',
      },
    ],
    dois: [
      { value: '10.1006/adnd.2001.0863' },
      { material: 'addendum', value: '10.1006/adnd.2001.0863' },
    ],
  },
  /** 1735859: standalone addendum pub with duplicated addendum DOI. */
  addendum1735859: {
    control_number: 1735859,
    titles: [
      {
        title:
          'Addendum to “Impact of polarization observables and $B_c\\to \\tau \\nu$ on new physics explanations of the $b\\to c \\tau \\nu$ anomaly”',
      },
    ],
    document_type: ['article'],
    publication_info: [
      {
        journal_title: 'Phys.Rev.D',
        journal_volume: '100',
        year: 2019,
        artid: '035035',
        pubinfo_freetext: 'Phys. Rev. D 100, 035035 (2019)',
        material: 'addendum',
      },
    ],
    dois: [
      { material: 'addendum', value: '10.1103/PhysRevD.100.035035' },
      { material: 'addendum', value: '10.1103/PhysRevD.100.035035' },
    ],
  },
  /** 459719: standalone corrigendum with only erratum publication_info and erratum DOI. */
  corrigendum459719: {
    control_number: 459719,
    titles: [{ title: 'Corrigendum' }],
    publication_info: [
      {
        journal_title: 'Phys.Lett.B',
        journal_volume: '412',
        year: 1997,
        page_start: '240',
        page_end: '241',
        material: 'erratum',
      },
    ],
    dois: [{ material: 'erratum', value: '10.1016/S0370-2693(97)01004-6' }],
  },
  /** 2104945: sole additional-material DOI and no publication_info. */
  additionalOnly2104945: {
    control_number: 2104945,
    titles: [{ title: 'Additional material only' }],
    dois: [{ material: 'additional material', value: '10.1126/science.170.3964.1295.a' }],
  },
  /** 1876582: conference-only publication_info and additional-material DOIs only. */
  conferenceAdditional1876582: {
    control_number: 1876582,
    titles: [{ title: 'Conference contribution with additional material DOIs' }],
    publication_info: [
      { conference_record: { $ref: `${INSPIRE_API}/conferences/1940831` }, cnum: 'C21-12-06.2' },
    ],
    dois: [
      { material: 'additional material', value: '10.5281/zenodo.5043706' },
      { material: 'additional material', value: '10.5281/zenodo.5043707' },
    ],
  },
  /** 1415087: additional material, erratum, and publication in both publication_info and dois. */
  threeMaterials1415087: {
    control_number: 1415087,
    titles: [{ title: 'Three material tags' }],
    publication_info: [
      {
        journal_title: 'J.Math.Phys.',
        journal_volume: '57',
        year: 2016,
        artid: '024101',
        material: 'additional material',
      },
      {
        journal_title: 'J.Math.Phys.',
        journal_volume: '55',
        year: 2014,
        artid: '059901',
        material: 'erratum',
      },
      {
        journal_title: 'J.Math.Phys.',
        journal_volume: '54',
        year: 2013,
        artid: '053506',
        material: 'publication',
      },
    ],
    dois: [
      { material: 'additional material', value: '10.1063/1.4940692' },
      { material: 'erratum', value: '10.1063/1.4871778' },
      { material: 'publication', value: '10.1063/1.4803455' },
    ],
  },
} satisfies Record<string, RawLiteratureMetadata>;

// ─── Reference lists (captured live from INSPIRE-HEP) ───────────────────────

/**
 * Real INSPIRE literature reference lists captured from `recid:9159`,
 * `quant-ph` 2025 sample records (`2946091`, `3094050`, `3088191`, `2919265`,
 * `2955570`), and zero-reference record `2802028`.
 */
export const REFERENCE_PAPERS = {
  /** 9159: 36 ordered references — 23 linked to INSPIRE literature recids, 13 unlinked with publication_info. */
  eightfold9159: {
    control_number: 9159,
    titles: [
      {
        title: 'Departures from the eightfold way: Theory of strong interaction symmetry breakdown',
      },
    ],
    references: [
      {
        reference: {
          publication_info: {
            journal_volume: '125',
            artid: '1067',
            page_start: '1067',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/2477` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '26',
            artid: '222',
            page_start: '222',
            journal_title: 'Nucl.Phys.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/9149` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '6',
            artid: '423',
            page_start: '423',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/40202` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '10',
            artid: '531',
            page_start: '531',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/4510` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '27',
            artid: '949',
            page_start: '949',
            journal_title: 'Prog.Theor.Phys.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/8640` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '132',
            artid: '434',
            page_start: '434',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/46572` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '9',
            artid: '472',
            page_start: '472',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/943141` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '26',
            artid: '803',
            page_start: '803',
            journal_title: 'Nuovo Cim.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '119',
            artid: '1410',
            page_start: '1410',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/21794` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '2',
            artid: '407',
            page_start: '407',
            journal_title: 'Annals Phys.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/12286` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '5',
            artid: '390',
            page_start: '390',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/40222` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '104',
            artid: '1164',
            page_start: '1164',
            journal_title: 'Phys.Rev.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '8',
            artid: '447',
            page_start: '447',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/48452` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '5',
            artid: '279',
            page_start: '279',
            journal_title: 'Phys.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '5',
            artid: '283',
            page_start: '283',
            journal_title: 'Phys.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '10',
            artid: '533',
            page_start: '533',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/47685` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '11',
            artid: '85',
            page_start: '85',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '10',
            artid: '457',
            page_start: '457',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '19',
            artid: '154',
            page_start: '154',
            journal_title: 'Nuovo Cim.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/12289` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '10',
            artid: '192',
            page_start: '192',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/1474768` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '94',
            artid: '500',
            page_start: '500',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/1474749` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '2',
            artid: '7',
            page_start: '7',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/1475827` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '114',
            artid: '1184',
            page_start: '1184',
            journal_title: 'Phys.Rev.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '18',
            artid: '287',
            page_start: '287',
            journal_title: 'Nuovo Cim.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '9',
            artid: '319',
            page_start: '319',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '119',
            artid: '482',
            page_start: '482',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/47563` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '12',
            artid: '83',
            page_start: '83',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/46953` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '12',
            artid: '62',
            page_start: '62',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/1055` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '12',
            artid: '155',
            page_start: '155',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/1572` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '23',
            artid: '415',
            page_start: '415',
            journal_title: 'Annals Phys.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '130',
            artid: '2132',
            page_start: '2132',
            journal_title: 'Phys.Rev.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '132',
            artid: '1355',
            page_start: '1355',
            journal_title: 'Phys.Rev.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '9',
            artid: '139',
            page_start: '139',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/48497` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '130',
            artid: '2481',
            page_start: '2481',
            journal_title: 'Phys.Rev.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/46843` },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '12',
            artid: '176',
            page_start: '176',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
      },
      {
        reference: {
          publication_info: {
            journal_volume: '12',
            artid: '237',
            page_start: '237',
            journal_title: 'Phys.Rev.Lett.',
          },
        },
        record: { $ref: `${INSPIRE_API}/literature/46788` },
      },
    ],
  },
  /** Captured quant-ph 2025 edge-case references: URL-only, ISBN + DOI + misc, report_numbers, arxiv_eprint + title, misc-only, and label-only splitter artifacts. */
  quantPhEdgeCases: {
    control_number: 2946091,
    titles: [{ title: 'Captured quant-ph reference edge cases' }],
    references: [
      // 2946091 #214: label + URL only (kept)
      { reference: { label: '214', urls: [{ value: 'https://www.cdot.in' }] } },
      // 2919265: label-only splitter artifacts (dropped)
      { reference: { label: 'quant-ph' } },
      { reference: { label: 'hep-th' } },
      // 3094050 Agr10: ISBN + DOI + authors + misc + year-only pubinfo
      {
        reference: {
          isbn: '9780470505113',
          dois: ['10.1002/9780470918524'],
          label: 'Agr10',
          publication_info: { year: 2010 },
          misc: [': Fiber-Optic Communication Systems. 4 th edition. John', '& Sons'],
          authors: [{ full_name: 'Agrawal, G.P.' }],
        },
      },
      // 3088191 #132: report_numbers + misc
      {
        reference: {
          label: '132',
          misc: [
            'ATLAS Software and Computing HL-LHC Roadmap. Tech. rep. 182. Geneva:',
            '(Cited on p: 42). url:',
          ],
          report_numbers: ['CERN-2022'],
        },
      },
      // 2946091 #34: linked record + arxiv_eprint + title + authors + misc
      {
        record: { $ref: `${INSPIRE_API}/literature/2697017` },
        reference: {
          arxiv_eprint: '0811.3171',
          label: '34',
          publication_info: { year: 2009 },
          title: { title: 'Quantum algorithm for linear systems of equations' },
          misc: ['arXiv preprint'],
          authors: [
            { full_name: 'W., Harrow A.' },
            { full_name: 'A., Hassidim' },
            { full_name: 'S., Lloyd' },
          ],
        },
      },
      // 3094050 HY12: misc-only with label
      { reference: { label: 'HY12', misc: ['He, B'] } },
      // 2955570 #14: URL + title + authors + misc
      {
        reference: {
          urls: [{ value: 'http://steck.us/alkalidata' }],
          label: '14',
          publication_info: { year: 2010 },
          title: { title: 'Cesium D Line Data' },
          misc: ['available online at', '(revision 2.1.4, 23 December)'],
          authors: [{ full_name: 'Steck, Daniel A.' }],
        },
      },
    ],
  },
  /** 2802028: record omitting references altogether (0 references). */
  zeroRefs2802028: {
    control_number: 2802028,
    titles: [{ title: 'The Classical Limit of Teleparallel Gravity' }],
  },
} satisfies Record<string, RawLiteratureMetadata>;

// ─── Data collection (HEPData index) ────────────────────────────────────────

/** Record, two versions, parts under both; the latest version (v2) holds three tables. */
export const TWO_VERSION_DOIS: RawDataDoi[] = [
  { value: '10.17182/hepdata.89456', material: 'data' },
  { value: '10.17182/hepdata.89456.v1', material: 'version' },
  { value: '10.17182/hepdata.89456.v2', material: 'version' },
  { value: '10.17182/hepdata.89456.v1/t1', material: 'part' },
  { value: '10.17182/hepdata.89456.v1/t2', material: 'part' },
  { value: '10.17182/hepdata.89456.v2/t1', material: 'part' },
  { value: '10.17182/hepdata.89456.v2/t2', material: 'part' },
  { value: '10.17182/hepdata.89456.v2/t3', material: 'part' },
];

export function dataMetadata(overrides: Partial<RawDataMetadata> = {}): RawDataMetadata {
  return {
    control_number: 1860001,
    titles: [{ title: 'Differential cross sections for Higgs boson production' }],
    literature: [{ control_number: 1680459 }],
    collaborations: [{ value: 'ATLAS' }],
    accelerator_experiments: [{ legacy_name: 'CERN-LHC-ATLAS' }],
    keywords: [{ value: 'cmenergies: 13000.0-13000.0' }, { value: 'observables: SIG' }],
    abstracts: [{ value: 'Measured cross sections as a function of the transverse momentum.' }],
    dois: TWO_VERSION_DOIS,
    creation_date: '2020-01-02T03:04:05.000000+00:00',
    citation_count: 3,
    ...overrides,
  };
}

export function dataPage(
  metadata: readonly RawDataMetadata[] = [dataMetadata()],
  options: { next?: boolean; total?: number } = {},
) {
  return searchBody(
    metadata.map((m) => hit(m, String(m.control_number))),
    options,
  );
}

/**
 * A HEPData record's DOIs: the record DOI `10.17182/hepdata.<n>`, then for each
 * version its DOI and `tablesPerVersion[k]` table DOIs.
 */
export function hepdataDois(
  hepdataRecid: number,
  tablesPerVersion: readonly number[],
): RawDataDoi[] {
  const record = `10.17182/hepdata.${hepdataRecid}`;
  return [
    { value: record, material: 'data' },
    ...tablesPerVersion.flatMap((tables, k): RawDataDoi[] => [
      { value: `${record}.v${k + 1}`, material: 'version' },
      ...Array.from({ length: tables }, (_, t) => ({
        value: `${record}.v${k + 1}/t${t + 1}`,
        material: 'part',
      })),
    ]),
  ];
}

/** A data record as the availability lookup selects it: `control_number` and `dois` only. */
const availabilityRecord = (
  controlNumber: number,
  hepdataRecid: number,
  tablesPerVersion: readonly number[],
): RawDataMetadata => ({
  control_number: controlNumber,
  dois: hepdataDois(hepdataRecid, tablesPerVersion),
});

/**
 * Papers INSPIRE links to two HEPData records, with each record's data recid,
 * record number, and tables per version as INSPIRE's `data` collection held them
 * on 2026-10-01, in the order its relevance-sorted search returned them (the
 * higher record number first). One record of each was submitted under a recid
 * INSPIRE later merged into the paper.
 */
export const TWO_RECORD_PAPERS = {
  /** 98625 (9 tables) and 156903 (1 table; submitted under 2829718). */
  '1797621': [availabilityRecord(2890786, 156903, [1]), availabilityRecord(2884928, 98625, [9])],
  /** 153717 (v2, 4 tables; submitted under 2814778) and 155498 (4 tables). */
  '2844507': [
    availabilityRecord(2875617, 155498, [4]),
    availabilityRecord(2875618, 153717, [4, 4]),
  ],
};

// ─── Authors ────────────────────────────────────────────────────────────────

export function authorMetadata(overrides: Partial<RawAuthorMetadata> = {}): RawAuthorMetadata {
  return {
    control_number: 1000001,
    name: { value: 'Doe, Jane', preferred_name: 'Jane Doe' },
    ids: [
      { schema: 'INSPIRE BAI', value: 'Jane.Doe.1' },
      { schema: 'ORCID', value: '0000-0002-1825-0097' },
      { schema: 'INSPIRE ID', value: 'INSPIRE-00000001' },
      { schema: 'WIKIPEDIA', value: 'Jane_Doe' },
    ],
    positions: [
      { institution: 'Example Institute', rank: 'STAFF', start_date: '2015', current: true },
      { institution: 'Sample University', rank: 'PHD', start_date: '2008', end_date: '2014' },
    ],
    advisors: [{ name: 'Roe, Richard', degree_type: 'phd' }],
    arxiv_categories: ['hep-th'],
    status: 'active',
    ...overrides,
  };
}

/** A search page of records whose hit ids come from their `control_number`. */
function recordPage<M extends { control_number?: number }>(
  metadata: readonly M[],
  options: { next?: boolean; total?: number },
) {
  return searchBody(
    metadata.map((m) =>
      hit(m, m.control_number === undefined ? undefined : String(m.control_number)),
    ),
    options,
  );
}

export function authorPage(
  metadata: readonly RawAuthorMetadata[] = [authorMetadata()],
  options: { next?: boolean; total?: number } = {},
) {
  return recordPage(metadata, options);
}

// ─── Experiments ────────────────────────────────────────────────────────────

export function experimentMetadata(
  overrides: Partial<RawExperimentMetadata> = {},
): RawExperimentMetadata {
  return {
    control_number: 1108541,
    legacy_name: 'CERN-LHC-ATLAS',
    experiment: { value: 'ATLAS', short_name: 'ATLAS' },
    accelerator: { value: 'LHC' },
    collaboration: { value: 'ATLAS', subgroup_names: ['ATLAS Higgs Working Group'] },
    institutions: [
      { value: 'CERN', record: { $ref: 'https://inspirehep.net/api/institutions/902725' } },
    ],
    date_started: '2009',
    date_completed: '9999',
    number_of_papers: 18497,
    description: 'A general-purpose detector at the LHC.',
    ...overrides,
  };
}

export function experimentPage(
  metadata: readonly RawExperimentMetadata[] = [experimentMetadata()],
  options: { next?: boolean; total?: number } = {},
) {
  return recordPage(metadata, options);
}

// ─── Institutions ───────────────────────────────────────────────────────────

/**
 * Institution records as INSPIRE served them on 2026-11-15, cut to the fields
 * the search selects. `uwPhysics` names `uwMain` as its parent through an
 * `/api/institutions/N` reference; `zeuthen` is inactive, has no hierarchy, and
 * links two parents, a predecessor, and a successor through the
 * `/institutions/N` form; `cenpa` gives a hierarchy level an acronym.
 */
export const INSTITUTIONS = {
  uwMain: {
    control_number: 945165,
    legacy_ICN: 'U. Washington, Seattle (main)',
    institution_hierarchy: [{ name: 'University of Washington' }],
    institution_type: ['University'],
    addresses: [{ cities: ['Seattle'], country_code: 'US' }],
    number_of_papers: 413,
  },
  uwPhysics: {
    control_number: 903338,
    legacy_ICN: 'Washington U., Seattle',
    institution_hierarchy: [
      { name: 'Department of physics' },
      { name: 'University of Washington' },
    ],
    institution_type: ['University'],
    addresses: [{ cities: ['Seattle'], country_code: 'US' }],
    number_of_papers: 10812,
    related_records: [
      { record: { $ref: `${INSPIRE_API}/institutions/945165` }, relation: 'parent' },
    ],
  },
  cenpa: {
    control_number: 909968,
    legacy_ICN: 'CENPA, Seattle',
    institution_hierarchy: [
      { name: 'Center for Experimental Nuclear Physics and Astrophysics', acronym: 'CENPA' },
      { name: 'University of Washington' },
    ],
    institution_type: ['University'],
    addresses: [{ cities: ['Seattle'], country_code: 'US' }],
    number_of_papers: 498,
    related_records: [
      { record: { $ref: `${INSPIRE_API}/institutions/945165` }, relation: 'parent' },
    ],
  },
  tokyo: {
    control_number: 903273,
    legacy_ICN: 'Tokyo U.',
    institution_hierarchy: [{ name: 'Department of Physics' }, { name: 'University of Tokyo' }],
    institution_type: ['University'],
    addresses: [{ cities: ['Tokyo'], country_code: 'JP' }],
    number_of_papers: 13718,
    related_records: [
      { record: { $ref: `${INSPIRE_API}/institutions/1209632` }, relation: 'parent' },
    ],
  },
  zeuthen: {
    control_number: 2180671,
    legacy_ICN: 'IfH, Zeuthen',
    institution_type: ['Research Center'],
    addresses: [{ cities: ['Zeuthen'], country_code: 'DD' }],
    number_of_papers: 14,
    inactive: true,
    related_records: [
      { record: { $ref: 'https://inspirehep.net/institutions/3094652' }, relation: 'parent' },
      { record: { $ref: 'https://inspirehep.net/institutions/3094653' }, relation: 'parent' },
      { record: { $ref: 'https://inspirehep.net/institutions/3095957' }, relation: 'predecessor' },
      { record: { $ref: 'https://inspirehep.net/institutions/902666' }, relation: 'successor' },
    ],
  },
} satisfies Record<string, RawInstitutionMetadata>;

/** The physics department record, with `overrides` laid over it. */
export function institutionMetadata(
  overrides: Partial<RawInstitutionMetadata> = {},
): RawInstitutionMetadata {
  return { ...INSTITUTIONS.uwPhysics, ...overrides };
}

export function institutionPage(
  metadata: readonly RawInstitutionMetadata[] = [institutionMetadata()],
  options: { next?: boolean; total?: number } = {},
) {
  return recordPage(metadata, options);
}

// ─── Citation summary ───────────────────────────────────────────────────────

function bucketSet(
  papers: number,
  citations: number,
  average: number | null,
  counts: readonly number[],
): RawCitationBucketSet {
  const keys = ['0--0', '1--9', '10--49', '50--99', '100--249', '250--499', '500--'];
  return {
    doc_count: papers,
    citations_count: { value: citations },
    average_citations: { value: average },
    citation_buckets: { buckets: keys.map((key, i) => ({ key, doc_count: counts[i] ?? 0 })) },
  };
}

/** The `citation_summary` facet response; a float `citations_count.value` as upstream sends it. */
export function citationSummaryBody(): RawCitationSummaryResponse {
  return {
    hits: { total: { value: 455 } },
    aggregations: {
      citation_summary: {
        doc_count: 413,
        'h-index': { value: { all: 197, published: 184 } },
        citations: {
          buckets: {
            all: bucketSet(413, 202121.0, 489.4, [30, 40, 90, 60, 80, 60, 53]),
            published: bucketSet(320, 189652.0, 592.7, [5, 20, 70, 55, 75, 55, 40]),
          },
        },
      },
    },
  };
}

/** The zero-match summary: every count 0, `average_citations.value: null`. */
export function zeroCitationSummaryBody(): RawCitationSummaryResponse {
  return {
    hits: { total: { value: 0 } },
    aggregations: {
      citation_summary: {
        doc_count: 0,
        'h-index': { value: { all: 0, published: 0 } },
        citations: {
          buckets: {
            all: bucketSet(0, 0, null, []),
            published: bucketSet(0, 0, null, []),
          },
        },
      },
    },
  };
}

// ─── Citations by year ──────────────────────────────────────────────────────

/**
 * `citations-by-year` facet bodies as INSPIRE returned them on 2026-10-01, byte
 * for byte: the year map arrives unordered, and a year without citations has no key.
 */
export const CAPTURED_SERIES = {
  /** `recid:451647`: 30 years, 1997–2026, summing to the paper's citation_count, 22,635; 2025 → 1,227. */
  paper:
    '{"took":5,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":1,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"citations_by_year":{"value":{"2012":813,"2011":863,"2010":878,"1998":493,"2009":798,"1997":11,"2008":823,"2007":676,"2006":613,"2005":479,"2004":488,"2026":881,"2003":428,"2025":1227,"2002":492,"2024":1084,"1999":666,"2001":435,"2023":1006,"2000":554,"2022":971,"2021":865,"2020":961,"2019":913,"2018":903,"2017":856,"2016":928,"2015":885,"2014":837,"2013":808}}}}',
  /** `authors.recid:983868`: 286 records, 71 years, 1956–2026 without a gap, summing to 108,219. */
  multiDecadeAuthor:
    '{"took":33,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":286,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"citations_by_year":{"value":{"1976":1032,"1975":953,"1974":1218,"1973":735,"1972":541,"1971":438,"2026":2975,"2025":4237,"1970":513,"2024":4012,"1979":1664,"1978":1507,"1977":1231,"2001":1387,"1990":1217,"2000":1348,"1987":1206,"1986":1204,"1985":1252,"1984":1466,"1983":1564,"1982":1561,"1981":1747,"1980":1745,"1989":1084,"1988":1089,"2012":2757,"2011":2296,"2010":2246,"1998":1512,"2009":2169,"2008":1837,"1997":1316,"1996":1334,"2007":1769,"1995":1330,"2006":1576,"1994":1337,"2005":1494,"1993":1301,"2004":1487,"2003":1434,"1992":1239,"1991":1075,"2002":1406,"1959":12,"1958":5,"1957":1,"1956":2,"1999":1357,"2023":3643,"2022":3672,"2021":3340,"2020":3228,"1965":61,"1964":76,"2019":3096,"1963":32,"2018":3073,"1962":21,"2017":3355,"1961":12,"2016":3244,"1960":16,"2015":3168,"2014":2919,"2013":2878,"1969":535,"1968":379,"1967":186,"1966":67}}}}',
  /** `collaboration:atlas`: 9,817 records, 36 years spanning 1964–2026, none for 1965–1976 or 1978–1992. */
  gapped:
    '{"took":3686,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":9817,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"citations_by_year":{"value":{"2012":16629,"2011":7860,"2010":3028,"2009":1566,"1998":240,"1997":133,"2008":1141,"1996":72,"2007":723,"1995":66,"2006":545,"2005":361,"1994":8,"2004":369,"1993":1,"2026":13675,"2025":21218,"2003":318,"2024":23953,"2002":290,"1977":2,"1999":233,"2023":22242,"2001":316,"2022":23429,"2000":285,"2021":21152,"2020":19967,"1964":1,"2019":21877,"2018":22978,"2017":22772,"2016":23310,"2015":22617,"2014":18487,"2013":18786}}}}',
} as const;

/** A `citations-by-year` facet response over `value`, matching `total` records. */
export function citationsByYearBody(
  value: Record<string, unknown>,
  total = 1,
): RawCitationsByYearResponse {
  return { hits: { total: { value: total } }, aggregations: { citations_by_year: { value } } };
}

/** The zero-match series: `value: {}`. */
export const zeroCitationsByYearBody = () => citationsByYearBody({}, 0);

/** A captured body as INSPIRE served it: the exact bytes, as JSON. */
export const capturedResponse = (body: string): Response =>
  new Response(body, { headers: { 'content-type': 'application/json' } });

/** A facet reply: a body sent as JSON, a `Response` (cloned per request), or a responder. */
export type FacetReply = object | Response | ((request: Request) => Response | Promise<Response>);

/**
 * A `/literature/facets` fake answering each request by its `facet_name`:
 * `citation-summary` with `summary` (default {@link citationSummaryBody}),
 * `citations-by-year` with `series` (default the captured multi-decade author).
 * Any other facet name fails the fetch.
 */
export function facetResponder(
  replies: { series?: FacetReply; summary?: FacetReply } = {},
): (request: Request) => Response | Promise<Response> {
  const answer = (reply: FacetReply, request: Request) => {
    if (reply instanceof Response) return reply.clone();
    if (typeof reply === 'function') return reply(request);
    return jsonResponse(reply);
  };
  return (request) => {
    const facet = new URL(request.url).searchParams.get('facet_name');
    if (facet === 'citation-summary')
      return answer(replies.summary ?? citationSummaryBody(), request);
    if (facet === 'citations-by-year') {
      return answer(replies.series ?? capturedResponse(CAPTURED_SERIES.multiDecadeAuthor), request);
    }
    throw new Error(`facetResponder: unexpected facet_name ${facet}`);
  };
}

// ─── Citation export text ───────────────────────────────────────────────────

export const BIBTEX_ENTRIES = [
  '@article{ATLAS:2012yve,\n    author = "Doe, Jane and others",\n    collaboration = "ATLAS",\n    title = "{Observation of a new particle}",\n    journal = "Phys. Lett. B",\n    volume = "716",\n    year = "2012"\n}',
  '@article{Maldacena:1997re,\n    author = "Roe, Richard",\n    title = "{The Large N limit of superconformal field theories and supergravity}",\n    eprint = "hep-th/9711200",\n    year = "1998"\n}',
  '@inproceedings{Doe:2020xyz,\n    author = "Doe, Jane",\n    title = "{Proceedings}",\n    year = "2020"\n}',
] as const;

export const LATEX_EU_ENTRIES = [
  "%\\cite{ATLAS:2012yve}\n\\bibitem{ATLAS:2012yve}\nJ. Doe {\\it et al.} [ATLAS],\n%``Observation of a new particle,''\nPhys. Lett. B \\textbf{716} (2012), 1-29",
  "%\\cite{Maldacena:1997re}\n\\bibitem{Maldacena:1997re}\nR. Roe,\n%``The Large N limit,''\narXiv:hep-th/9711200",
] as const;

/** An export body: entries joined by one blank line, ending in a newline. */
export const exportBody = (entries: readonly string[]) =>
  entries.length ? `${entries.join('\n\n')}\n` : '';

// ─── Citation export paging ─────────────────────────────────────────────────

/**
 * The texkeys of `citedby:recid:1124337` (the references of the ATLAS Higgs
 * observation) as INSPIRE exported them on 2026-10-01 at size 50, pages 1–3, in
 * default order: 138 papers, the same keys in the same order in bibtex, latex-eu,
 * and latex-us, the last page short (50, 50, 38).
 */
export const HIGGS_REFERENCE_TEXKEYS = `
  ATLAS:2011xed ATLAS:2012rld ATLAS:2011lgt Harlander:2002wh Ravindran:2003um Stewart:2011cf
  Baglio:2010ae Kibble:1967sv Frixione:2002ik deFlorian:2011xf Brein:2003wg Binoth:2008pr
  ATLAS:2011qia Cahn:1983ip Frixione:2005vw Alwall:2007st Cacciari:2007fd ATLAS:2011cia
  Catani:2003zt Bolzoni:2010xr Djouadi:1991tka Martin:2009iq ATLAS:2008xda deFlorian:2012yg
  OPAL:1997zgv ATLAS:2011zja ATLAS:1994vge Nason:2009ai ATLAS:2011evi ATLAS:2011qri ATLAS:2011dwi
  Anastasiou:2008tj ATLAS:2011hga ATLAS:2012tvg ATLAS:2011aa Han:1991ia Dittmar:1996ss
  Dixon:2003yb Campbell:2011bn LEPWorkingGroupforHiggsbosonsearches:2003ing Butterworth:1996zw
  CMS:2011ooa Barr:2009mx Nadolsky:2008zw Beenakker:2002nc Evans:2008zzb Verkerke:2003ir
  Sjostrand:2006za ATLAS:2010arf Anastasiou:2002yz ATLAS:2012ac ATLAS:2012roa Gray:2011us
  ATLAS:2011gmi ATLAS:2012ad ATLAS:2011len ATLAS:2012qaq Mangano:2002ea Kauer:2012hd
  Kunszt:1984ri CDF:2012jmx ATLAS:2012ima Bredenstein:2006ha Binoth:2006mf Aglietti:2004nj
  ATLAS:2012hoa Ellis:1987xu Cranmer:2012sba Cacciari:2011ma Guralnik:1964eu Glashow:1961tr
  Higgs:1964ia ATLAS:2012goa Anastasiou:2012hx Ciccolini:2007jr Campbell:2011cu Campbell:2006xx
  Vesterinen:2008hx ATLAS:2011tau Gaiser:1982yw Frixione:2008yi Georgi:1977gs Frixione:2003ei
  ATLAS:2012gfw ATLAS:2010uco Dawson:2003zu Lai:2010vv tHooft:1972tcz Landau:1948kw Actis:2008ug
  Alwall:2011uj Dawson:1990zj Salam:1968rm Higgs:1964pj Melia:2011tj Ciccolini:2003jy CDF:2012laj
  Gleisberg:2008ta D0:2012jgw Englert:1964et Cacciari:2008gp Sjostrand:2007gs GEANT4:2002zbu
  Dittmaier:2012vm ATLAS:2011jka ATLAS:2012eoa Frixione:2010ra ATLAS:2011krm Glashow:1978ab
  Golonka:2005pn Sherstnev:2007nd Botje:2011sn ATLAS:2012nks Beenakker:2001rj Higgs:1966ev
  Djouadi:1997yw Bagnaschi:2011tu Ciccolini:2007ec Lampl:2008zz Gross:2010qma Spira:1995rr
  Yang:1950rg ATLAS:2012gqy Weinberg:1967tq ATLAS:2012foa Moneta:2010pm ATLAS:2012fcz
  Alioli:2008tz Jadach:1993hs Arnold:2008rz Kersevan:2004yg Dawson:2002tg Ball:2011mu
  Bredenstein:2006rh CMS:2012zhx LHCHiggsCrossSectionWorkingGroup:2011wcg Read:2002hq Cowan:2010js
`
  .trim()
  .split(/\s+/);

/**
 * The whole body INSPIRE answered for page 2 at size 5 of
 * `arxiv:1207.7214 or arxiv:1207.7235` (2 matches) in bibtex on 2026-10-01: one
 * leftover entry, a paper page 1 already held, where a past-the-end page of a
 * single-term query is empty.
 */
export const OR_LEFTOVER_BIBTEX = `@article{CMS:2012qbp,
    author = "Chatrchyan, Serguei and others",
    collaboration = "CMS",
    title = "{Observation of a New Boson at a Mass of 125 GeV with the CMS Experiment at the LHC}",
    eprint = "1207.7235",
    archivePrefix = "arXiv",
    primaryClass = "hep-ex",
    reportNumber = "CMS-HIG-12-028, CERN-PH-EP-2012-220",
    doi = "10.1016/j.physletb.2012.08.021",
    journal = "Phys. Lett. B",
    volume = "716",
    pages = "30--61",
    year = "2012"
}
`;

/** The content type INSPIRE serves each export format with. */
export const EXPORT_CONTENT_TYPES: Record<CitationExportFormat, string> = {
  bibtex: 'application/x-bibtex',
  'latex-eu': 'application/vnd+inspire.latex.eu+x-latex',
  'latex-us': 'application/vnd+inspire.latex.us+x-latex',
};

/** One entry in INSPIRE's shape for `format`, keyed by `texkey`; `n` varies its text. */
export function exportEntry(format: CitationExportFormat, texkey: string, n: number): string {
  if (format === 'bibtex') {
    return `@article{${texkey},\n    author = "Doe, Jane and others",\n    title = "{Measurement ${n}}",\n    journal = "Phys. Lett. B",\n    volume = "716",\n    year = "2012"\n}`;
  }
  const journal =
    format === 'latex-eu'
      ? `Phys. Lett. B \\textbf{716} (2012), ${n}`
      : `Phys. Lett. B \\textbf{716}, ${n} (2012)`;
  return `%\\cite{${texkey}}\n\\bibitem{${texkey}}\nJ.~Doe \\textit{et al.},\n%\`\`Measurement ${n},''\n${journal}\n%${n} citations counted in INSPIRE as of 01 Oct 2026`;
}

/**
 * A fake of INSPIRE's `/literature` paging over the papers `texkeys` names, for
 * both requests an export page can make. An export (`format` set) answers the
 * `size` entries of 1-based `page` in that format, with INSPIRE's 400 when
 * `page × size` passes 10,000; past the last paper it answers an empty body, or
 * with `leftover` the last paper's entry again, as INSPIRE does for an OR query. A
 * JSON search (`fields` set) answers `total` (default: the number of papers) as
 * `hits.total`. Any other request fails the fetch.
 */
export function pagedLiterature(
  texkeys: readonly string[],
  options: { leftover?: boolean; total?: number } = {},
): (request: Request) => Response {
  return (request) => {
    const params = new URL(request.url).searchParams;
    const size = Number(params.get('size'));
    const format = params.get('format') as CitationExportFormat | null;
    if (format) {
      const page = Number(params.get('page') ?? 1);
      if (page * size > 10_000) {
        return jsonResponse(
          badRequestBody(
            'SearchPaginationRESTError: Maximum number of 10000 results have been reached.',
          ),
          { status: 400 },
        );
      }
      const indexes = texkeys.map((_, i) => i).slice((page - 1) * size, page * size);
      const leftover = options.leftover && indexes.length === 0 && texkeys.length > 0;
      const shown = leftover ? [texkeys.length - 1] : indexes;
      return textResponse(
        exportBody(shown.map((i) => exportEntry(format, texkeys[i] as string, i + 1))),
        EXPORT_CONTENT_TYPES[format],
      );
    }
    if (params.get('fields') === 'control_number' && size === 1) {
      const total = options.total ?? texkeys.length;
      return jsonResponse(
        searchBody(total > 0 ? [hit({ control_number: 1 }, '1')] : [], { total }),
      );
    }
    throw new Error(`pagedLiterature: unexpected request ${request.url}`);
  };
}

// ─── Error bodies ───────────────────────────────────────────────────────────

export const badRequestBody = (
  message = 'Maximum search page size of `1000` results exceeded.',
) => ({
  message,
  status: 400,
});

export const notFoundBody = () => ({
  message: 'PIDDoesNotExistRESTError: PID does not exist.',
  status: 404,
});

// ─── Responses ──────────────────────────────────────────────────────────────

export const jsonResponse = (body: unknown, init: ResponseInit = {}): Response =>
  Response.json(body, init);

export const textResponse = (
  body: string,
  contentType = 'application/x-bibtex',
  init: ResponseInit = {},
): Response =>
  new Response(body, {
    ...init,
    headers: {
      'content-type': contentType,
      ...(init.headers as Record<string, string> | undefined),
    },
  });

export const htmlResponse = (
  body = '<html><title>Maintenance</title></html>',
  init: ResponseInit = {},
) => textResponse(body, 'text/html', init);

/**
 * INSPIRE's answer to `GET /api/literature/<recid>` for a recid it merged into
 * `survivor` (2829718 → 1797621 on 2026-10-02): a redirect whose `Location` names
 * the surviving record, absolute by default.
 */
export const mergedRecidResponse = (
  survivor: string,
  location = `${INSPIRE_ORIGIN}/api/literature/${survivor}`,
  status = 301,
): Response => new Response(null, { status, headers: { location } });

/** A 429 with an optional `Retry-After`. */
export const rateLimitResponse = (retryAfter?: string): Response =>
  new Response('Too Many Requests', {
    status: 429,
    ...(retryAfter !== undefined && { headers: { 'retry-after': retryAfter } }),
  });

// ─── Literature breakdown facets ────────────────────────────────────────────

/**
 * Real `/literature/facets` (no `facet_name`) bodies captured from INSPIRE on
 * 2026-12-25 (with `author` trimmed to representative entries while preserving
 * `author`, `author_count`, and `rpp` keys so normalization dropping them is
 * verified against real shapes).
 */
export const CAPTURED_BREAKDOWN = {
  /** `q=affid:903138&earliest_date=2026--2026`: 161 papers, 14 subjects, 3 doc types, 20 arXiv cats, 3 collaborations, 1 year (`2026`, epoch-ms `1767225600000`). */
  affid903138_2026:
    '{"took":15,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":161,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"arxiv_categories":{"meta":{"title":"arXiv Category","type":"checkbox","order":7},"doc_count_error_upper_bound":0,"sum_other_doc_count":11,"buckets":[{"key":"hep-th","doc_count":109},{"key":"gr-qc","doc_count":34},{"key":"hep-ph","doc_count":33},{"key":"cond-mat.str-el","doc_count":26},{"key":"astro-ph.CO","doc_count":24},{"key":"astro-ph.HE","doc_count":23},{"key":"astro-ph.GA","doc_count":15},{"key":"math-ph","doc_count":14},{"key":"math.MP","doc_count":14},{"key":"quant-ph","doc_count":14},{"key":"astro-ph.IM","doc_count":7},{"key":"hep-ex","doc_count":6},{"key":"cs.AI","doc_count":5},{"key":"hep-lat","doc_count":5},{"key":"math.CO","doc_count":5},{"key":"math.QA","doc_count":5},{"key":"physics.data-an","doc_count":3},{"key":"astro-ph.SR","doc_count":2},{"key":"cs.CV","doc_count":2},{"key":"cs.LG","doc_count":2}]},"rpp":{"meta":{"is_filter_aggregation":true,"title":"Exclude RPP","type":"checkbox","order":3},"buckets":[{"key":"Exclude Review of Particle Physics","doc_count":161}]},"author":{"meta":{"split":true,"title":"Author","type":"checkbox","order":5},"doc_count_error_upper_bound":8,"sum_other_doc_count":3927,"buckets":[{"key":"1009030_Peter Galison","doc_count":8},{"key":"1018121_Nima Arkani-Hamed","doc_count":6}]},"subject":{"meta":{"title":"Subject","type":"checkbox","order":6},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"Theory-HEP","doc_count":108},{"key":"Astrophysics","doc_count":49},{"key":"Gravitation and Cosmology","doc_count":36},{"key":"Phenomenology-HEP","doc_count":32},{"key":"Condensed Matter","doc_count":26},{"key":"Math and Math Physics","doc_count":23},{"key":"Quantum Physics","doc_count":16},{"key":"Instrumentation","doc_count":8},{"key":"Computing","doc_count":7},{"key":"Experiment-HEP","doc_count":6},{"key":"Lattice","doc_count":5},{"key":"Data Analysis and Statistics","doc_count":3},{"key":"General Physics","doc_count":2},{"key":"Experiment-Nucl","doc_count":1}]},"collaboration":{"meta":{"title":"Collaboration","type":"checkbox","order":8},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"Event Horizon Telescope","doc_count":8},{"key":"MAGIC","doc_count":1},{"key":"VAPOLA","doc_count":1}]},"doc_type":{"meta":{"bucket_help":{"published":{"link":"https://help.inspirehep.net/knowledge-base/faq/#faq-published","text":"Published papers are believed to have undergone rigorous peer review."}},"title":"Document Type","type":"checkbox","order":4},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"article","doc_count":160},{"key":"published","doc_count":36},{"key":"conference paper","doc_count":1}]},"author_count":{"meta":{"title":"Number of authors","type":"checkbox","order":2},"buckets":[{"key":"Single author","from":1.0,"to":2.0,"doc_count":27},{"key":"10 authors or fewer","from":1.0,"to":11.0,"doc_count":145}]},"earliest_date":{"meta":{"title":"Date of paper","type":"range","order":1},"buckets":[{"key_as_string":"2026","key":1767225600000,"doc_count":161}]}}}',
  /** `q=refersto:recid:451647&doc_type=published&subject=Theory-HEP&earliest_date=2020--2026`: 3,949 citing papers across 2020–2026. */
  refersto451647_filtered:
    '{"took":335,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":3949,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"arxiv_categories":{"meta":{"title":"arXiv Category","type":"checkbox","order":7},"doc_count_error_upper_bound":3,"sum_other_doc_count":180,"buckets":[{"key":"hep-th","doc_count":3760},{"key":"gr-qc","doc_count":1422},{"key":"hep-ph","doc_count":422}]},"rpp":{"meta":{"is_filter_aggregation":true,"title":"Exclude RPP","type":"checkbox","order":3},"buckets":[{"key":"Exclude Review of Particle Physics","doc_count":3949}]},"author":{"meta":{"split":true,"title":"Author","type":"checkbox","order":5},"doc_count_error_upper_bound":24,"sum_other_doc_count":9734,"buckets":[{"key":"986765_Tadashi Takayanagi","doc_count":35}]},"subject":{"meta":{"title":"Subject","type":"checkbox","order":6},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"Theory-HEP","doc_count":3949},{"key":"Gravitation and Cosmology","doc_count":1444},{"key":"Condensed Matter","doc_count":429}]},"collaboration":{"meta":{"title":"Collaboration","type":"checkbox","order":8},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"HLFHS","doc_count":2},{"key":"Monte Carlo String/M-theory (MCSMC)","doc_count":2},{"key":"MCSMC","doc_count":1}]},"doc_type":{"meta":{"title":"Document Type","type":"checkbox","order":4},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[{"key":"published","doc_count":3949},{"key":"article","doc_count":3926},{"key":"review","doc_count":40}]},"author_count":{"meta":{"title":"Number of authors","type":"checkbox","order":2},"buckets":[{"key":"Single author","from":1.0,"to":2.0,"doc_count":733}]},"earliest_date":{"meta":{"title":"Date of paper","type":"range","order":1},"buckets":[{"key_as_string":"2020","key":1577836800000,"doc_count":601},{"key_as_string":"2021","key":1609459200000,"doc_count":534},{"key_as_string":"2022","key":1640995200000,"doc_count":573},{"key_as_string":"2023","key":1672531200000,"doc_count":605},{"key_as_string":"2024","key":1704067200000,"doc_count":645},{"key_as_string":"2025","key":1735689600000,"doc_count":664},{"key_as_string":"2026","key":1767225600000,"doc_count":327}]}}}',
  /** `q=recid:999999999`: zero-hit facets response with empty bucket arrays. */
  zeroHit:
    '{"took":11,"timed_out":false,"_shards":{"total":6,"successful":6,"skipped":0,"failed":0},"hits":{"total":{"value":0,"relation":"eq"},"max_score":null,"hits":[]},"aggregations":{"arxiv_categories":{"meta":{"title":"arXiv Category","type":"checkbox","order":7},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[]},"rpp":{"meta":{"is_filter_aggregation":true,"title":"Exclude RPP","type":"checkbox","order":3},"buckets":[]},"author":{"meta":{"split":true,"title":"Author","type":"checkbox","order":5},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[]},"subject":{"meta":{"title":"Subject","type":"checkbox","order":6},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[]},"collaboration":{"meta":{"title":"Collaboration","type":"checkbox","order":8},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[]},"doc_type":{"meta":{"bucket_help":{"published":{"link":"https://help.inspirehep.net/knowledge-base/faq/#faq-published","text":"Published papers are believed to have undergone rigorous peer review."}},"title":"Document Type","type":"checkbox","order":4},"doc_count_error_upper_bound":0,"sum_other_doc_count":0,"buckets":[]},"author_count":{"meta":{"title":"Number of authors","type":"checkbox","order":2},"buckets":[]},"earliest_date":{"meta":{"title":"Date of paper","type":"range","order":1},"buckets":[]}}}',
} as const;

/** Builds a `/literature/facets` breakdown response with overrides for sparse or custom cases. */
export function literatureBreakdownBody(
  overrides: {
    arxivCategories?: { doc_count?: number; key?: string }[];
    collaborations?: { doc_count?: number; key?: string }[];
    documentTypes?: { doc_count?: number; key?: string }[];
    subjects?: { doc_count?: number; key?: string }[];
    total?: number;
    years?: { doc_count?: number; key?: number; key_as_string?: string }[];
  } = {},
): RawLiteratureBreakdownResponse {
  return {
    hits: { total: { value: overrides.total ?? 161, relation: 'eq' } },
    aggregations: {
      doc_type: {
        buckets: overrides.documentTypes ?? [
          { key: 'article', doc_count: 160 },
          { key: 'published', doc_count: 36 },
        ],
      },
      subject: {
        buckets: overrides.subjects ?? [
          { key: 'Theory-HEP', doc_count: 108 },
          { key: 'Astrophysics', doc_count: 49 },
        ],
      },
      earliest_date: {
        buckets: overrides.years ?? [{ key_as_string: '2026', key: 1767225600000, doc_count: 161 }],
      },
      collaboration: {
        buckets: overrides.collaborations ?? [{ key: 'Event Horizon Telescope', doc_count: 8 }],
      },
      arxiv_categories: {
        buckets: overrides.arxivCategories ?? [
          { key: 'hep-th', doc_count: 109 },
          { key: 'gr-qc', doc_count: 34 },
        ],
      },
    },
  };
}
