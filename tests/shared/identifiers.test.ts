/**
 * @fileoverview Tests for the paper and author identifier helpers: every URL and
 * prefix form `normalizePaperId` reduces, the arXiv version strip it shares with
 * the literature query rewrite, what `classifyPaperId` accepts and
 * refuses, the HEPData record numbers `hepdataRecordNumber` reads, the author
 * normalizations, and the author query routing.
 * @module tests/shared/identifiers.test
 */

import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  arxivIdFromArxivDoi,
  classifyPaperId,
  containsOrcid,
  findMissingExactEntries,
  foldLatinAccents,
  hepdataRecordNumber,
  normalizeAuthorId,
  normalizePaperId,
  PAPER_ID_PATTERN,
  paperIdKey,
  prepareNamedSearchQuery,
  routeAuthorQuery,
  stripArxivVersion,
} from '@/services/inspire/identifiers.js';
import { measureGrowth } from '../fixtures/measure-growth.js';

const DOI = '10.1016/j.physletb.2012.08.020';

describe('normalizePaperId', () => {
  it.each([
    // recid and whitespace
    ['451647', '451647'],
    ['  451647 ', '451647'],
    ['\t451647\n', '451647'],
    // arXiv prefixes and version suffixes
    ['1207.7214', '1207.7214'],
    ['arXiv:1207.7214', '1207.7214'],
    ['ARXIV:1207.7214', '1207.7214'],
    ['arxiv:1207.7214v2', '1207.7214'],
    ['1207.7214v12', '1207.7214'],
    ['hep-th/9711200', 'hep-th/9711200'],
    ['arXiv:hep-th/9711200', 'hep-th/9711200'],
    ['hep-th/9711200v3', 'hep-th/9711200'],
    ['math.AG/0601001v2', 'math.AG/0601001'],
    // an old-style archive in upper case is lower-cased; the subject class is kept as written
    ['HEP-TH/9711200', 'hep-th/9711200'],
    ['Hep-Th/9711200', 'hep-th/9711200'],
    ['arXiv:HEP-TH/9711200v2', 'hep-th/9711200'],
    ['https://arxiv.org/abs/HEP-TH/9711200', 'hep-th/9711200'],
    ['MATH.AG/0601001', 'math.AG/0601001'],
    ['Math.AG/0601001v1', 'math.AG/0601001'],
    ['math.ag/0601001', 'math.ag/0601001'],
    // arxiv.org URLs
    ['https://arxiv.org/abs/1207.7214', '1207.7214'],
    ['http://arxiv.org/abs/1207.7214', '1207.7214'],
    ['https://www.arxiv.org/abs/1207.7214', '1207.7214'],
    ['https://export.arxiv.org/abs/1207.7214', '1207.7214'],
    ['https://arxiv.org/abs/1207.7214v3', '1207.7214'],
    ['https://arxiv.org/abs/1207.7214/', '1207.7214'],
    ['https://arxiv.org/pdf/1207.7214', '1207.7214'],
    ['https://arxiv.org/pdf/1207.7214.pdf', '1207.7214'],
    ['https://arxiv.org/pdf/1207.7214v2.pdf', '1207.7214'],
    ['https://arxiv.org/abs/hep-th/9711200', 'hep-th/9711200'],
    ['https://arxiv.org/pdf/hep-th/9711200v2.pdf', 'hep-th/9711200'],
    ['HTTPS://ARXIV.ORG/ABS/1207.7214', '1207.7214'],
    // spaced arXiv prefix, /html/ path, and ?query / #fragment URLs (#37)
    ['arXiv 1207.7214', '1207.7214'],
    ['ARXIV 1207.7214v2', '1207.7214'],
    ['arXiv\t1207.7214V3', '1207.7214'],
    ['arXiv hep-th/9711200', 'hep-th/9711200'],
    ['arXiv HEP-TH/9711200v2', 'hep-th/9711200'],
    ['arXiv hep\u2013th/9711200v2', 'hep-th/9711200'],
    ['arXiv math.AG/0601001v1', 'math.AG/0601001'],
    ['https://arxiv.org/html/2406.17594v1', '2406.17594'],
    ['https://arxiv.org/html/2406.17594v1/', '2406.17594'],
    ['https://arxiv.org/html/2406.17594v1#S1', '2406.17594'],
    ['https://arxiv.org/abs/1207.7214?context=hep-ex', '1207.7214'],
    ['https://arxiv.org/pdf/1207.7214.pdf?v=1', '1207.7214'],
    ['http://arxiv.org/abs/1207.7214#abstract', '1207.7214'],
    ['https://www.arxiv.org/abs/1207.7214/?context=hep-ex#top', '1207.7214'],
    ['https://arxiv.org/html/hep\u2013th/9711200v2?x=1', 'hep-th/9711200'],
    // DOI prefixes and URLs
    [DOI, DOI],
    [`doi:${DOI}`, DOI],
    [`DOI:${DOI}`, DOI],
    [`https://doi.org/${DOI}`, DOI],
    [`http://doi.org/${DOI}`, DOI],
    [`https://dx.doi.org/${DOI}`, DOI],
    [`http://dx.doi.org/${DOI}`, DOI],
    [`HTTPS://DOI.ORG/${DOI}`, DOI],
    [`doi:https://doi.org/${DOI}`, DOI],
    ['https://doi.org/10.1016/S0370-2693(98)00377-3', '10.1016/S0370-2693(98)00377-3'],
    // INSPIRE URLs
    ['https://inspirehep.net/literature/451647', '451647'],
    ['https://inspirehep.net/literature/451647/', '451647'],
    ['https://www.inspirehep.net/literature/451647', '451647'],
    ['https://inspirehep.net/api/literature/451647', '451647'],
    ['https://inspirehep.net/literature/451647?ui-citation-summary=true', '451647'],
    ['https://inspirehep.net/literature/451647#abstract', '451647'],
    // HEPData keys and URLs
    ['ins1124337', '1124337'],
    ['INS1124337', '1124337'],
    ['https://www.hepdata.net/record/ins1124337', '1124337'],
    ['https://hepdata.net/record/ins1124337/', '1124337'],
    ['https://www.hepdata.net/record/ins1124337?version=2', '1124337'],
    // Unicode dashes (U+2010–U+2015, U+2212) in old-style arXiv IDs only
    ['hep\u2010th/9711200', 'hep-th/9711200'],
    ['hep\u2011th/9711200', 'hep-th/9711200'],
    ['hep\u2012th/9711200', 'hep-th/9711200'],
    ['hep\u2013th/9711200', 'hep-th/9711200'],
    ['hep\u2014th/9711200', 'hep-th/9711200'],
    ['hep\u2015th/9711200', 'hep-th/9711200'],
    ['hep\u2212th/9711200', 'hep-th/9711200'],
    ['arXiv:hep\u2013th/9711200v2', 'hep-th/9711200'],
    ['HEP\u2014TH/9711200V3', 'hep-th/9711200'],
    ['https://arxiv.org/abs/hep\u2013th/9711200', 'hep-th/9711200'],
    ['cond\u2013mat/0601001v1', 'cond-mat/0601001'],
    // INSPIRE texkeys: bare, prefixed (texkey: / texkey ), double-quoted, spaced, apostrophe, symbols (#40)
    ['Maldacena:1997re', 'Maldacena:1997re'],
    ['  Maldacena:1997re  ', 'Maldacena:1997re'],
    ['"Maldacena:1997re"', 'Maldacena:1997re'],
    ['texkey:Maldacena:1997re', 'Maldacena:1997re'],
    ['TEXKEY: Maldacena:1997re', 'Maldacena:1997re'],
    ['texkey Maldacena:1997re', 'Maldacena:1997re'],
    ['de Wit:1984pk', 'de Wit:1984pk'],
    ['"de Wit:1984pk"', 'de Wit:1984pk'],
    ['texkey:"de Wit:1984pk"', 'de Wit:1984pk'],
    ['texkey: "de Wit:1984pk"', 'de Wit:1984pk'],
    ['texkey "de Wit:1984pk"', 'de Wit:1984pk'],
    ['texkey de Wit:1984pk', 'de Wit:1984pk'],
    ["'tHooft:1973jz", "'tHooft:1973jz"],
    ['"\'tHooft:1973jz"', "'tHooft:1973jz"],
    ["texkey:'tHooft:1973jz", "'tHooft:1973jz"],
    ['texkey "\'tHooft:1973jz"', "'tHooft:1973jz"],
    ['e+e-:1999ab', 'e+e-:1999ab'],
    ['D*:2005xyz', 'D*:2005xyz'],
  ])('reduces %j to %j', (input, expected) => {
    expect(normalizePaperId(input)).toBe(expected);
  });

  it.each([
    'hello',
    '',
    'ins',
    'ins1207.7214',
    'https://inspirehep.net/authors/983328',
    'https://inspirehep.net/literature/451647/references',
    'https://www.hepdata.net/record/1124337',
    'https://example.org/abs/1207.7214',
    'arxiv.org/abs/1207.7214',
    'arXiv 451647',
    'arXiv Maldacena:1997re',
    'ARXIV Maldacena:1997re',
    'arxiv de Wit:1984pk',
    'arXiv 10.1016/j.physletb.2012.08.020',
    'https://arxiv.org/src/1207.7214',
    'https://arxiv.org/abs/1207.7214/extra',
    'https://arxiv.org/abs/1207.7214/extra?context=hep-ex',
    'texkey:451647',
    'texkey 1207.7214',
    '"451647"',
    'arxiv:Maldacena:1997re',
    'doi:Maldacena:1997re',
    'https://doi.org/Maldacena:1997re',
    'https://arxiv.org/abs/Maldacena:1997re',
    'https://example.org/foo:2020ab',
    'a:de Wit:1984pk',
    'Maldacena:1997RE',
    'Maldacena:1997r',
    'Maldacena:1997abcd',
    ':1997re',
  ])('passes %j through unmapped for the pattern check to reject', (input) => {
    expect(classifyPaperId(normalizePaperId(input))).toBeUndefined();
  });

  it.each([
    ['1207.7214V2', '1207.7214'],
    ['arXiv:1207.7214V12', '1207.7214'],
    ['hep-th/9711200V3', 'hep-th/9711200'],
    ['arXiv:HEP-TH/9711200V3', 'hep-th/9711200'],
    ['Math.AG/0601001V1', 'math.AG/0601001'],
    ['https://arxiv.org/abs/1207.7214V2', '1207.7214'],
  ])('drops an upper-case V version suffix as well: %j → %j', (input, expected) => {
    expect(normalizePaperId(input)).toBe(expected);
  });

  it('classifies an upper-case old-style arXiv ID as arxiv once normalized', () => {
    expect(classifyPaperId(normalizePaperId('HEP-TH/9711200'))).toBe('arxiv');
    expect(classifyPaperId(normalizePaperId('MATH.AG/0601001'))).toBe('arxiv');
  });

  it('leaves DOIs and other identifiers in their own case and leaves non-arXiv Unicode dashes untouched', () => {
    expect(normalizePaperId('10.1016/S0370-2693(98)00377-3')).toBe('10.1016/S0370-2693(98)00377-3');
    expect(normalizePaperId('10.1016/j.physletb\u20132012')).toBe('10.1016/j.physletb\u20132012');
    expect(normalizePaperId('HEP-TH/97112')).toBe('HEP-TH/97112');
    expect(normalizePaperId('hep\u2013th/97112')).toBe('hep\u2013th/97112');
    expect(normalizePaperId('math\u2013ph.ag/0601001')).toBe('math\u2013ph.ag/0601001');
  });

  it('is idempotent on every normalized form', () => {
    for (const input of [
      'HEP-TH/9711200v2',
      'HEP-TH/9711200V2',
      '1207.7214v2',
      '1207.7214V2',
      'https://arxiv.org/pdf/hep-th/9711200v2.pdf',
      `doi:https://doi.org/${DOI}`,
      'https://www.hepdata.net/record/ins1124337',
      '451647',
      'Maldacena:1997re',
      'texkey:"de Wit:1984pk"',
      "'tHooft:1973jz",
    ]) {
      const once = normalizePaperId(input);
      expect(normalizePaperId(once)).toBe(once);
    }
  });
});

