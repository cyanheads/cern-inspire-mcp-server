/**
 * @fileoverview cern_inspire_list_reference — static decoder for the vocabulary
 * the other tools take: INSPIRE query syntax, identifier forms, the document-type
 * and subject facet values, citation-summary buckets, and HEPData versioning and
 * DOIs. Zero upstream calls.
 * @module mcp-server/tools/definitions/list-reference.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import {
  DOCUMENT_TYPES,
  type DocumentType,
  SUBJECTS,
  type Subject,
} from '@/services/inspire/vocabulary.js';

const TOPICS = [
  'search_syntax',
  'identifiers',
  'document_types',
  'subjects',
  'citation_buckets',
  'hepdata',
] as const;

type Topic = (typeof TOPICS)[number];

interface Entry {
  example?: string;
  meaning: string;
  term: string;
}

const DOCUMENT_TYPE_MEANINGS: Record<DocumentType, string> = {
  article: 'A research article, preprint or journal version.',
  published:
    'Published in a refereed journal. Combine with another type to keep only its published works (published + review = published reviews).',
  'conference paper': 'A contribution to a conference.',
  thesis: "A PhD, master's, or other thesis.",
  review: 'A review article.',
  note: 'A note, such as an experiment or collaboration note.',
  proceedings: 'A conference proceedings volume.',
  lectures: 'Lecture notes.',
  'book chapter': 'A chapter in a book.',
  book: 'A book.',
  introductory: 'Introductory or pedagogical material.',
  'activity report': 'An activity report of an institution, experiment, or collaboration.',
  report: 'A technical or other report.',
};

const SUBJECT_MEANINGS: Record<Subject, string> = {
  Astrophysics: 'Astrophysics; arXiv astro-ph papers are filed here.',
  'Phenomenology-HEP': 'High-energy phenomenology; arXiv hep-ph.',
  'Theory-HEP': 'High-energy theory; arXiv hep-th.',
  'Quantum Physics': 'Quantum physics; arXiv quant-ph.',
  Unknown: 'Not yet assigned a subject.',
  'Gravitation and Cosmology': 'General relativity and quantum cosmology; arXiv gr-qc.',
  'Experiment-HEP': 'High-energy experiment; arXiv hep-ex.',
  'Theory-Nucl': 'Nuclear theory; arXiv nucl-th.',
  Accelerators: 'Accelerator physics; arXiv physics.acc-ph.',
  Instrumentation: 'Instrumentation and detectors; arXiv physics.ins-det.',
  'General Physics': 'General physics.',
  'Experiment-Nucl': 'Nuclear experiment; arXiv nucl-ex.',
  'Math and Math Physics': 'Mathematics and mathematical physics; arXiv math and math-ph.',
  'Condensed Matter': 'Condensed matter; arXiv cond-mat.',
  Computing: 'Computing and computer science; arXiv cs.',
  Lattice: 'Lattice field theory; arXiv hep-lat.',
  Other: 'Other fields.',
  'Data Analysis and Statistics': 'Data analysis and statistics; arXiv physics.data-an.',
};

const REFERENCE: Record<Topic, Entry[]> = {
  search_syntax: [
    {
      term: 'free text',
      meaning:
        'Bare words search all fields. Literature and HEPData queries double-quote compounds such as "J/psi" and "R-parity" at the start of a clause so INSPIRE does not read the prefix as a field operator. For spaced terms, supply your own quotes, e.g. "R parity violation". Use the operators below to narrow the search.',
      example: 'higgs boson discovery',
    },
    {
      term: 'a NAME or BAI',
      meaning:
        'Author. A name matches its spelling variants; a BAI matches that profile (exact spelling, usually with the full first name; case-insensitive in literature queries a and exactauthor:, case-sensitive in cern_inspire_search_authors and cern_inspire_get_citation_summary author).',
      example: 'a Edward.Witten.1',
    },
    {
      term: 'exactauthor:BAI',
      meaning: 'Papers signed by exactly this author BAI (case-insensitive in literature queries).',
      example: 'exactauthor:Edward.Witten.1',
    },
    {
      term: 'fa NAME',
      meaning: 'First author.',
      example: 'fa Maldacena, J',
    },
    {
      term: 'authors.recid:N',
      meaning:
        'Papers by the author profile with recid N — the literatureQuery cern_inspire_search_authors returns.',
      example: 'authors.recid:983328',
    },
    {
      term: 'supervisors.recid:N',
      meaning: 'Theses supervised by the author profile with recid N.',
      example: 'supervisors.recid:999108',
    },
    { term: 't WORDS', meaning: 'Title words.', example: 't higgs boson' },
    {
      term: 'languages:CODE',
      meaning:
        'Papers with a recorded language code, such as ru for Russian. The title may appear in another language.',
      example: 'languages:ru',
    },
    {
      term: 'fulltext "PHRASE"',
      meaning: 'Phrase in full text where INSPIRE indexes it.',
      example: 'fulltext "firewall paradox"',
    },
    {
      term: 'cn NAME / collaboration:NAME',
      meaning: 'Collaboration name, case-insensitive.',
      example: 'cn atlas and t higgs',
    },
    {
      term: 'de YYYY-MM / de A->B',
      meaning:
        'Earliest date in a year, month, open range (de > YYYY), or inclusive range (matches year_from/year_to); prefer de or year_from/year_to over date.',
      example: 'de 2024-06->2024-07',
    },
    {
      term: 'da > YYYY-MM-DD / da YYYY-MM',
      meaning: 'Record added to INSPIRE after a day or in a month.',
      example: 'da > 2026-12-20',
    },
    {
      term: 'date YEAR / date > YEAR',
      meaning:
        'Matches any date on the record (much wider than publication or earliest date, and date YYYY-MM can time out); prefer de or year_from/year_to instead.',
      example: 'date > 2025',
    },
    {
      term: 'topcite N+',
      meaning: 'Papers with at least N citations.',
      example: 't higgs and topcite 500+',
    },
    {
      term: 'topcite A->B',
      meaning: 'Papers with a citation count in the inclusive range A to B.',
      example: 'topcite 100->200',
    },
    {
      term: 'refersto:recid:N',
      meaning:
        'Papers that cite record N (its citations). For a paper identifier, use recid:N, arxiv:ID, eprint:ID, doi:DOI, or a case-sensitive texkey (double-quote texkeys with spaces or apostrophes). The literature tools resolve the identifier to a recid. cern_inspire_get_paper returns this query for a paper as citingQuery.',
      example: 'refersto:recid:1124337',
    },
    {
      term: 'citedby:recid:N',
      meaning:
        'Papers that record N cites (its references) — returns only references INSPIRE has linked to a literature record (use cern_inspire_get_paper with max_references for the full reference list, unlinked entries included). For a paper identifier, use recid:N, arxiv:ID, eprint:ID, doi:DOI, or a case-sensitive texkey (double-quote texkeys with spaces or apostrophes). The literature tools resolve the identifier to a recid. cern_inspire_get_paper returns this query for a paper as referencesQuery.',
      example: 'citedby:recid:1124337',
    },
    {
      term: 'j JOURNAL,VOLUME,PAGE',
      meaning: 'Journal publication; the volume and page are optional.',
      example: 'j Phys.Lett.B,716,1',
    },
    {
      term: 'publication_info.cnum:CNUM',
      meaning:
        "Find a conference's contributions by its conference number (CNUM). cern_inspire_search_conferences returns the literatureQuery, and cern_inspire_get_paper reports the CNUM in publications[].cnum. In literature queries spell out the field path because cnum CNUM and cnum:CNUM match nothing.",
      example: 'publication_info.cnum:C22-07-06.1',
    },
    { term: 'eprint ID', meaning: 'arXiv eprint number.', example: 'eprint 1207.7214' },
    {
      term: 'primarch CAT',
      meaning: 'Primary arXiv category.',
      example: 'primarch hep-th',
    },
    {
      term: 'arxiv:ID',
      meaning:
        'arXiv ID, new or old style. INSPIRE indexes it without a version, so the query of cern_inspire_search_literature, cern_inspire_export_citations, and cern_inspire_get_citation_summary removes a vN suffix before sending and names the rewrite in a notice.',
      example: 'arxiv:hep-th/9711200',
    },
    {
      term: 'doi:DOI',
      meaning:
        'DOI, matched case-insensitively. Literature queries double-quote exact DOI values in doi:DOI, doi DOI and find doi DOI clauses to keep punctuation literal. Queries with * or ? wildcards stay as written.',
      example: 'doi:10.1016/j.physletb.2012.08.020',
    },
    {
      term: 'texkey KEY',
      meaning:
        "Paper by citation key, older keys included (exported entries return under INSPIRE's current key, e.g. Chatrchyan:2012ufa exports as CMS:2012qbp); join several with or, and double-quote keys with spaces or apostrophes.",
      example: 'texkey ATLAS:2012yve',
    },
    {
      term: 'rn REPORT',
      meaning: 'Report number.',
      example: 'rn CERN-PH-EP-2012-218',
    },
    {
      term: 'recid:N',
      meaning:
        'One record by INSPIRE recid; join several with or to select a set of papers. Literature search, citation export, and citation summary follow merged recids and report the surviving recids or missing records.',
      example: 'recid:451647 or recid:1124337',
    },
    {
      term: 'accelerator_experiments.legacy_name:"NAME"',
      meaning:
        'Papers linked to an experiment — the literatureQuery cern_inspire_search_experiments returns. The legacy name is exact and case-sensitive.',
      example: 'accelerator_experiments.legacy_name:"CERN-LHC-ATLAS"',
    },
    {
      term: 'aff NAME',
      meaning:
        'Papers with an author whose affiliation INSPIRE records under that institution name: its curated short name, such as CERN, not the affiliation text printed on the paper; case-insensitive. cern_inspire_search_institutions returns that name as legacyIcn. affid:N is more complete.',
      example: 'aff CERN',
    },
    {
      term: 'affid:N',
      meaning:
        "Papers linked to institution record N through an author's or supervisor's affiliation, a thesis institution, or a record-level affiliation. N is the institution recid cern_inspire_search_institutions finds by name (recid, with this query as literatureQuery), and that cern_inspire_get_paper (affiliations[].recid), cern_inspire_search_authors (institutionRecid), and cern_inspire_search_experiments (institutions[].recid) return. It matches record N alone, not its departments or parent institution: join several with or. As the query of cern_inspire_get_citation_summary it gives the institution's citation summary.",
      example: 'affid:902725',
    },
    {
      term: 'and / or / not',
      meaning: 'Combine terms; parentheses group them.',
      example: 'a Edward.Witten.1 and not t string',
    },
    {
      term: 'accent matching',
      meaning:
        'Bare words, aff, and cn match accents literally; t and a fold accents so accented and ASCII forms match the same papers.',
    },
    {
      term: 'sort',
      meaning:
        'relevance (the default with a query), mostrecent, or mostcited. cern_inspire_search_hepdata takes relevance or mostrecent.',
    },
    {
      term: '10,000-result window',
      meaning:
        'INSPIRE serves at most the first 10,000 results of a query: page × size, or page × limit in cern_inspire_search_authors, cern_inspire_search_experiments, and cern_inspire_search_institutions, may not exceed 10,000. Narrow the query to reach further.',
    },
    {
      term: 'document_types / subjects filters',
      meaning:
        'Exact facet filters. Several values must ALL hold (published + review = published reviews); there is no OR across them.',
    },
    {
      term: 'malformed syntax',
      meaning:
        'Empty recognized field clauses such as a:, a:"", a: " ", "a: and t higgs", or dangling "a: not" are invalid; supply a value, for example "a Witten". Nonempty quoted values, groups, and value negation such as "a: not Witten" are allowed. This is not complete grammar validation: INSPIRE can widen or empty the match for other malformed syntax. A very large total, or zero hits, can mean a syntax slip.',
    },
  ],
  identifiers: [
    {
      term: 'CNUM',
      meaning:
        'Conference number. Pass it or the conference recid to cern_inspire_search_conferences. Use the returned literatureQuery to find contributions.',
      example: 'C22-07-06.1',
    },
    {
      term: 'recid',
      meaning:
        'INSPIRE record ID, an integer. Literature, authors, experiments, institutions, and conferences each number their own records.',
      example: '1124337',
    },
    {
      term: 'arXiv ID',
      meaning:
        "New style NNNN.NNNNN or old style archive/NNNNNNN. INSPIRE stores it without a version suffix: the paper input of cern_inspire_get_paper strips 'arXiv:' or 'arXiv ', vN (either case), and https://arxiv.org/abs/, https://arxiv.org/pdf/, or https://arxiv.org/html/ URLs (including query strings and fragments), and cern_inspire_search_literature, cern_inspire_export_citations, and cern_inspire_get_citation_summary send an arXiv clause's ID without its vN, with a notice. In refersto: and citedby: clauses, use arxiv:ID or eprint:ID to resolve the paper to its recid.",
      example: '1207.7214',
    },
    {
      term: 'DOI',
      meaning:
        "Publisher DOI, matched case-insensitively. The paper input of cern_inspire_get_paper strips 'doi:' and https://doi.org/ prefixes and falls back to the embedded arXiv ID for 10.48550/arXiv.* DataCite DOIs when the DOI is not stored on the record; a literature query takes doi:DOI.",
      example: '10.1016/j.physletb.2012.08.020',
    },
    {
      term: 'INSPIRE BAI',
      meaning:
        'Author identifier: exact spelling, usually with the full first name (Jane.Doe.1, not J.Doe.1); case-sensitive in cern_inspire_search_authors and cern_inspire_get_citation_summary author, case-insensitive in literature queries (a and exactauthor:). Find it with cern_inspire_search_authors.',
      example: 'Edward.Witten.1',
    },
    {
      term: 'ORCID',
      meaning:
        'Author ORCID iD. Accepted by cern_inspire_search_authors and the author input of cern_inspire_get_citation_summary; literature queries do not match ORCIDs.',
      example: '0000-0002-7752-6073',
    },
    {
      term: 'INSPIRE ID',
      meaning: 'Author identifier: INSPIRE- plus 8 digits.',
      example: 'INSPIRE-00136372',
    },
    {
      term: 'author recid',
      meaning: "An author profile's recid; select its papers with authors.recid:N.",
      example: '983328',
    },
    {
      term: 'experiment legacy name',
      meaning:
        'An experiment\'s canonical name, exact and case-sensitive; select its papers with accelerator_experiments.legacy_name:"NAME". In cern_inspire_search_experiments, join exact legacy_name:"NAME" clauses, control_number:N clauses, or bare experiment recids with OR (up to 1,000 characters) to look up several in one call.',
      example: 'CERN-LHC-ATLAS',
    },
    {
      term: 'institution recid',
      meaning:
        "An institution's recid: cern_inspire_search_institutions finds it from a name, and institutionRecid (cern_inspire_search_authors), institutions[].recid (cern_inspire_search_experiments), affiliations[].recid on contributors and supervisors, and thesis.institutions[].recid (cern_inspire_get_paper) return it; select its papers with affid:N in cern_inspire_search_literature or cern_inspire_get_citation_summary.",
      example: '902725',
    },
    {
      term: 'institution legacy ICN',
      meaning:
        'The name INSPIRE records for an institution on papers: what authors[].affiliations[].name in cern_inspire_get_paper and legacyIcn in cern_inspire_search_institutions carry, and what aff NAME matches. In cern_inspire_search_institutions, legacy_ICN:"NAME" finds a record (exact and case-sensitive), and several legacy_ICN:"NAME" clauses, control_number:N clauses, or bare institution recids can be joined with OR (up to 1,000 characters) to look up a batch in one call.',
      example: 'Tokyo U.',
    },
    {
      term: 'texkey',
      meaning:
        "INSPIRE's citation key, used by the BibTeX and LaTeX entries of cern_inspire_export_citations and accepted (case-sensitive) by cern_inspire_get_paper (with or without 'texkey:', 'texkey ', or double quotes) and by refersto:/citedby: clauses.",
      example: 'ATLAS:2012yve',
    },
    {
      term: 'author_offset / nextAuthorOffset',
      meaning:
        "Zero-based position in a paper's normalized available author list. Pass nextAuthorOffset to cern_inspire_get_paper as author_offset for the next bounded page; max_authors defaults to 25. Request a larger budget to include more available contributors in the same call.",
      example: 'paper:1124337, author_offset:500, max_authors:100',
    },
    {
      term: 'HEPData ins<recid>',
      meaning:
        "HEPData's form of an INSPIRE literature recid, with an ins prefix; the paper input of cern_inspire_get_paper accepts it, and a literature query takes recid:N.",
      example: 'ins3182500',
    },
    {
      term: 'HEPData record DOI',
      meaning: 'The DOI of a HEPData record (all versions); cite it when reusing the data.',
      example: '10.17182/hepdata.182706',
    },
    {
      term: 'HEPData version DOI',
      meaning: 'The DOI of one version of a HEPData record.',
      example: '10.17182/hepdata.182706.v1',
    },
    {
      term: 'HEPData table DOI',
      meaning: 'The DOI of one table within a version.',
      example: '10.17182/hepdata.182706.v1/t1',
    },
  ],
  document_types: DOCUMENT_TYPES.map((term) => ({ term, meaning: DOCUMENT_TYPE_MEANINGS[term] })),
  subjects: SUBJECTS.map((term) => ({ term, meaning: SUBJECT_MEANINGS[term] })),
  citation_buckets: [
    {
      term: '0, 1–9, 10–49, 50–99, 100–249, 250–499, 500+',
      meaning:
        "Citation ranges; each bucket counts the papers whose citation count falls in it. INSPIRE's web tier labels are not in the API.",
    },
    {
      term: 'all (citeable)',
      meaning:
        'Papers INSPIRE flags as citeable — records with enough publication information to be cited reliably.',
    },
    {
      term: 'published',
      meaning: 'The citeable papers that are also published in a refereed journal.',
    },
    {
      term: 'h-index',
      meaning:
        'The largest h such that h papers have at least h citations each, for all citeable and for published papers.',
    },
    {
      term: 'matchedRecords vs citeablePapers',
      meaning:
        'Every record the query matched, versus the citeable subset the summary is computed over.',
    },
    {
      term: 'exclude_self_citations',
      meaning:
        'Drops citations from papers sharing an author with the cited paper. For papers with over 20 authors and no collaboration name, only the first 20 authors count.',
    },
    {
      term: 'citationsByYear',
      meaning:
        "Citations received per year, by the citing record's earliest date, self-citations included, over every matched record rather than the citeable subset, so the series can sum past all.citations. Left out when year_from, year_to, or exclude_self_citations is set, since INSPIRE cannot apply them to it, and for a query matching more than about 150,000 records, which INSPIRE cannot count in time, unless INSPIRE answers within about 2 s (a series it has cached).",
    },
  ],
  hepdata: [
    {
      term: 'HEPData record',
      meaning:
        'The numerical tables behind one paper, on hepdata.net at /record/N, N being the number in the record DOI 10.17182/hepdata.N. The ins form, /record/ins followed by a literature recid, finds a record by the recid it was submitted under, which can be one INSPIRE has since merged into another paper. A few papers have more than one record.',
      example: 'https://www.hepdata.net/record/182706',
    },
    {
      term: 'versions',
      meaning:
        'A record holds one or more versions, each with its own DOI and tables. latestVersion and tableCount describe the newest version.',
    },
    {
      term: 'DOIs',
      meaning:
        'Record DOI 10.17182/hepdata.N; version DOI adds .vK; table DOI adds /tJ to the version DOI.',
      example: '10.17182/hepdata.182706.v1/t1',
    },
    {
      term: 'table values',
      meaning:
        'Live on hepdata.net; this server does not read them. cern_inspire_get_paper and cern_inspire_search_hepdata return hepdataUrl, the record page that holds them, and the record DOI.',
    },
    {
      term: 'search',
      meaning:
        "cern_inspire_search_hepdata searches INSPIRE's index of HEPData submissions: titles, abstracts, collaborations, and keywords such as reactions, observables, and centre-of-mass energies.",
      example: 'P P --> TOP TOPBAR X',
    },
    {
      term: 'licence and citation',
      meaning:
        'HEPData tables are CC0. Cite the HEPData record DOI when reusing its data, and credit INSPIRE for its metadata.',
    },
  ],
};

/** A static string in a table cell: backslashes, then pipes, escaped so the row keeps its columns. */
const cellText = (text: string) => text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|');

