/**
 * @fileoverview Tests for cern_inspire_list_reference: topic validation, the
 * static entries per topic (and their agreement with the vocabulary and the
 * input validators the tools use), `format()` carrying the same data as
 * `structuredContent`, table integrity, and zero upstream calls. The tool
 * declares no error contract and no enrichment, so there is no zero-result or
 * under-cap enrichment case to run.
 * @module tests/tools/list-reference.tool.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listReferenceTool } from '@/mcp-server/tools/definitions/list-reference.tool.js';
import { paperInput } from '@/mcp-server/tools/inputs.js';
import {
  classifyPaperId,
  normalizePaperId,
  routeAuthorQuery,
} from '@/services/inspire/identifiers.js';
import { DOCUMENT_TYPES, SUBJECTS } from '@/services/inspire/vocabulary.js';

const TOPICS = [
  'search_syntax',
  'identifiers',
  'document_types',
  'subjects',
  'citation_buckets',
  'hepdata',
] as const;

/** The tool's table-cell escaping: backslashes, then pipes. */
const cellText = (text: string) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

interface Entry {
  example?: string;
  meaning: string;
  term: string;
}

type Topic = (typeof TOPICS)[number];

const run = async (topic: Topic) => {
  const result = await runToolContract(listReferenceTool, { topic });
  expect(result.isError).toBeFalsy();
  const output = result.structuredContent as { entries: Entry[]; topic: Topic };
  const text = (result.content[0] as { text: string }).text;
  return { result, output, text };
};