describe('stripArxivVersion', () => {
  it.each([
    ['1207.7214v2', '1207.7214'],
    ['1207.7214V2', '1207.7214'],
    ['1207.7214v12', '1207.7214'],
    ['2412.20242v1', '2412.20242'],
    ['0704.0001v3', '0704.0001'],
    ['hep-th/9711200v3', 'hep-th/9711200'],
    ['HEP-TH/9711200V3', 'HEP-TH/9711200'],
    ['math.AG/0601001v2', 'math.AG/0601001'],
  ])('strips the version from %j, keeping the rest as written: %j', (id, expected) => {
    expect(stripArxivVersion(id)).toBe(expected);
  });

  it.each([
    '1207.7214',
    'hep-th/9711200',
    '1207.7214v',
    '1207.7214v2x',
    '1207.72v2',
    '12077.214v2',
    'x1207.7214v2',
    '1207.7214v2 ',
    'arXiv:1207.7214v2',
    '10.48550/arXiv.1207.7214v2',
    'https://arxiv.org/abs/1207.7214v2',
    'hep-th/971120v3',
    '451647',
    'v2',
    '',
  ])('leaves %j unchanged: only a whole versioned arXiv ID loses its suffix', (text) => {
    expect(stripArxivVersion(text)).toBe(text);
  });
});

