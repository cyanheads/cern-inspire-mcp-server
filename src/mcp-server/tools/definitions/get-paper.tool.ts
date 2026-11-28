/**
 * @fileoverview cern_inspire_get_paper — one INSPIRE-HEP paper's full record by
 * recid, arXiv ID, or DOI: contributors with affiliations and recorded roles,
 * thesis supervisors and degree details, public attached-document links,
 * abstract, publication with conference and parent-record links, identifiers,
 * citation counts, linked experiments, and whether HEPData holds its numerical
 * tables. Also exports the dossier schema the
 * `inspire://literature/{recid}` resource validates against.
 * @module mcp-server/tools/definitions/get-paper.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { blankAsUnset, hepdataRecordRoute, paperInput } from '@/mcp-server/tools/inputs.js';
import { hepdataRecordNumber } from '@/services/inspire/identifiers.js';
import { getInspireService } from '@/services/inspire/inspire-service.js';
import { atLineStart, errorText, identifier, inline, printUrl, quote } from '@/utils/render.js';

/** The facts of one HEPData record, for the `hepdata` block and each of its `otherRecords`. */
const hepdataRecordFields = {
  inspireDataRecid: z
    .string()
    .optional()
    .describe("Record ID of the HEPData entry in INSPIRE's data collection."),
  recordDoi: z.string().optional().describe('HEPData record DOI; cite it when reusing the data.'),
  latestVersion: z.number().optional().describe('Latest HEPData record version.'),
  tableCount: z.number().optional().describe('Number of tables in the latest version.'),
  hepdataUrl: z
    .string()
    .optional()
    .describe(
      "The HEPData record page on hepdata.net, where the table values are read: keyed by the record number in recordDoi, or by this paper's recid (/record/ins followed by the recid) when recordDoi names no number.",
    ),
};

/** One person on the record: a contributor in `authors`, or a thesis supervisor in `supervisors`. */
const contributorFields = {
  name: z.string().describe('Contributor name, "Surname, Given names".'),
  roles: z
    .array(z.string().describe('Recorded INSPIRE contributor role.'))
    .optional()
    .describe('Roles in recorded order; absent roles are unknown.'),
  recid: z
    .string()
    .optional()
    .describe(
      'INSPIRE author record ID, when linked; pass as query to cern_inspire_search_authors for the profile.',
    ),
  bai: z
    .string()
    .optional()
    .describe(
      'INSPIRE BAI (e.g. Edward.Witten.1), when known; pass as author to cern_inspire_get_citation_summary.',
    ),
  orcid: z.string().optional().describe('ORCID, when known.'),
  affiliations: z
    .array(
      z
        .object({
          name: z.string().describe('Affiliation name as INSPIRE records it, such as Tokyo U.'),
          recid: z
            .string()
            .optional()
            .describe(
              'INSPIRE institution record ID when linked. Pass it as query to cern_inspire_search_institutions or use affid:N in literature and citation queries.',
            ),
        })
        .describe('One affiliation on this paper.'),
    )
    .describe(
      'Affiliations listed for this contributor on this paper, in recorded order. For a name without a recid, cern_inspire_search_institutions accepts the exact name as legacy_ICN:"NAME".',
    ),
};