export const listReferenceTool = tool('cern_inspire_list_reference', {
  title: 'INSPIRE reference vocabulary',
  description:
    'Decode the vocabulary the other cern_inspire tools take: INSPIRE search syntax (field operators, boolean logic, sort orders, the 10,000-result window, and how malformed queries behave), identifier forms (recid, arXiv, DOI, BAI, ORCID, INSPIRE ID, institution recid, texkey, HEPData DOIs), the document_types and subjects filter values, citation-summary buckets, and HEPData record versions and DOIs. Static content with no upstream call; use it to build a query or to recover from an empty or unexpectedly broad result.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  input: z.object({
    topic: z
      .enum(TOPICS)
      .describe(
        'Which vocabulary to decode: search_syntax (query operators and rules), identifiers (paper, author, experiment, institution, and HEPData identifier forms), document_types, subjects, citation_buckets (citation-summary ranges and terms), or hepdata (record versions, DOIs, and licence).',
      ),
  }),
  output: z.object({
    topic: z.enum(TOPICS).describe('The topic decoded.'),
    entries: z
      .array(
        z
          .object({
            term: z.string().describe('The operator, identifier form, value, or concept.'),
            meaning: z.string().describe('What it means and how the tools use it.'),
            example: z.string().optional().describe('A working example, when one applies.'),
          })
          .describe('One vocabulary entry.'),
      )
      .describe('The entries for the topic.'),
  }),

  handler(input) {
    return { topic: input.topic, entries: REFERENCE[input.topic] };
  },

  format: (result) => {
    const rows = result.entries.map(
      (entry) =>
        `| \`${cellText(entry.term)}\` | ${cellText(entry.meaning)} | ${entry.example ? `\`${cellText(entry.example)}\`` : '—'} |`,
    );
    const text = [
      `## INSPIRE reference: ${result.topic}`,
      '',
      '| Term | Meaning | Example |',
      '|:-----|:--------|:--------|',
      ...rows,
    ].join('\n');
    return [{ type: 'text', text }];
  },
});