describe('classifyPaperId', () => {
  it.each([
    ['1', 'recid'],
    ['451647', 'recid'],
    ['123456789', 'recid'],
    ['0704.0001', 'arxiv'],
    ['2401.12345', 'arxiv'],
    ['hep-th/9711200', 'arxiv'],
    ['math.AG/0601001', 'arxiv'],
    ['astro-ph/0001001', 'arxiv'],
    ['solv-int/9701001', 'arxiv'],
    [DOI, 'doi'],
    ['10.1234/x', 'doi'],
    ['10.123456789/x', 'doi'],
    ['10.1016/S0370-2693(98)00377-3', 'doi'],
    ['10.1016/foo:2020ab', 'doi'],
    ['Maldacena:1997re', 'texkey'],
    ['ATLAS:2012yve', 'texkey'],
    ['Aad:2012tfa', 'texkey'],
    ['de Wit:1984pk', 'texkey'],
    ["'tHooft:1973jz", 'texkey'],
    ['e+e-:1999ab', 'texkey'],
    ['D*:2005xyz', 'texkey'],
  ])('classifies %j as %s', (id, kind) => {
    expect(classifyPaperId(id)).toBe(kind);
  });

  it.each([
    '',
    '1234567890',
    '2401.123',
    '24011.2345',
    '2401.123456',
    'hep-th/971120',
    'hep-th/97112000',
    'HEP-TH/9711200',
    'math.ag/0601001',
    'hep_th/9711200',
    '10.12/x',
    '10.1016/',
    '10.1016/a b',
    '10.1234567890/x',
    '11.1016/x',
    ' 451647',
    '451647 ',
    '-1',
    '1e5',
    // INSPIRE reads * and ? in a DOI clause as wildcards, so they never reach it
    '10.1016/*',
    '10.1016/j.physletb.2012.08.*',
    '10.1016/j.physletb.2012.08.02?',
    '10.1016/?',
    'https://example.org/foo:2020ab',
    'a:de Wit:1984pk',
    'Maldacena:1997RE',
    'Maldacena:1997r',
    'Maldacena:1997abcd',
    ':1997re',
    'foo"bar:2020ab',
    'foo\\bar:2020ab',
    'foo(bar):2020ab',
    'arXiv Maldacena:1997re',
    'ARXIV Maldacena:1997re',
    'arxiv de Wit:1984pk',
  ])('classifies %j as nothing', (id) => {
    expect(classifyPaperId(id)).toBeUndefined();
    expect(PAPER_ID_PATTERN.test(id)).toBe(false);
  });

  it('agrees with PAPER_ID_PATTERN on arbitrary identifier-shaped strings', async () => {
    const alphabet = fc.constantFrom(...'0123456789.-/:vabhepthAGMdoi10 *?\'"+()\\');
    await fc.assert(
      fc.property(fc.string({ unit: alphabet, maxLength: 24 }), (text) => {
        expect(PAPER_ID_PATTERN.test(text)).toBe(classifyPaperId(text) !== undefined);
      }),
      { numRuns: 2_000 },
    );
  });

  it.each([
    'spacedWords',
    'repeatedPrefix',
    'nestedParens',
    'overlappingColons',
    'unclosedQuote',
    'longLineBreak',
    'crlfRuns',
  ] as const)(
    'bounds PAPER_ID_PATTERN and normalizePaperId on %s over a 64x span using thread CPU',
    { timeout: 0 },
    (shape) => {
      const input = (size: number) => {
        const unit = {
          spacedWords: 'de ',
          repeatedPrefix: 'a',
          nestedParens: '(((',
          overlappingColons: 'a:2020',
          unclosedQuote: '"a ',
          longLineBreak: '§1 x',
          crlfRuns: '  \r\n',
        }[shape];
        const text = unit.repeat(Math.ceil(size / unit.length));
        if (shape === 'spacedWords') return `${text}Wit:1984`;
        if (shape === 'repeatedPrefix') return `${text}:1997RE`;
        if (shape === 'longLineBreak') return `${text}\ny`;
        return text;
      };
      const scan = (text: string) => PAPER_ID_PATTERN.test(normalizePaperId(text));
      for (const size of [10_000, 20_000, 40_000, 80_000, 160_000, 320_000]) {
        const growth = measureGrowth(
          scan,
          { small: input(5_000), large: input(size) },
          { maxLargeMs: 100, maxRatio: 256 },
        );
        expect(growth.withinLimits, `${shape} ${size}: ${growth.summary}`).toBe(true);
      }
    },
  );
});