/** The `get_paper` dossier — the tool's output and the literature resource's body. */
export const paperDossierSchema = z.object({
  recid: z.string().describe('INSPIRE literature record ID.'),
  mergedFrom: z
    .string()
    .optional()
    .describe(
      'The recid asked for, when INSPIRE had merged that record into this one and redirects it here; cite and query this record by recid.',
    ),
  resolvedAs: z
    .enum(['recid', 'arxiv', 'doi'])
    .describe('Which identifier form the paper input was resolved from.'),
  title: z
    .string()
    .describe(
      'Title as text: publisher HTML, JATS, and MathML converted (scripts as _x or ^{xy}), LaTeX left as published.',
    ),
  alternateTitles: z
    .array(z.string().describe('An alternate title.'))
    .describe(
      'Other titles INSPIRE records (translations, preprint titles), converted to text like title.',
    ),
  abstract: z
    .string()
    .optional()
    .describe(
      'Full abstract as text (arXiv-sourced when available): publisher markup converted like title, LaTeX left as published.',
    ),
  abstractSource: z
    .string()
    .optional()
    .describe('Who supplied the abstract (e.g. arXiv, a publisher).'),
  authorCount: z
    .number()
    .describe('Upstream contributor count, falling back to the available contributor list length.'),
  authorOffset: z
    .number()
    .int()
    .min(0)
    .describe('Zero-based starting position in the normalized available contributor list.'),
  nextAuthorOffset: z
    .number()
    .int()
    .min(0)
    .optional()
    .describe(
      'Pass as author_offset to read the next page; absent when no contributors remain or the budget is zero.',
    ),
  authors: z
    .array(z.object(contributorFields).describe('One contributor.'))
    .describe(
      'Contributors in record order from authorOffset, capped at the effective max_authors budget.',
    ),
  supervisors: z
    .array(z.object(contributorFields).describe('One thesis supervisor.'))
    .optional()
    .describe(
      'Thesis supervisors in record order, in the contributor shape. INSPIRE lists them apart from the contributors, so they are not counted in authorCount and are listed whole, whatever max_authors and author_offset say. Absent when the record names none.',
    ),
  collaborations: z
    .array(z.string().describe('Collaboration name.'))
    .describe('Collaborations credited on the paper; empty for most non-collaboration papers.'),
  experiments: z
    .array(
      z
        .object({
          name: z.string().describe('Experiment legacy name (e.g. CERN-LHC-ATLAS).'),
          recid: z
            .string()
            .optional()
            .describe(
              'INSPIRE experiment record ID, when linked; pass as query to cern_inspire_search_experiments for the experiment record.',
            ),
        })
        .describe('One linked experiment.'),
    )
    .describe('Accelerator experiments linked to the paper.'),
  date: z
    .string()
    .optional()
    .describe('Earliest date INSPIRE records for the paper: YYYY, YYYY-MM, or YYYY-MM-DD.'),
  preprintDate: z.string().optional().describe('Preprint date, when recorded.'),
  publicationDate: z.string().optional().describe('Publication (imprint) date, when recorded.'),
  publications: z
    .array(
      z
        .object({
          journal: z.string().optional().describe('Journal title (abbreviated).'),
          volume: z.string().optional().describe('Journal volume.'),
          year: z.number().optional().describe('Publication year.'),
          pages: z.string().optional().describe('Page range or start page.'),
          articleId: z
            .string()
            .optional()
            .describe('Article ID, for journals that number articles.'),
          freetext: z.string().optional().describe('Free-text publication reference.'),
          cnum: z
            .string()
            .optional()
            .describe(
              "INSPIRE conference number (CNUM) of the conference the paper was contributed to; the query publication_info.cnum:CNUM in cern_inspire_search_literature lists the conference's contributions.",
            ),
          conferenceRecid: z
            .string()
            .optional()
            .describe('INSPIRE conference record ID, when linked.'),
          parentRecid: z
            .string()
            .optional()
            .describe(
              'Literature recid of the proceedings volume or book the paper appears in, when linked; pass as paper to cern_inspire_get_paper.',
            ),
        })
        .describe('One publication reference.'),
    )
    .describe(
      'Publication references (journal, volume, year, pages), with conference and parent-record links; an entry may hold only the links.',
    ),
  thesis: z
    .object({
      degreeType: z
        .string()
        .optional()
        .describe('Degree as INSPIRE records it (e.g. PhD, Master).'),
      institutions: z
        .array(
          z
            .object({
              name: z.string().describe('Institution name.'),
              recid: z
                .string()
                .optional()
                .describe(
                  "INSPIRE institution record ID, when linked; affid:N in cern_inspire_search_literature selects the institution's papers.",
                ),
            })
            .describe('One granting institution.'),
        )
        .describe(
          'Granting institutions in record order; an unlinked entry with the exact name of a linked one is left out.',
        ),
      defenseDate: z.string().optional().describe('Defense date, when recorded.'),
      date: z.string().optional().describe('Thesis date, when recorded.'),
    })
    .optional()
    .describe(
      'Thesis details: degree, granting institutions, and dates. Absent when the record carries none.',
    ),
  arxivId: z.string().optional().describe('arXiv identifier, when the paper has one.'),
  arxivCategories: z
    .array(z.string().describe('arXiv category.'))
    .describe('arXiv categories of the e-print.'),
  dois: z.array(z.string().describe('A DOI.')).describe('DOIs of the paper.'),
  reportNumbers: z.array(z.string().describe('A report number.')).describe('Report numbers.'),
  keywords: z.array(z.string().describe('A keyword.')).describe('Keywords, de-duplicated.'),
  subjects: z
    .array(z.string().describe('INSPIRE subject.'))
    .describe('INSPIRE subject categories.'),
  documentTypes: z
    .array(z.string().describe('INSPIRE document type.'))
    .describe('INSPIRE document types.'),
  refereed: z
    .boolean()
    .optional()
    .describe('True when published in a refereed venue, when recorded.'),
  citeable: z.boolean().optional().describe('INSPIRE citeable flag, when recorded.'),
  core: z
    .boolean()
    .optional()
    .describe('True when INSPIRE classes the paper as core HEP, when recorded.'),
  numberOfPages: z.number().optional().describe('Page count, when recorded.'),
  citationCount: z.number().describe('Citations INSPIRE counts for the paper.'),
  citationCountWithoutSelf: z
    .number()
    .optional()
    .describe('Citations excluding self-citations, when INSPIRE reports it.'),
  texkeys: z
    .array(z.string().describe('A texkey.'))
    .describe('INSPIRE texkeys (BibTeX citation keys), current first.'),
  documents: z
    .array(
      z
        .object({
          url: z.string().describe('Public attached-document URL.'),
          filename: z.string().optional().describe('Recorded filename.'),
          description: z.string().optional().describe('Recorded document description.'),
          material: z.string().optional().describe('Recorded version or material qualifier.'),
          fulltext: z
            .boolean()
            .optional()
            .describe('Recorded full-text flag; absent means unknown.'),
        })
        .describe('One public attached document.'),
    )
    .describe('Public attached-document links in record order; no file contents are fetched.'),
  urls: z
    .array(
      z
        .object({
          url: z.string().describe('Link URL.'),
          description: z.string().optional().describe('Link description, when given.'),
        })
        .describe('One external link.'),
    )
    .describe('External links INSPIRE records for the paper.'),
  licenses: z
    .array(
      z
        .object({
          url: z.string().describe('Licence URL.'),
          material: z
            .string()
            .optional()
            .describe(
              'Which version of the paper the licence covers (e.g. preprint, publication), when recorded.',
            ),
          imposing: z.string().optional().describe('Who imposes the licence, when recorded.'),
        })
        .describe('One licence.'),
    )
    .describe('Licences recorded for the paper.'),
  inspireUrl: z.string().describe('The paper on inspirehep.net.'),
  citingQuery: z
    .string()
    .describe(
      'Literature query for papers citing this one; pass to cern_inspire_search_literature.',
    ),
  referencesQuery: z
    .string()
    .describe(
      "Literature query for this paper's references; pass to cern_inspire_search_literature.",
    ),
  hepdata: z
    .object({
      status: z
        .enum(['available', 'none', 'lookup_failed'])
        .describe(
          'available: HEPData holds tables; none: it does not; lookup_failed: could not check.',
        ),
      ...hepdataRecordFields,
      otherRecords: z
        .array(z.object(hepdataRecordFields).describe('Another HEPData record of this paper.'))
        .optional()
        .describe(
          "The paper's other HEPData records, in ascending record number, when it has more than one (at most 9 listed); the fields above describe the lowest-numbered record among the up to 10 the lookup returns.",
        ),
    })
    .describe("HEPData availability for the paper's numerical tables."),
});