/** Splits a markdown table row on its unescaped pipes, dropping the empty edge cells. */
const cells = (row: string) => row.split(/(?<!\\)\|/).slice(1, -1);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('input', () => {
  it.each(TOPICS)('accepts topic %s', (topic) => {
    expect(listReferenceTool.input.safeParse({ topic }).success).toBe(true);
  });

  it.each([
    [{}],
    [{ topic: '' }],
    [{ topic: 'Search_Syntax' }],
    [{ topic: 'syntax' }],
    [{ topic: ' hepdata' }],
    [{ topic: null }],
    [{ topic: 3 }],
    [{ topic: ['hepdata'] }],
  ])('rejects %j', (input) => {
    expect(listReferenceTool.input.safeParse(input).success).toBe(false);
  });

  it('answers a missing or blank topic with InvalidParams and no entries', async () => {
    const blank = await runToolContract(listReferenceTool, { topic: '' as Topic });
    const missing = await runToolContract(listReferenceTool, {} as { topic: Topic });

    for (const result of [blank, missing]) {
      expect(result.isError).toBe(true);
      expect(result.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
    }
  });

  it('is annotated read-only, idempotent, and closed-world', () => {
    expect(listReferenceTool.annotations).toMatchObject({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
  });

  it('declares no error contract and no enrichment', () => {
    expect(listReferenceTool.errors ?? []).toEqual([]);
    expect(listReferenceTool.enrichment).toBeUndefined();
  });
});

describe.each(TOPICS)('topic %s', (topic) => {
  it('returns the topic and a non-empty, well-formed entry list', async () => {
    const { output } = await run(topic);

    expect(output.topic).toBe(topic);
    expect(output.entries.length).toBeGreaterThan(0);
    for (const entry of output.entries) {
      expect(entry.term.trim()).not.toBe('');
      expect(entry.meaning.trim()).not.toBe('');
      if (entry.example !== undefined) expect(entry.example.trim()).not.toBe('');
    }
  });

  it('has unique terms', async () => {
    const { output } = await run(topic);
    const terms = output.entries.map((e) => e.term);

    expect(new Set(terms).size).toBe(terms.length);
  });

  it('validates against its own output schema', async () => {
    const { output } = await run(topic);

    expect(output).toEqual(expect.schemaMatching(listReferenceTool.output));
  });

  it('renders every term, meaning, and example into content[] as a three-column table', async () => {
    const { output, text } = await run(topic);

    const lines = text.split('\n');
    expect(lines[0]).toBe(`## INSPIRE reference: ${topic}`);
    expect(lines[2]).toBe('| Term | Meaning | Example |');
    const rows = lines.slice(4);
    expect(rows).toHaveLength(output.entries.length);
    rows.forEach((row, i) => {
      const entry = output.entries[i];
      expect(cells(row)).toHaveLength(3);
      expect(row).toContain(cellText(entry?.term ?? ''));
      expect(row).toContain(cellText(entry?.meaning ?? ''));
      expect(row).toContain(entry?.example ? cellText(entry.example) : '—');
    });
  });

  it('returns identical data on every call', async () => {
    const first = (await run(topic)).output;
    const second = (await run(topic)).output;

    expect(second).toEqual(first);
  });

  it('makes no upstream request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    await run(topic);
    await listReferenceTool.handler(listReferenceTool.input.parse({ topic }), createMockContext());

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('vocabulary topics', () => {
  it('lists the 13 document types in the vocabulary order', async () => {
    const { output } = await run('document_types');

    expect(output.entries.map((e) => e.term)).toEqual([...DOCUMENT_TYPES]);
    expect(output.entries).toHaveLength(13);
  });

  it('lists the 18 subjects in the vocabulary order', async () => {
    const { output } = await run('subjects');

    expect(output.entries.map((e) => e.term)).toEqual([...SUBJECTS]);
    expect(output.entries).toHaveLength(18);
  });

  it('says that document types and subjects combine with AND, not OR', async () => {
    const types = (await run('document_types')).output.entries.find((e) => e.term === 'published');
    const syntax = (await run('search_syntax')).output.entries.find((e) => /filters/.test(e.term));

    expect(types?.meaning).toContain('published + review = published reviews');
    expect(syntax?.meaning).toMatch(/ALL hold/);
  });

  it('lists the seven citation-bucket ranges the summary tool reports', async () => {
    const { output } = await run('citation_buckets');

    const ranges = output.entries[0]?.term ?? '';
    for (const range of ['0', '1–9', '10–49', '50–99', '100–249', '250–499', '500+']) {
      expect(ranges).toContain(range);
    }
  });

  it('decodes citationsByYear: every matched record, and the filters that leave it out', async () => {
    const { output, text } = await run('citation_buckets');

    const entry = output.entries.find((e) => e.term === 'citationsByYear');
    expect(entry?.meaning).toContain('over every matched record rather than the citeable subset');
    expect(entry?.meaning).toContain('year_from, year_to, or exclude_self_citations');
    expect(entry?.meaning).toContain('more than about 150,000 records');
    expect(entry?.meaning).toContain(
      'unless INSPIRE answers within about 2 s (a series it has cached)',
    );
    expect(text).toContain('| `citationsByYear` |');
    expect(text).toContain('can sum past all.citations');
  });
});

describe('examples agree with the validators the tools use', () => {
  const example = async (topic: Topic, term: string) => {
    const entry = (await run(topic)).output.entries.find((e) => e.term === term);
    if (!entry?.example) throw new Error(`no example for ${topic}/${term}`);
    return entry.example;
  };

  it('gives a recid, arXiv ID, and DOI example that the paper input accepts as that kind', async () => {
    const recid = await example('identifiers', 'recid');
    const arxiv = await example('identifiers', 'arXiv ID');
    const doi = await example('identifiers', 'DOI');

    expect(classifyPaperId(normalizePaperId(recid))).toBe('recid');
    expect(classifyPaperId(normalizePaperId(arxiv))).toBe('arxiv');
    expect(classifyPaperId(normalizePaperId(doi))).toBe('doi');
    for (const id of [recid, arxiv, doi]) {
      expect(paperInput.safeParse(id).success).toBe(true);
    }
  });

  it('names a DOI prefix the paper input strips in a form it accepts, with its scheme', async () => {
    const { output } = await run('identifiers');

    const meaning = output.entries.find((e) => e.term === 'DOI')?.meaning ?? '';
    const prefixes = meaning.match(/\S*doi\.org\/?/g) ?? [];
    expect(prefixes.length).toBeGreaterThan(0);
    for (const prefix of prefixes) {
      const doi = await example('identifiers', 'DOI');
      expect(paperInput.parse(`${prefix.replace(/\/?$/, '/')}${doi}`)).toBe(doi);
    }
  });

  it('gives a HEPData ins<recid> example the paper input reduces to a recid', async () => {
    const ins = await example('identifiers', 'HEPData ins<recid>');

    expect(ins).toMatch(/^ins\d+$/);
    expect(classifyPaperId(normalizePaperId(ins))).toBe('recid');
  });

  it('gives a HEPData record page keyed on the record number of the record DOI example', async () => {
    const page = await example('hepdata', 'HEPData record');
    const doi = await example('identifiers', 'HEPData record DOI');

    expect(page).toBe(`https://www.hepdata.net/record/${doi.replace('10.17182/hepdata.', '')}`);
  });

  it.each([
    ['INSPIRE BAI', 'bai'],
    ['ORCID', 'orcid'],
    ['INSPIRE ID', 'inspire_id'],
    ['author recid', 'recid'],
  ] as const)('gives a %s example that author routing reads as %s', async (term, matchedAs) => {
    expect(routeAuthorQuery(await example('identifiers', term)).matchedAs).toBe(matchedAs);
  });

  it('keeps the arXiv example free of a version suffix', async () => {
    expect(await example('search_syntax', 'arxiv:ID')).not.toMatch(/v\d+$/);
  });

  it('gives an affid example built from the institution recid example', async () => {
    const recid = await example('identifiers', 'institution recid');

    expect(recid).toMatch(/^\d+$/);
    expect(await example('search_syntax', 'affid:N')).toBe(`affid:${recid}`);
  });
});

describe('affiliation queries', () => {
  it('lists aff NAME and affid:N in search_syntax, on both surfaces', async () => {
    const { output, text } = await run('search_syntax');

    const aff = output.entries.find((e) => e.term === 'aff NAME');
    const affid = output.entries.find((e) => e.term === 'affid:N');
    expect(aff).toMatchObject({ example: 'aff CERN' });
    expect(aff?.meaning).toContain('case-insensitive');
    expect(affid).toMatchObject({ example: 'affid:902725' });
    expect(text).toContain('| `aff NAME` |');
    expect(text).toContain('| `affid:N` |');
    expect(text).toContain('`affid:902725`');
  });

  it('says aff matches the institution name INSPIRE records, not the affiliation text on the paper', async () => {
    const { output } = await run('search_syntax');

    const meaning = output.entries.find((e) => e.term === 'aff NAME')?.meaning ?? '';
    expect(meaning).toContain('curated short name');
    expect(meaning).toContain('not the affiliation text printed on the paper');
    expect(meaning).not.toContain('as the affiliation is written on the paper');
  });

  it('says affid:N matches record N through every affiliation path INSPIRE searches', async () => {
    const { output } = await run('search_syntax');

    const meaning = output.entries.find((e) => e.term === 'affid:N')?.meaning ?? '';
    for (const path of [
      "an author's or supervisor's affiliation",
      'a thesis institution',
      'a record-level affiliation',
    ]) {
      expect(meaning).toContain(path);
    }
    expect(meaning).not.toContain('other names');
  });

  it('lists the institution recid in identifiers, naming the query that takes it and the tools that return it', async () => {
    const { output, text } = await run('identifiers');

    const entry = output.entries.find((e) => e.term === 'institution recid');
    expect(entry?.meaning).toContain('affid:N');
    expect(entry?.meaning).toContain('institutionRecid');
    expect(entry?.meaning).toContain('institutions[].recid');
    expect(entry?.meaning).toContain('affiliations[].recid');
    expect(text).toContain('| `institution recid` |');
  });
});

describe('institution search routes', () => {
  const meaningOf = async (topic: Topic, term: string) =>
    (await run(topic)).output.entries.find((e) => e.term === term)?.meaning ?? '';

  it('names cern_inspire_search_institutions in aff NAME, affid:N, and the institution recid', async () => {
    expect(await meaningOf('search_syntax', 'aff NAME')).toContain(
      'cern_inspire_search_institutions returns that name as legacyIcn.',
    );
    const affid = await meaningOf('search_syntax', 'affid:N');
    expect(affid).toContain('cern_inspire_search_institutions finds by name');
    expect(affid).toContain(
      'It matches record N alone, not its departments or parent institution: join several with or.',
    );
    const recid = await meaningOf('identifiers', 'institution recid');
    expect(recid).toContain('cern_inspire_search_institutions finds it from a name');
    expect(recid).toContain('thesis.institutions[].recid (cern_inspire_get_paper)');
  });

  it('counts conferences and institutions among the record collections that number their own recids', async () => {
    expect(await meaningOf('identifiers', 'recid')).toContain(
      'Literature, authors, experiments, institutions, and conferences each number their own records.',
    );
  });

  it('lists the institution legacy ICN with multi-entry OR lookup support, on both surfaces', async () => {
    const { output, text } = await run('identifiers');

    const entry = output.entries.find((e) => e.term === 'institution legacy ICN');
    expect(entry?.example).toBe('Tokyo U.');
    expect(entry?.meaning).toContain('authors[].affiliations[].name');
    expect(entry?.meaning).toContain('legacy_ICN:"NAME"');
    expect(entry?.meaning).toContain('control_number:N');
    expect(entry?.meaning).toContain('1,000');
    expect(entry?.meaning).not.toContain('one name per call');
    expect(text).toContain('| `institution legacy ICN` |');
    expect(text).toContain('`Tokyo U.`');
  });

  it('names the institution search under the 10,000-result window', async () => {
    expect(await meaningOf('search_syntax', '10,000-result window')).toContain(
      'cern_inspire_search_authors, cern_inspire_search_experiments, and cern_inspire_search_institutions',
    );
  });
});

describe('conference queries', () => {
  it('lists publication_info.cnum:CNUM in search_syntax with the CNUM form get_paper reports, on both surfaces', async () => {
    const { output, text } = await run('search_syntax');

    const entry = output.entries.find((e) => e.term === 'publication_info.cnum:CNUM');
    expect(entry).toMatchObject({ example: 'publication_info.cnum:C22-07-06.1' });
    expect(entry?.meaning).toContain('publications[].cnum');
    expect(entry?.meaning).toContain('cern_inspire_search_conferences');
    expect(text).toContain('cern_inspire_search_conferences');
    expect(entry?.meaning).toContain('cern_inspire_get_paper');
    expect(entry?.meaning).toContain('cnum:CNUM');
    expect(entry?.meaning).toMatch(/match nothing/);
    expect(text).toContain('| `publication_info.cnum:CNUM` |');
    expect(text).toContain('`publication_info.cnum:C22-07-06.1`');
  });
});

describe('arXiv and citation-link queries', () => {
  const entry = async (topic: Topic, term: string) => {
    const { output, text } = await run(topic);
    const found = output.entries.find((e) => e.term === term);
    if (!found) throw new Error(`no entry ${topic}/${term}`);
    expect(text).toContain(`| \`${cellText(term)}\` | ${cellText(found.meaning)} |`);
    return found;
  };

  it.each([
    ['refersto:recid:N', 'citingQuery'],
    ['citedby:recid:N', 'referencesQuery'],
  ])(
    'explains paper identifier resolution for %s and routes to the get_paper %s on both surfaces',
    async (term, field) => {
      const { meaning } = await entry('search_syntax', term);

      expect(meaning).toContain('arxiv:ID');
      expect(meaning).toContain('doi:DOI');
      expect(meaning).toContain('recid');
      expect(meaning).toContain(
        `cern_inspire_get_paper returns this query for a paper as ${field}`,
      );
    },
  );

  it('says the literature tools send an arxiv: clause without its version suffix', async () => {
    const { meaning, example } = await entry('search_syntax', 'arxiv:ID');

    expect(meaning).not.toContain('matches nothing');
    expect(meaning).toContain('removes a vN suffix');
    expect(meaning).toContain('notice');
    expect(example).toBe('arxiv:hep-th/9711200');
  });

  it('names the literature tools that strip vN and the citation operators that resolve the ID', async () => {
    const { meaning } = await entry('identifiers', 'arXiv ID');

    expect(meaning).not.toContain('needs the bare ID');
    for (const tool of [
      'cern_inspire_search_literature',
      'cern_inspire_export_citations',
      'cern_inspire_get_citation_summary',
      'cern_inspire_get_paper',
    ]) {
      expect(meaning).toContain(tool);
    }
    expect(meaning).toContain('refersto: and citedby:');
    expect(meaning).toContain("'arXiv '");
    expect(meaning).toContain('https://arxiv.org/html/');
    expect(meaning).toContain('query strings and fragments');
  });

  it('documents DataCite 10.48550/arXiv.* fallback on DOI, texkey support, and citedby linked-reference scope', async () => {
    const doi = await entry('identifiers', 'DOI');
    expect(doi.meaning).toContain('10.48550/arXiv.*');

    const texkeyId = await entry('identifiers', 'texkey');
    expect(texkeyId.meaning).toContain('cern_inspire_get_paper');
    expect(texkeyId.meaning).toContain('refersto:/citedby:');
    expect(texkeyId.meaning).toContain('case-sensitive');

    const expName = await entry('identifiers', 'experiment legacy name');
    expect(expName.meaning).toContain('legacy_name:"NAME"');
    expect(expName.meaning).toContain('control_number:N');
    expect(expName.meaning).toContain('1,000');

    const refersto = await entry('search_syntax', 'refersto:recid:N');
    expect(refersto.meaning).toContain('texkey');

    const citedby = await entry('search_syntax', 'citedby:recid:N');
    expect(citedby.meaning).toContain('texkey');
    expect(citedby.meaning).toContain('linked to a literature record');
    expect(citedby.meaning).toContain('max_references');
  });
});

describe('verified search operators, date vs de, BAI case-sensitivity, and accents', () => {
  const entry = async (topic: Topic, term: string) => {
    const { output, text } = await run(topic);
    const found = output.entries.find((e) => e.term === term);
    if (!found) throw new Error(`no entry ${topic}/${term}`);
    expect(text).toContain(`| \`${cellText(term)}\` | ${cellText(found.meaning)} |`);
    return found;
  };

  it.each([
    ['da > YYYY-MM-DD / da YYYY-MM', 'da > 2026-12-20'],
    ['de YYYY-MM / de A->B', 'de 2024-06->2024-07'],
    ['texkey KEY', 'texkey ATLAS:2012yve'],
    ['rn REPORT', 'rn CERN-PH-EP-2012-218'],
    ['fa NAME', 'fa Maldacena, J'],
    ['primarch CAT', 'primarch hep-th'],
    ['topcite A->B', 'topcite 100->200'],
    ['supervisors.recid:N', 'supervisors.recid:999108'],
    ['fulltext "PHRASE"', 'fulltext "firewall paradox"'],
    ['languages:CODE', 'languages:ru'],
  ])('lists %s with example %s on both surfaces', async (term, example) => {
    const found = await entry('search_syntax', term);
    expect(found.example).toBe(example);
  });

  it('explains clause-leading compounds, spaced operators and literal DOI queries', async () => {
    const freeText = await entry('search_syntax', 'free text');
    expect(freeText.meaning).toContain('"J/psi"');
    expect(freeText.meaning).toContain('"R parity violation"');
    const doi = await entry('search_syntax', 'doi:DOI');
    expect(doi.meaning).toContain('double-quote');
    expect(doi.meaning).toContain('wildcard');
  });

  it('steers callers from date to de or year_from/year_to', async () => {
    const dateEntry = await entry('search_syntax', 'date YEAR / date > YEAR');
    expect(dateEntry.meaning).toContain('any date on the record');
    expect(dateEntry.meaning).toContain('de');
    expect(dateEntry.meaning).toContain('year_from/year_to');

    const deEntry = await entry('search_syntax', 'de YYYY-MM / de A->B');
    expect(deEntry.meaning).toContain('year_from/year_to');
  });

  it('distinguishes case-insensitive literature BAI queries from case-sensitive /authors lookups', async () => {
    const syntaxAuthor = await entry('search_syntax', 'a NAME or BAI');
    const exactAuthor = await entry('search_syntax', 'exactauthor:BAI');
    const idBai = await entry('identifiers', 'INSPIRE BAI');

    for (const item of [syntaxAuthor, idBai]) {
      expect(item.meaning).toContain('case-insensitive in literature queries');
      expect(item.meaning).toContain('case-sensitive in cern_inspire_search_authors');
      expect(item.meaning).toContain('cern_inspire_get_citation_summary');
    }
    expect(exactAuthor.meaning).toContain('case-insensitive in literature queries');
  });

  it('documents accent matching rules on both surfaces', async () => {
    const accents = await entry('search_syntax', 'accent matching');
    expect(accents.meaning).toContain('Bare words, aff, and cn match accents literally');
    expect(accents.meaning).toContain('t and a fold accents');
  });
});

describe('format', () => {
  const render = (output: Parameters<NonNullable<typeof listReferenceTool.format>>[0]): string => {
    const block = listReferenceTool.format?.(output)[0];
    return block?.type === 'text' ? block.text : '';
  };

  it('escapes a pipe in a term, meaning, or example so the row keeps three columns', () => {
    const text = render({
      topic: 'search_syntax',
      entries: [{ term: 'a | b', meaning: 'x|y', example: '|V_{cb}|' }],
    });

    const row = text.split('\n').at(-1) ?? '';
    expect(row).toBe('| `a \\| b` | x\\|y | `\\|V_{cb}\\|` |');
    expect(cells(row)).toHaveLength(3);
  });

  it('renders "—" for an entry without an example', () => {
    const text = render({
      topic: 'hepdata',
      entries: [{ term: 'versions', meaning: 'one or more' }],
    });

    expect(text.split('\n').at(-1)).toBe('| `versions` | one or more | — |');
  });

  it('renders an empty entry list as just the heading and table header', () => {
    expect(render({ topic: 'hepdata', entries: [] })).toBe(
      '## INSPIRE reference: hepdata\n\n| Term | Meaning | Example |\n|:-----|:--------|:--------|',
    );
  });
});