describe('paperIdKey', () => {
  it.each([
    ['doi', DOI, DOI],
    ['doi', '10.1016/J.PHYSLETB.2012.08.020', DOI],
    // trailing prose punctuation, which INSPIRE's doi: match passes over
    ['doi', `${DOI})`, DOI],
    ['doi', `${DOI}.`, DOI],
    ['doi', `${DOI}).`, DOI],
    ['doi', `${DOI};`, DOI],
    ['doi', `${DOI}]`, DOI],
    // punctuation inside a DOI stays
    ['doi', '10.1016/S0370-2693(98)00377-3', '10.1016/s0370-2693(98)00377-3'],
    ['arxiv', '1207.7214', '1207.7214'],
    ['arxiv', 'hep-th/9711200', 'hep-th/9711200'],
    // the subject class is not part of an old-style arXiv identifier
    ['arxiv', 'math.AG/0601001', 'math/0601001'],
    ['arxiv', 'math/0601001', 'math/0601001'],
    // texkeys are case-sensitive in INSPIRE
    ['texkey', 'Maldacena:1997re', 'Maldacena:1997re'],
    ['texkey', 'maldacena:1997re', 'maldacena:1997re'],
    ['texkey', 'de Wit:1984pk', 'de Wit:1984pk'],
    ['texkey', "'tHooft:1973jz", "'tHooft:1973jz"],
  ] as const)('keys the %s %j as %j', (kind, id, key) => {
    expect(paperIdKey(kind, id)).toBe(key);
  });

  it('keys two different DOIs apart', () => {
    expect(paperIdKey('doi', DOI)).not.toBe(paperIdKey('doi', '10.1016/j.physletb.2013.02.037'));
  });
});

describe('arxivIdFromArxivDoi', () => {
  it.each([
    ['10.48550/arXiv.1207.7214', '1207.7214'],
    ['10.48550/arXiv.1207.7214v2', '1207.7214'],
    ['10.48550/ARXIV.1207.7214V3', '1207.7214'],
    ['10.48550/arxiv.2406.17594v1', '2406.17594'],
    ['10.48550/arXiv.1207.7214.', '1207.7214'],
    ['10.48550/arXiv.1207.7214).', '1207.7214'],
    ['10.48550/arXiv.hep-th/9711200', 'hep-th/9711200'],
    ['10.48550/arXiv.HEP-TH/9711200v2', 'hep-th/9711200'],
    ['10.48550/arXiv.hep\u2013th/9711200', 'hep-th/9711200'],
    ['10.48550/arXiv.math.AG/0601001v1', 'math.AG/0601001'],
  ])('extracts %j as %j', (doi, expected) => {
    expect(arxivIdFromArxivDoi(doi)).toBe(expected);
  });

  it.each([
    DOI,
    '10.48550/arXiv.notanid',
    '10.48550/arXiv.451647',
    '10.48550/arXiv.',
    '10.48550/other.1207.7214',
  ])('returns undefined for %j', (doi) => {
    expect(arxivIdFromArxivDoi(doi)).toBeUndefined();
  });
});