export type PaperDossierOutput = z.infer<typeof paperDossierSchema>;

const yesNo = (value: boolean) => (value ? 'yes' : 'no');

/** `Journal Vol (Year) pages`, free text after a dash, then the conference and parent-record links. */
function renderPublication(p: PaperDossierOutput['publications'][number]): string {
  const parts = [
    p.journal && inline(p.journal),
    p.volume && inline(p.volume),
    p.year !== undefined && `(${p.year})`,
    p.pages && inline(p.pages),
    p.articleId && `article ${inline(p.articleId)}`,
  ].filter(Boolean);
  if (p.freetext) parts.push(`${parts.length > 0 ? '— ' : ''}${inline(p.freetext)}`);
  const links = [
    p.cnum && `CNUM ${identifier(p.cnum)}`,
    p.conferenceRecid && `conference recid ${p.conferenceRecid}`,
    p.parentRecid && `parent recid ${p.parentRecid}`,
  ].filter(Boolean);
  return `- ${atLineStart([parts.join(' '), ...links].filter(Boolean).join(' · '))}`;
}

function renderThesis(t: NonNullable<PaperDossierOutput['thesis']>): string[] {
  const lines = ['### Thesis'];
  const facts = [
    t.degreeType && `**Degree type:** ${inline(t.degreeType)}`,
    t.defenseDate && `**Defense date:** ${inline(t.defenseDate)}`,
    t.date && `**Date:** ${inline(t.date)}`,
  ].filter(Boolean);
  if (facts.length > 0) lines.push(facts.join(' · '));
  if (t.institutions.length > 0) {
    lines.push(
      '**Institutions:**',
      ...t.institutions.map(
        (i) =>
          `- ${atLineStart(inline(i.name))}${i.recid ? ` (institution recid ${i.recid})` : ''}`,
      ),
    );
  }
  return lines;
}

function renderAuthor(a: PaperDossierOutput['authors'][number]): string {
  const ids = [
    a.recid && `author recid ${a.recid}`,
    a.bai && `BAI ${identifier(a.bai)}`,
    a.orcid && `ORCID ${identifier(a.orcid)}`,
  ].filter(Boolean);
  const affiliations =
    a.affiliations.length > 0
      ? ` — ${a.affiliations
          .map(
            ({ name, recid }) => `${inline(name)}${recid ? ` (institution recid ${recid})` : ''}`,
          )
          .join('; ')}`
      : '';
  return `- **${inline(a.name)}**${a.roles === undefined ? '' : ` — roles: ${a.roles.map(inline).join(', ') || 'not recorded'}`}${ids.length > 0 ? ` (${ids.join(' · ')})` : ''}${affiliations}`;
}

type HepdataRecordOutput = NonNullable<PaperDossierOutput['hepdata']['otherRecords']>[number];

/** The labelled DOI, version, table count, and data recid of one HEPData record. */
const hepdataFacts = (r: HepdataRecordOutput) =>
  [
    r.recordDoi && `**Record DOI:** ${identifier(r.recordDoi)}`,
    r.latestVersion !== undefined && `**Latest version:** ${r.latestVersion}`,
    r.tableCount !== undefined && `**Tables:** ${r.tableCount}`,
    r.inspireDataRecid && `**INSPIRE data recid:** ${r.inspireDataRecid}`,
  ].filter(Boolean);

function renderHepdata(h: PaperDossierOutput['hepdata']): string[] {
  const lines = ['### HEPData'];
  const status = {
    available: 'available — HEPData holds numerical tables for this paper',
    none: 'none — HEPData holds no record for this paper',
    lookup_failed: 'lookup_failed — availability could not be checked',
  }[h.status];
  lines.push(`**Status:** ${status}`);
  const facts = hepdataFacts(h);
  if (facts.length > 0) lines.push(facts.join(' · '));
  if (h.hepdataUrl) lines.push(`**Record page:** ${printUrl(h.hepdataUrl)}`);
  if (h.otherRecords && h.otherRecords.length > 0) {
    lines.push(
      `**Other records (${h.otherRecords.length}):**`,
      ...h.otherRecords.map(
        (r) =>
          `- ${[...hepdataFacts(r), r.hepdataUrl && `**Record page:** ${printUrl(r.hepdataUrl)}`]
            .filter(Boolean)
            .join(' · ')}`,
      ),
    );
  }
  return lines;
}

/** How a notice names a HEPData record: its DOI, else its INSPIRE data recid. */
const hepdataLabel = (r: HepdataRecordOutput) =>
  r.recordDoi
    ? identifier(r.recordDoi)
    : r.inspireDataRecid
      ? `INSPIRE data recid ${r.inspireDataRecid}`
      : 'a record with no DOI or recid';

/**
 * The notice for a paper with more than one HEPData record: which record the
 * `hepdata` fields describe and which `otherRecords` lists, or, when INSPIRE links
 * more records than one lookup returns, the total and where to list them all.
 */