describe('hepdataRecordNumber', () => {
  it.each([
    ['https://www.hepdata.net/record/98625', '98625'],
    ['http://hepdata.net/record/98625/', '98625'],
    ['https://www.hepdata.net/record/98625?version=1', '98625'],
    ['https://www.hepdata.net/record/98625#table1', '98625'],
    ['www.hepdata.net/record/98625', '98625'],
    ['hepdata.net/record/98625', '98625'],
    ['HTTPS://WWW.HEPDATA.NET/RECORD/98625', '98625'],
    ['10.17182/hepdata.98625', '98625'],
    ['10.17182/HEPDATA.98625', '98625'],
    ['10.17182/hepdata.182472.v1', '182472'],
    ['10.17182/hepdata.98625.v1/t1', '98625'],
    // trailing prose punctuation, which the paper resolve also passes over
    ['10.17182/hepdata.98625.', '98625'],
    ['10.17182/hepdata.98625)', '98625'],
    ['10.17182/hepdata.98625.v1;', '98625'],
    ['10.17182/hepdata.98625.v1/t1).', '98625'],
    ['10.17182/hepdata.98625],', '98625'],
    // leading zeros name the same record
    ['https://www.hepdata.net/record/0098625', '98625'],
    ['10.17182/hepdata.0098625', '98625'],
  ])('reads %j as HEPData record %j', (id, number) => {
    expect(hepdataRecordNumber(id)).toBe(number);
  });

  it.each([
    'https://www.hepdata.net/record/ins1124337',
    'ins1124337',
    '98625',
    'https://www.hepdata.net/search/?q=98625',
    'https://example.org/hepdata.net/record/98625',
    'https://www.hepdata.net/record/98625/extra',
    '10.17182/hepdata.',
    '10.17182/hepdata.98625.x',
    '10.17182/hepdata.98625/',
    '10.17182/hepdata.98625.v1.t1',
    '10.17182/hepdata98625.',
    '10.17182/zenodo.98625',
    '10.1016/hepdata.98625',
    DOI,
  ])('reads %j as no HEPData record', (id) => {
    expect(hepdataRecordNumber(id)).toBeUndefined();
  });
});

describe('normalizeAuthorId', () => {
  it.each([
    ['0000-0002-7752-6073', '0000-0002-7752-6073'],
    ['  0000-0002-7752-6073 ', '0000-0002-7752-6073'],
    ['https://orcid.org/0000-0002-7752-6073', '0000-0002-7752-6073'],
    ['http://orcid.org/0000-0002-7752-6073', '0000-0002-7752-6073'],
    ['https://www.orcid.org/0000-0002-7752-6073', '0000-0002-7752-6073'],
    ['https://orcid.org/0000-0002-7752-6073/', '0000-0002-7752-6073'],
    ['HTTPS://ORCID.ORG/0000-0002-7752-6073', '0000-0002-7752-6073'],
    ['0000-0002-1694-233x', '0000-0002-1694-233X'],
    ['https://orcid.org/0000-0002-1694-233x', '0000-0002-1694-233X'],
    ['inspire-00136372', 'INSPIRE-00136372'],
    ['Inspire-00136372', 'INSPIRE-00136372'],
    ['INSPIRE-00136372', 'INSPIRE-00136372'],
    ['inspire-0013637', 'inspire-0013637'],
    ['Edward.Witten.1', 'Edward.Witten.1'],
    ['edward.witten.1', 'edward.witten.1'],
    ['J.Doe.1', 'J.Doe.1'],
    ['  Doe, Jane ', 'Doe, Jane'],
    ['983328', '983328'],
    [
      'https://sandbox.orcid.org/0000-0002-7752-6073',
      'https://sandbox.orcid.org/0000-0002-7752-6073',
    ],
    // Unicode dashes (U+2010–U+2015, U+2212) in ORCIDs and INSPIRE IDs only
    ['0000\u20100002\u20119127\u20121687', '0000-0002-9127-1687'],
    ['0000\u20130002\u20139127\u20131687', '0000-0002-9127-1687'],
    ['0000\u20140002\u20151694\u2212233x', '0000-0002-1694-233X'],
    ['https://orcid.org/0000\u20130002\u20139127\u20131687', '0000-0002-9127-1687'],
    ['https://orcid.org/0000\u20130002\u20131694\u2013233x/', '0000-0002-1694-233X'],
    ['INSPIRE\u201300136372', 'INSPIRE-00136372'],
    ['inspire\u221200136372', 'INSPIRE-00136372'],
    ['Inspire\u201400136372', 'INSPIRE-00136372'],
    // names, BAIs, and non-matching strings keep their Unicode dashes untouched
    ['Jean\u2013Luc Doe', 'Jean\u2013Luc Doe'],
    ['Jean\u2013Luc.Doe.1', 'Jean\u2013Luc.Doe.1'],
    ['inspire\u20130013637', 'inspire\u20130013637'],
  ])('reduces %j to %j', (input, expected) => {
    expect(normalizeAuthorId(input)).toBe(expected);
  });
});

describe('routeAuthorQuery', () => {
  it.each([
    ['0000-0002-7752-6073', 'orcid', 'ids.value:0000-0002-7752-6073'],
    ['0000-0002-1694-233X', 'orcid', 'ids.value:0000-0002-1694-233X'],
    ['INSPIRE-00136372', 'inspire_id', 'ids.value:INSPIRE-00136372'],
    ['Edward.Witten.1', 'bai', 'ids.value:Edward.Witten.1'],
    ['J.Doe.1', 'bai', 'ids.value:J.Doe.1'],
    ["J.O'Neil.2", 'bai', "ids.value:J.O'Neil.2"],
    ['Jean-Luc.Doe.12', 'bai', 'ids.value:Jean-Luc.Doe.12'],
    ['Doe.1', 'bai', 'ids.value:Doe.1'],
    ['983328', 'recid', 'control_number:983328'],
    ['1', 'recid', 'control_number:1'],
    ['Doe, Jane', 'name', 'Doe, Jane'],
    ['Jane Doe', 'name', 'Jane Doe'],
    ['Doe', 'name', 'Doe'],
    ['0000-0002-1694-233x', 'name', '0000-0002-1694-233x'],
    ['inspire-00136372', 'name', 'inspire-00136372'],
    ['INSPIRE-0013637', 'name', 'INSPIRE-0013637'],
    ['1234567890', 'name', '1234567890'],
    ['Jane.Doe', 'name', 'Jane.Doe'],
  ])('routes %j as %s (q=%s)', (query, matchedAs, q) => {
    expect(routeAuthorQuery(query)).toEqual({ matchedAs, q });
  });

  it('sends a name as written, without field syntax', () => {
    expect(routeAuthorQuery('a Doe, Jane').q).toBe('a Doe, Jane');
  });
});