function multiRecordNotice(paper: PaperDossierOutput, recordCount: number): string | undefined {
  const others = paper.hepdata.otherRecords ?? [];
  const shown = 1 + others.length;
  if (paper.hepdata.status !== 'available' || Math.max(shown, recordCount) === 1) return;
  const primary = hepdataLabel(paper.hepdata);
  if (recordCount <= shown) {
    const listed = new Intl.ListFormat('en', { type: 'conjunction' }).format(
      others.map(hepdataLabel),
    );
    return `INSPIRE links ${shown} HEPData records to this paper: hepdata describes ${primary}, the lowest record number, and hepdata.otherRecords lists ${listed}.`;
  }
  return `INSPIRE links ${recordCount} HEPData records to this paper and ${shown} ${shown === 1 ? 'is' : 'are'} shown: hepdata describes ${primary}, the lowest record number shown${others.length > 0 ? `, and hepdata.otherRecords lists the other ${others.length}` : ''}; call cern_inspire_search_hepdata with query "literature.control_number:${paper.recid}" to list all ${recordCount}.`;
}

/** Markdown for one dossier. */
function renderPaperDossier(paper: PaperDossierOutput): string {
  const lines = [`## ${inline(paper.title) || '(untitled)'}`];
  const resolvedFrom = paper.mergedFrom
    ? `${paper.resolvedAs} ${identifier(paper.mergedFrom)}, which INSPIRE merged into this record`
    : paper.resolvedAs;
  lines.push(
    `**recid:** ${paper.recid} (resolved from ${resolvedFrom}) · **INSPIRE:** ${printUrl(paper.inspireUrl)}`,
  );
  const dates = [
    paper.date && `**Date:** ${inline(paper.date)}`,
    paper.preprintDate && `**Preprint date:** ${inline(paper.preprintDate)}`,
    paper.publicationDate && `**Publication date:** ${inline(paper.publicationDate)}`,
  ].filter(Boolean);
  if (dates.length > 0) lines.push(dates.join(' · '));
  lines.push(
    `**Citations:** ${paper.citationCount}${
      paper.citationCountWithoutSelf === undefined
        ? ''
        : ` (${paper.citationCountWithoutSelf} without self-citations)`
    }`,
  );

  const flags = [
    paper.documentTypes.length > 0 &&
      `**Document types:** ${paper.documentTypes.map(inline).join(', ')}`,
    paper.refereed !== undefined && `**Refereed:** ${yesNo(paper.refereed)}`,
    paper.citeable !== undefined && `**Citeable:** ${yesNo(paper.citeable)}`,
    paper.core !== undefined && `**Core:** ${yesNo(paper.core)}`,
    paper.numberOfPages !== undefined && `**Pages:** ${paper.numberOfPages}`,
  ].filter(Boolean);
  if (flags.length > 0) lines.push(flags.join(' · '));

  const ids = [
    paper.arxivId &&
      `**arXiv:** ${identifier(paper.arxivId)}${
        paper.arxivCategories.length > 0 ? ` (${paper.arxivCategories.map(inline).join(', ')})` : ''
      }`,
    paper.dois.length > 0 && `**DOIs:** ${paper.dois.map(identifier).join(', ')}`,
    paper.reportNumbers.length > 0 &&
      `**Report numbers:** ${paper.reportNumbers.map(identifier).join(', ')}`,
  ].filter(Boolean);
  if (ids.length > 0) lines.push(ids.join(' · '));
  if (paper.subjects.length > 0)
    lines.push(`**Subjects:** ${paper.subjects.map(inline).join(', ')}`);
  if (paper.collaborations.length > 0) {
    lines.push(`**Collaborations:** ${paper.collaborations.map(inline).join(', ')}`);
  }
  if (paper.experiments.length > 0) {
    const experiments = paper.experiments.map(
      (e) => `${inline(e.name)}${e.recid ? ` (experiment recid ${e.recid})` : ''}`,
    );
    lines.push(`**Experiments:** ${experiments.join(', ')}`);
  }
  if (paper.alternateTitles.length > 0) {
    lines.push(`**Alternate titles:** ${paper.alternateTitles.map(inline).join(' / ')}`);
  }

  if (paper.publications.length > 0) {
    lines.push('', '### Publication', ...paper.publications.map(renderPublication));
  }
  if (paper.thesis) lines.push('', ...renderThesis(paper.thesis));
  if (paper.abstract) {
    lines.push(
      '',
      `### Abstract${paper.abstractSource ? ` (source: ${inline(paper.abstractSource)})` : ''}`,
      quote(paper.abstract),
    );
  }

  lines.push(
    '',
    `### Contributors (${paper.authors.length} shown of ${paper.authorCount})`,
    `**Author offset:** ${paper.authorOffset}${paper.authors.length > 0 ? ` · **Positions:** ${paper.authorOffset + 1}–${paper.authorOffset + paper.authors.length}` : ''}`,
    ...(paper.nextAuthorOffset === undefined
      ? []
      : [`**Next author offset:** ${paper.nextAuthorOffset}`]),
    ...paper.authors.map(renderAuthor),
  );
  if (paper.supervisors) {
    lines.push(
      '',
      `### Supervisors (${paper.supervisors.length})`,
      ...paper.supervisors.map(renderAuthor),
    );
  }
  if (paper.keywords.length > 0) {
    lines.push('', `**Keywords:** ${paper.keywords.map(identifier).join('; ')}`);
  }
  if (paper.texkeys.length > 0) {
    lines.push('', `**Texkeys:** ${paper.texkeys.map(identifier).join(', ')}`);
  }
  if (paper.urls.length > 0) {
    lines.push(
      '',
      '### Links',
      ...paper.urls.map(
        (u) =>
          `- ${atLineStart(printUrl(u.url))}${u.description ? ` — ${inline(u.description)}` : ''}`,
      ),
    );
  }
  if (paper.documents.length > 0) {
    lines.push(
      '',
      '### Attached documents',
      ...paper.documents.map((document) => {
        const details = [
          document.filename && `filename: ${inline(document.filename)}`,
          document.description && `description: ${inline(document.description)}`,
          document.material && `material: ${inline(document.material)}`,
          document.fulltext !== undefined && `fulltext: ${yesNo(document.fulltext)}`,
        ].filter(Boolean);
        return `- [${inline(document.filename ?? document.url)}](<${printUrl(document.url).replaceAll('\\', '%5C')}>)${details.length > 0 ? ` — ${details.join(' · ')}` : ''}`;
      }),
    );
  }
  if (paper.licenses.length > 0) {
    lines.push(
      '',
      '### Licenses',
      ...paper.licenses.map((l) => {
        const details = [
          l.material && `for the ${inline(l.material)}`,
          l.imposing && `imposed by ${inline(l.imposing)}`,
        ].filter(Boolean);
        return `- ${atLineStart(printUrl(l.url))}${details.length > 0 ? ` (${details.join(' · ')})` : ''}`;
      }),
    );
  }

  lines.push('', ...renderHepdata(paper.hepdata));
  lines.push(
    '',
    '### Follow-up queries',
    `**Citing papers:** \`${paper.citingQuery}\` · **References:** \`${paper.referencesQuery}\` (pass to cern_inspire_search_literature)`,
  );
  return lines.join('\n');
}

export const getPaperTool = tool('cern_inspire_get_paper', {
  title: 'Get INSPIRE paper',
  description:
    "Fetch one paper's full INSPIRE-HEP record by recid, arXiv ID, or DOI: contributors and thesis supervisors with affiliations (names and institution recids when linked) and recorded roles, thesis degree details, public attached-document links and identifiers, abstract, publication references with conference and proceedings links, arXiv and DOI identifiers, keywords, subjects, citation counts, linked experiments, texkeys, and whether HEPData holds its numerical tables (record DOI, latest version, table count, hepdata.net link). Also returns ready-made literature queries for the papers citing it and for its references. Large collaboration papers can list thousands of authors; max_authors sets the page budget while authorCount gives the full number.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    paper: paperInput,
    max_authors: blankAsUnset(z.number().int().min(0).default(25)).describe(
      'Most contributors to list (nonnegative integer, default 25). Request a budget large enough for the complete list or use author_offset to page. Zero lists no contributors. The full count is in authorCount.',
    ),
    author_offset: blankAsUnset(z.number().int().min(0).default(0)).describe(
      'Zero-based starting position in the normalized contributor list (default 0). Use nextAuthorOffset from the previous page.',
    ),
  }),
  output: paperDossierSchema,
  enrichment: {
    truncated: z
      .boolean()
      .describe(
        'True when available contributors remain after this page, including a zero-budget page.',
      ),
    shown: z.number().describe('Number of contributors listed.'),
    cap: z.number().describe('The max_authors budget applied, including when fewer are available.'),
    notice: z
      .string()
      .optional()
      .describe(
        'Guidance when the recid asked for was merged into this record, the contributor page has more entries or is past the end, HEPData availability could not be checked, or the paper has more than one HEPData record.',
      ),
  },
  errors: [
    {
      reason: 'paper_not_found',
      code: JsonRpcErrorCode.NotFound,
      when: 'The recid, arXiv ID, or DOI matches no INSPIRE literature record.',
      recovery:
        'Find the record with cern_inspire_search_literature using title words, an author, or the arXiv number, then call cern_inspire_get_paper with its recid.',
      severity: 'notice',
    },
    {
      reason: 'inspire_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      when: 'INSPIRE returned 429 after the pacer and retries.',
      recovery:
        'Wait the retry-after seconds this error states (at least 5), then retry this call; INSPIRE allows 15 requests per 5 seconds from one address.',
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'pacer_shed',
      code: JsonRpcErrorCode.RateLimited,
      when: "The server's outbound INSPIRE queue could not start the request within the call's remaining budget.",
      recovery:
        "This server's INSPIRE request queue is saturated; wait the seconds in this error's retryAfter field (about 5 when it is not shown), then retry this call with fewer cern_inspire calls running in parallel.",
      retryable: true,
      thrownBy: 'service',
    },
    {
      reason: 'upstream_unreadable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      when: 'The INSPIRE body exceeded the byte ceiling, was HTML where JSON was expected, or was invalid JSON.',
      recovery:
        'Retry this call in a few seconds; if it fails again, read the paper\'s summary record with cern_inspire_search_literature (query "recid:N", "arxiv:ID", or "doi:DOI").',
      thrownBy: 'service',
    },
  ],

  async handler(input, ctx) {
    const cap = input.max_authors;
    ctx.enrich({ truncated: false, shown: 0, cap });

    const inspire = getInspireService();
    const lookup = await inspire.getPaper(input.paper, cap, inspire.beginCall(ctx), {
      authorOffset: input.author_offset,
    });
    if (!lookup) {
      const record = hepdataRecordNumber(input.paper);
      if (record) {
        throw ctx.fail(
          'paper_not_found',
          `No INSPIRE literature record carries "${errorText(input.paper)}", a DOI of HEPData record ${record}, which names the data rather than a paper.`,
          {
            paper: input.paper,
            recovery: { hint: `To reach its paper, ${hepdataRecordRoute(record)}.` },
          },
        );
      }
      throw ctx.fail(
        'paper_not_found',
        `No INSPIRE literature record matches "${errorText(input.paper)}".`,
        { paper: input.paper },
      );
    }
    const { paper, authorsInRecord, hepdataRecordCount = 0 } = lookup;
    const shown = paper.authors.length;
    ctx.enrich({ shown });

    const notices: string[] = [];
    if (paper.mergedFrom) {
      notices.push(
        `INSPIRE merged recid ${identifier(paper.mergedFrom)} into recid ${paper.recid} and redirects the old recid here; cite and query this paper as recid:${paper.recid}.`,
      );
    }
    const capped = input.author_offset + shown < authorsInRecord;
    if (capped) {
      notices.push(
        cap === 0
          ? `No contributors listed at author_offset ${input.author_offset}; request a positive max_authors budget to read the available contributors.`
          : `Showing positions ${input.author_offset + 1}–${input.author_offset + shown} of ${authorsInRecord} available contributors; call cern_inspire_get_paper with paper "${paper.recid}", author_offset ${paper.nextAuthorOffset} and max_authors ${cap} to continue. You may also raise max_authors.`,
      );
    } else if (input.author_offset > 0 && shown === 0) {
      notices.push(
        `Contributor list exhausted at author_offset ${input.author_offset}; ${authorsInRecord} contributors are available in this record.`,
      );
    }
    if (paper.hepdata.status === 'lookup_failed') {
      notices.push(
        `HEPData availability could not be checked; retry cern_inspire_get_paper, or call cern_inspire_search_hepdata with query "literature.control_number:${paper.recid}".`,
      );
    }
    const records = multiRecordNotice(paper, hepdataRecordCount);
    if (records) notices.push(records);
    if (capped) {
      ctx.enrich.truncated({ shown, cap, guidance: notices.join(' ') });
    } else if (notices.length > 0) {
      ctx.enrich.notice(notices.join(' '));
    }
    return paper;
  },

  format: (paper) => [{ type: 'text', text: renderPaperDossier(paper) }],
});