describe('containsOrcid', () => {
  it.each([
    ['0000-0002-7752-6073', true],
    ['a 0000-0002-7752-6073', true],
    ['a 0000-0002-7752-6073 and t higgs', true],
    ['0000-0002-1694-233X', true],
    ['0000-0002-1694-233x', true],
    ['author:0000-0002-7752-6073', true],
    ['(0000-0002-7752-6073)', true],
    ['10000-0002-7752-6073', false],
    ['0000-0002-7752-60731', false],
    ['0000-0002-7752', false],
    ['t higgs boson', false],
    ['', false],
  ])('%j → %s', (text, expected) => {
    expect(containsOrcid(text)).toBe(expected);
  });
});

describe('foldLatinAccents', () => {
  it.each([
    // Issue #43 canonical place and experiment names
    ['São Paulo', 'Sao Paulo'],
    ['Kraków', 'Krakow'],
    ['Montréal', 'Montreal'],
    ['Wrocław', 'Wroclaw'],
    ['Córdoba', 'Cordoba'],
    ['Tromsø', 'Tromso'],
    ['Universität Gießen', 'Universitat Giessen'],
    ['L\u2019Aquila', "L'Aquila"],
    ['\u2018t Hooft', "'t Hooft"],
    ['Diyarbakır', 'Diyarbakir'],
    ['Łódź', 'Lodz'],
    ['Fréjus', 'Frejus'],
    // Both cases of every special Latin letter
    ['ø Ø ł Ł đ Đ ß ẞ æ Æ œ Œ ı ð Ð þ Þ', 'o O l L d D ss SS ae AE oe OE i d D th TH'],
    // Turkish dotted uppercase İ and precomposed / decomposed Latin forms
    ['İstanbul', 'Istanbul'],
    ['Sa\u0303o Paulo', 'Sao Paulo'],
    ['Fre\u0301jus', 'Frejus'],
    ['I\u0307stanbul', 'Istanbul'],
    ['ǿ ǽ', 'o ae'],
    // Mixed-script input folds Latin only
    ['Café Москва', 'Cafe Москва'],
    ['Κρήτη Montréal', 'Κρήτη Montreal'],
    ['東京 Łódź', '東京 Lodz'],
  ])('folds %j to %j', (input, expected) => {
    expect(foldLatinAccents(input)).toBe(expected);
  });

  it.each([
    'University of Washington',
    'ATLAS',
    '903338',
    'Москва',
    'Ёлка',
    'Е\u0308лка',
    'Κρήτη',
    '東京',
    'がっこう',
    'ガッコウ',
    '한글',
    '',
  ])('leaves %j byte-identical', (input) => {
    expect(foldLatinAccents(input)).toBe(input);
  });

  it.for([
    { shape: 'repeated precomposed Latin accents', unit: 'São ' },
    { shape: 'repeated decomposed Latin combining marks', unit: 'a\u0303\u0301' },
    { shape: 'one Latin letter with long combining run', prefix: 'a', unit: '\u0301' },
    { shape: 'repeated special Latin letters and curly apostrophes', unit: 'øłđßæœıðþ\u2019' },
    { shape: 'repeated non-Latin Cyrillic and Hangul', unit: 'Ёлка 한글 ' },
    { shape: 'one long line ending in a break', unit: '§1 x', suffix: '\ny' },
    { shape: 'breaks throughout', unit: '  \r\n' },
  ])(
    'bounds $shape over a 64x span using thread CPU',
    // Synchronous CPU timing: vitest cannot interrupt it, so its wall-clock timeout guards nothing.
    { timeout: 0 },
    ({ unit, prefix = '', suffix = '' }) => {
      const input = (size: number) =>
        `${prefix}${unit.repeat(Math.ceil(size / unit.length))}${suffix}`;
      for (const size of [10_000, 20_000, 40_000, 80_000, 160_000, 320_000]) {
        const growth = measureGrowth(
          foldLatinAccents,
          { small: input(5_000), large: input(size) },
          { maxLargeMs: 100, maxRatio: 256 },
        );
        expect(growth.withinLimits, `${size}: ${growth.summary}`).toBe(true);
      }
    },
  );
});

describe('prepareNamedSearchQuery', () => {
  it('routes a single recid to control_number:N', () => {
    expect(prepareNamedSearchQuery('903338', 'legacy_ICN')).toEqual({
      kind: 'recid',
      q: 'control_number:903338',
    });
    expect(prepareNamedSearchQuery('1108541', 'legacy_name')).toEqual({
      kind: 'recid',
      q: 'control_number:1108541',
    });
  });

  it('normalizes multi-entry exact lists with upper-case OR and rewrites bare recids', () => {
    expect(
      prepareNamedSearchQuery('legacy_ICN:"Tokyo U." or legacy_ICN:"CERN" Or 903186', 'legacy_ICN'),
    ).toEqual({
      kind: 'exact_list',
      q: 'legacy_ICN:"Tokyo U." OR legacy_ICN:"CERN" OR control_number:903186',
      entries: [
        { kind: 'name', value: 'Tokyo U.', clause: 'legacy_ICN:"Tokyo U."' },
        { kind: 'name', value: 'CERN', clause: 'legacy_ICN:"CERN"' },
        { kind: 'recid', value: '903186', clause: 'control_number:903186' },
      ],
    });

    expect(
      prepareNamedSearchQuery('legacy_name:"CERN-LHC-ATLAS" oR 1346343', 'legacy_name'),
    ).toEqual({
      kind: 'exact_list',
      q: 'legacy_name:"CERN-LHC-ATLAS" OR control_number:1346343',
      entries: [
        { kind: 'name', value: 'CERN-LHC-ATLAS', clause: 'legacy_name:"CERN-LHC-ATLAS"' },
        { kind: 'recid', value: '1346343', clause: 'control_number:1346343' },
      ],
    });

    expect(prepareNamedSearchQuery('903273 or control_number:902725', 'legacy_ICN')).toEqual({
      kind: 'exact_list',
      q: 'control_number:903273 OR control_number:902725',
      entries: [
        { kind: 'recid', value: '903273', clause: 'control_number:903273' },
        { kind: 'recid', value: '902725', clause: 'control_number:902725' },
      ],
    });

    expect(
      prepareNamedSearchQuery('000902725 or control_number:000903273 or 902725', 'legacy_ICN'),
    ).toEqual({
      kind: 'exact_list',
      q: 'control_number:902725 OR control_number:903273 OR control_number:902725',
      entries: [
        { kind: 'recid', value: '902725', clause: 'control_number:902725' },
        { kind: 'recid', value: '903273', clause: 'control_number:903273' },
        { kind: 'recid', value: '902725', clause: 'control_number:902725' },
      ],
    });
  });

  it('never splits on "or" inside double quotes and honors escaped quotes/backslashes', () => {
    expect(prepareNamedSearchQuery('legacy_ICN:"A or B"', 'legacy_ICN')).toEqual({
      kind: 'passthrough',
      q: 'legacy_ICN:"A or B"',
    });

    expect(
      prepareNamedSearchQuery(
        'legacy_ICN:"A or B" or legacy_ICN:"C \\"or\\" D" or legacy_ICN:"E\\\\"',
        'legacy_ICN',
      ),
    ).toEqual({
      kind: 'exact_list',
      q: 'legacy_ICN:"A or B" OR legacy_ICN:"C \\"or\\" D" OR legacy_ICN:"E\\\\"',
      entries: [
        { kind: 'name', value: 'A or B', clause: 'legacy_ICN:"A or B"' },
        { kind: 'name', value: 'C "or" D', clause: 'legacy_ICN:"C \\"or\\" D"' },
        { kind: 'name', value: 'E\\', clause: 'legacy_ICN:"E\\\\"' },
      ],
    });
  });

  it('scopes exact-name field per tool and rejects mixed, malformed, or empty-quoted lists', () => {
    for (const [query, field] of [
      ['legacy_name:"CERN-LHC-ATLAS" or legacy_name:"DUNE"', 'legacy_ICN'],
      ['legacy_ICN:"Tokyo U." or legacy_ICN:"CERN"', 'legacy_name'],
      ['University of York or Leeds', 'legacy_ICN'],
      ['Detector or Collider', 'legacy_name'],
      ['legacy_ICN:"CERN" or University of York', 'legacy_ICN'],
      ['legacy_ICN:"CERN" or 1234567890', 'legacy_ICN'],
      ['legacy_ICN:"" or legacy_ICN:"CERN"', 'legacy_ICN'],
      ['legacy_ICN:"   " or legacy_ICN:"CERN"', 'legacy_ICN'],
      ['legacy_ICN:"A" "B" or legacy_ICN:"CERN"', 'legacy_ICN'],
      ['legacy_ICN:"A\\" or legacy_ICN:"CERN"', 'legacy_ICN'],
      ['or legacy_ICN:"CERN"', 'legacy_ICN'],
      ['legacy_ICN:"CERN" or', 'legacy_ICN'],
      ['legacy_ICN:"CERN" or or legacy_ICN:"Tokyo U."', 'legacy_ICN'],
      ['legacy_ICN:"CERN" or "unclosed', 'legacy_ICN'],
    ] as const) {
      expect(prepareNamedSearchQuery(query, field), query).toEqual({
        kind: 'passthrough',
        q: query,
      });
    }
  });

  it('folds accented free text including balanced parens and free text with "or"', () => {
    expect(prepareNamedSearchQuery('São Paulo', 'legacy_ICN')).toEqual({
      kind: 'folded',
      q: '(São Paulo) OR (Sao Paulo)',
      foldedQuery: 'Sao Paulo',
    });
    expect(prepareNamedSearchQuery('U. São Paulo (main)', 'legacy_ICN')).toEqual({
      kind: 'folded',
      q: '(U. São Paulo (main)) OR (U. Sao Paulo (main))',
      foldedQuery: 'U. Sao Paulo (main)',
    });
    expect(prepareNamedSearchQuery('São Paulo or Rio', 'legacy_ICN')).toEqual({
      kind: 'folded',
      q: '(São Paulo or Rio) OR (Sao Paulo or Rio)',
      foldedQuery: 'Sao Paulo or Rio',
    });
    expect(prepareNamedSearchQuery('Fréjus', 'legacy_name')).toEqual({
      kind: 'folded',
      q: '(Fréjus) OR (Frejus)',
      foldedQuery: 'Frejus',
    });
  });

  it('leaves field prefixes, quoted text, unbalanced parens, ASCII, and non-Latin text untouched', () => {
    for (const query of [
      'legacy_ICN:"São Paulo U."',
      'legacy_ICN:São',
      '(legacy_ICN:São)',
      'foo a.b_c-1:São',
      '"São Paulo"',
      'São Paulo )',
      '(São Paulo',
      ')São Paulo(',
      'University of Washington',
      'Москва',
      'Ёлка',
      'Κρήτη',
      '東京',
      '한글',
    ]) {
      expect(prepareNamedSearchQuery(query, 'legacy_ICN'), query).toEqual({
        kind: 'passthrough',
        q: query,
      });
    }
  });

  it.each([
    'legacy_name:"NA61/SHINE"',
    'ICN: CNRS/IN2P3',
    'addresses.cities: [A TO Z]',
    'control_number:[902725 TO 902726]',
    '[902725 TO 902726]',
    '/ATLAS/',
    'CERN OR /A[TB].*/',
    'NA61\\/SHINE',
    'GSI \\[Darmstadt\\]',
    '"GSI [Darmstadt]"',
    '/',
    '[ ]',
    '[/]',
    '[*]',
  ])('preserves typed expressions and punctuation alone in %j', (query) => {
    expect(prepareNamedSearchQuery(query, 'legacy_name').q).toBe(query);
  });

  it.each([
    ['NA61/SHINE', 'NA61 SHINE'],
    ['KEK / Belle', 'KEK Belle'],
    ['GSI [Darmstadt]', 'GSI Darmstadt'],
    ['São Paulo/Brazil', '(São Paulo Brazil) OR (Sao Paulo Brazil)'],
    ['Fréjus [NEMO/2]', '(Fréjus NEMO 2) OR (Frejus NEMO 2)'],
  ])('separates words before folding the name %j', (query, sent) => {
    expect(prepareNamedSearchQuery(query, 'legacy_name').q).toBe(sent);
  });

  it('never folds an exact list even when an exact name carries accents', () => {
    expect(
      prepareNamedSearchQuery('legacy_ICN:"São Paulo U." or legacy_ICN:"CERN"', 'legacy_ICN'),
    ).toEqual({
      kind: 'exact_list',
      q: 'legacy_ICN:"São Paulo U." OR legacy_ICN:"CERN"',
      entries: [
        { kind: 'name', value: 'São Paulo U.', clause: 'legacy_ICN:"São Paulo U."' },
        { kind: 'name', value: 'CERN', clause: 'legacy_ICN:"CERN"' },
      ],
    });
  });

  it.for([
    { shape: 'repeated exact clauses joined by or', unit: 'legacy_ICN:"CERN" or ' },
    { shape: 'repeated quote openers with no closer', unit: 'legacy_ICN:"' },
    { shape: 'nested parentheses with accents', unit: '(São ' },
    { shape: 'overlapping field-like prefixes', unit: 'legacy_ICN_a.b ' },
    { shape: 'unclosed name brackets', unit: 'CERN[/DESY ' },
    { shape: 'mixed name separators', unit: 'GSI [Darmstadt]/München ' },
    { shape: 'single very long label', unit: 'a', suffix: ': test' },
    { shape: 'unclosed double quote plus long or run', prefix: 'legacy_ICN:"', unit: ' or x' },
    { shape: 'one long line ending in a break', unit: '§1 x', suffix: '\ny' },
    { shape: 'breaks throughout', unit: '  \r\n' },
  ])(
    'bounds $shape over a 64x span using thread CPU',
    // Synchronous CPU timing: vitest cannot interrupt it, so its wall-clock timeout guards nothing.
    { timeout: 0 },
    ({ unit, prefix = '', suffix = '' }) => {
      const input = (size: number) =>
        `${prefix}${unit.repeat(Math.ceil(size / unit.length))}${suffix}`;
      for (const size of [10_000, 20_000, 40_000, 80_000, 160_000, 320_000]) {
        const growth = measureGrowth(
          (text) => prepareNamedSearchQuery(text, 'legacy_ICN'),
          { small: input(5_000), large: input(size) },
          { maxLargeMs: 100, maxRatio: 256 },
        );
        expect(growth.withinLimits, `${size}: ${growth.summary}`).toBe(true);
      }
    },
  );
});

describe('findMissingExactEntries', () => {
  it('compares case-sensitively and deduplicates missing entries in input order', () => {
    const prepared = prepareNamedSearchQuery(
      'legacy_ICN:"tokyo u." or legacy_ICN:"CERN" or 999999999 or legacy_ICN:"tokyo u." or control_number:999999999 or 902725',
      'legacy_ICN',
    );
    expect(prepared.kind).toBe('exact_list');
    if (prepared.kind !== 'exact_list') return;

    const missing = findMissingExactEntries(
      prepared.entries,
      new Set(['902725']),
      new Set(['CERN', 'Tokyo U.']),
    );

    expect(missing).toEqual([
      { kind: 'name', value: 'tokyo u.', clause: 'legacy_ICN:"tokyo u."' },
      { kind: 'recid', value: '999999999', clause: 'control_number:999999999' },
    ]);
  });

  it('matches leading-zero recids against returned recids and deduplicates missing padded recids', () => {
    const prepared = prepareNamedSearchQuery(
      '000902725 or control_number:000902725 or 000999999 or 999999',
      'legacy_ICN',
    );
    expect(prepared.kind).toBe('exact_list');
    if (prepared.kind !== 'exact_list') return;

    const missing = findMissingExactEntries(prepared.entries, new Set(['902725']), new Set());
    expect(missing).toEqual([{ kind: 'recid', value: '999999', clause: 'control_number:999999' }]);
  });
});
