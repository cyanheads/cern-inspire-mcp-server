/**
 * @fileoverview Raw INSPIRE records → the normalized domain shapes the tools
 * return. Absent upstream fields stay absent (conditional spreads), never filled
 * with invented values. Titles and abstracts are converted from publisher markup
 * to text (`markupToText`) before snippets are cut and titles de-duplicated;
 * printed affiliation fallbacks exclude embedded email addresses.
 * @module services/inspire/normalize
 */

import { serviceUnavailable } from '@cyanheads/mcp-ts-core/errors';
import { isRecid } from './identifiers.js';
import { containsMarkup, markupToText } from './markup-to-text.js';
import type {
  AuthorPosition,
  AuthorProfile,
  BreakdownCount,
  BreakdownYear,
  CitationBucket,
  CitationEntry,
  CitationExportFormat,
  CitationSummary,
  CitationTotals,
  CitationYear,
  ExperimentRecord,
  HepdataAvailability,
  HepdataRecord,
  InstitutionRecord,
  LiteratureBreakdown,
  LiteratureHit,
  PaperAuthor,
  PaperDossier,
  PaperLookup,
  PaperPublication,
  PaperReference,
  PaperThesis,
  RawAuthorMetadata,
  RawCitationBucketSet,
  RawCitationSummaryResponse,
  RawCitationsByYearResponse,
  RawDataDoi,
  RawDataMetadata,
  RawExperimentMetadata,
  RawFacetBucket,
  RawHit,
  RawId,
  RawInstitutionMetadata,
  RawLiteratureAuthor,
  RawLiteratureBreakdownResponse,
  RawLiteratureDoi,
  RawLiteratureMetadata,
  RawPublicationInfo,
  RawRef,
  RawReferenceItem,
  RawSearchEnvelope,
  RawThesisInfo,
  RawUrl,
  RawValue,
} from './types.js';
import { CITATION_BUCKET_KEYS } from './vocabulary.js';

const INSPIRE_WEB = 'https://inspirehep.net';
const HEPDATA_WEB = 'https://www.hepdata.net';
const SNIPPET_CHARS = 300;
const INSTITUTION_REF = /^https:\/\/inspirehep\.net\/(?:api\/)?institutions\/(\d{1,10})\/?$/;
const LITERATURE_REF = /^https:\/\/inspirehep\.net\/(?:api\/)?literature\/(\d{1,10})\/?$/;

const CORRECTION_MATERIALS = new Set([
  'erratum',
  'addendum',
  'editorial note',
  'additional material',
]);
const FALLBACK_MATERIALS = new Set(['erratum', 'addendum', 'editorial note']);

// ─── Primitive readers ──────────────────────────────────────────────────────

const str = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value : undefined;

const trimmed = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const num = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const bool = (value: unknown): boolean | undefined =>
  typeof value === 'boolean' ? value : undefined;

/** `{ [key]: value }` when the value is present, `{}` otherwise — for optional fields. */
const opt = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

const strings = (list: readonly unknown[] | undefined): string[] =>
  (list ?? []).flatMap((item) => {
    const value = str(item);
    return value === undefined ? [] : [value];
  });

/** Nonblank string entries, trimmed in source order. */
export const trimmedStrings = (list: readonly unknown[] | undefined): string[] =>
  (list ?? []).flatMap((item) => {
    const value = trimmed(item);
    return value === undefined ? [] : [value];
  });

const values = (list: readonly RawValue[] | undefined): string[] =>
  strings((list ?? []).map((item) => item.value));

const unique = (list: string[]): string[] => [...new Set(list)];

function optionalStrings(list: readonly unknown[] | undefined): string[] | undefined {
  const entries = strings(list);
  return entries.length ? entries : undefined;
}

/** The trailing record number of an INSPIRE `$ref` URL. */
const recidFromRef = (ref: RawRef | undefined): string | undefined =>
  ref?.$ref?.match(/\/(\d+)\/?$/)?.[1];

const idOf = (ids: readonly RawId[] | undefined, schema: string): string | undefined =>
  str(ids?.find((id) => id.schema === schema && str(id.value))?.value);

/** An INSPIRE record ID: 1 to 10 digits. */
const RECID = /^\d{1,10}$/;

/**
 * The first candidate that reads as an INSPIRE recid — a number or a string of
 * 1 to 10 digits — else `undefined`. A recid is printed in the output and spliced
 * into follow-up queries, so nothing else passes for one.
 */
export function readRecid(...candidates: unknown[]): string | undefined {
  for (const candidate of candidates) {
    const text = typeof candidate === 'number' ? String(candidate) : candidate;
    if (typeof text === 'string' && RECID.test(text)) return text;
  }
  return;
}

/** The recid of a record the output names: `control_number`, else the hit `id`; unreadable without one. */
export function recidOf(controlNumber: unknown, hitId: unknown): string {
  const recid = readRecid(controlNumber, hitId);
  if (recid === undefined) {
    throw serviceUnavailable('INSPIRE returned a record without a readable recid.', {
      reason: 'upstream_unreadable',
    });
  }
  return recid;
}

/** Recorded URLs with their descriptions, omitting entries without a URL. */
export const urls = (
  list: readonly RawUrl[] | undefined,
): { description?: string; url: string }[] =>
  (list ?? []).flatMap((entry) => {
    const url = str(entry.value);
    return url === undefined ? [] : [{ url, ...opt('description', str(entry.description)) }];
  });

/** Text cut to `SNIPPET_CHARS` characters at a word boundary, with whether it was cut. */
function snippet(text: string): { text: string; truncated: boolean } {
  if (text.length <= SNIPPET_CHARS) return { text, truncated: false };
  let cut = text.slice(0, SNIPPET_CHARS);
  const lastSpace = cut.search(/\s\S*$/);
  if (lastSpace > 0) cut = cut.slice(0, lastSpace);
  else if (isHighSurrogate(cut.charCodeAt(cut.length - 1))) cut = cut.slice(0, -1);
  return { text: cut.trimEnd(), truncated: true };
}

/** True for the first half of a UTF-16 surrogate pair (a cut there would split a character). */
function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** A title or abstract as text, or `undefined` when nothing but markup or whitespace is left. */
const textOf = (value: unknown): string | undefined =>
  typeof value === 'string' ? str(markupToText(value)) : undefined;

/**
 * The arXiv-sourced abstract when one exists, else the first, as text; an
 * abstract that is only markup gives way to the next, and one whose text still
 * holds markup after its one decode (CDS's entity-escaped HTML) gives way to any
 * clean one, but is kept when no other has text.
 */
function pickAbstract(
  abstracts: readonly { source?: string; value?: string }[] | undefined,
): { source?: string; value: string } | undefined {
  const list = abstracts ?? [];
  const ordered = [
    ...list.filter((a) => a.source === 'arXiv'),
    ...list.filter((a) => a.source !== 'arXiv'),
  ];
  let stillMarked: { source?: string; value: string } | undefined;
  for (const candidate of ordered) {
    const value = textOf(candidate.value);
    if (value === undefined) continue;
    const picked = { value, ...opt('source', str(candidate.source)) };
    if (!containsMarkup(value)) return picked;
    stillMarked ??= picked;
  }
  return stillMarked;
}

/** Readable titles in source order, excluding blank or markup-only values. */
export const titlesOf = (titles: readonly { title?: string }[] | undefined): string[] =>
  (titles ?? []).flatMap((t) => textOf(t.title) ?? []);

function pageRange(info: RawPublicationInfo): string | undefined {
  const start = str(info.page_start);
  const end = str(info.page_end);
  if (start && end) return `${start}-${end}`;
  return start;
}

/** `Journal Vol (Year) start-end` (or article ID), else the free-text pubinfo. */
function renderPublication(info: RawPublicationInfo): string | undefined {
  const journal = str(info.journal_title);
  if (!journal) return str(info.pubinfo_freetext);
  const year = num(info.year);
  return [
    journal,
    str(info.journal_volume),
    year === undefined ? undefined : `(${year})`,
    pageRange(info) ?? str(info.artid),
  ]
    .filter((part) => part !== undefined)
    .join(' ');
}

// ─── HEPData DOIs ───────────────────────────────────────────────────────────

interface HepdataDoiFacts {
  hepdataRecid?: string;
  latestVersion?: number;
  recordDoi?: string;
  tableCount?: number;
}

/**
 * Reads HEPData facts from a `data` record's DOIs: `material: 'data'` is the
 * record DOI (`10.17182/hepdata.<n>`), `'version'` DOIs end `.v<k>`, and the
 * table count is the `'part'` DOIs under the latest version (`….v<k>/t<j>`).
 */
function hepdataDoiFacts(dois: readonly RawDataDoi[] | undefined): HepdataDoiFacts {
  const list = dois ?? [];
  const recordDoi = str(list.find((d) => d.material === 'data' && str(d.value))?.value);
  let latest: { doi: string; version: number } | undefined;
  for (const doi of list) {
    const value = str(doi.value);
    const version = doi.material === 'version' ? value?.match(/\.v(\d+)$/)?.[1] : undefined;
    if (value && version && (!latest || Number(version) > latest.version)) {
      latest = { doi: value, version: Number(version) };
    }
  }
  const tableCount = latest
    ? list.filter((d) => d.material === 'part' && d.value?.startsWith(`${latest.doi}/`)).length
    : undefined;
  return {
    ...opt('recordDoi', recordDoi),
    ...opt('hepdataRecid', recordDoi?.match(/^10\.17182\/hepdata\.(\d+)$/i)?.[1]),
    ...opt('latestVersion', latest?.version),
    ...opt('tableCount', tableCount),
  };
}

/**
 * A record's hepdata.net page: HEPData's numbered route `/record/<n>` when the
 * record DOI names the number, which opens record n whatever INSPIRE ID HEPData
 * stores on it. Otherwise `/record/ins<paper recid>`, which HEPData resolves by
 * that stored ID — the recid the data was submitted under, which INSPIRE may
 * since have merged into another paper. Absent with neither.
 */
function hepdataRecordUrl(
  hepdataRecid: string | undefined,
  paperRecid: string | undefined,
): string | undefined {
  if (hepdataRecid !== undefined) return `${HEPDATA_WEB}/record/${hepdataRecid}`;
  return paperRecid === undefined ? undefined : `${HEPDATA_WEB}/record/ins${paperRecid}`;
}

// ─── Literature ─────────────────────────────────────────────────────────────

const isPrimaryMaterial = (material: string | undefined): boolean =>
  material === undefined || material.toLowerCase() === 'publication';

const isNonCorrectionMaterial = (material: string | undefined): boolean =>
  material === undefined || !CORRECTION_MATERIALS.has(material.toLowerCase());

const isFallbackMaterial = (material: string | undefined): boolean =>
  material !== undefined && FALLBACK_MATERIALS.has(material.toLowerCase());

interface RenderablePublication {
  material?: string;
  rendered: string;
}

function renderablePublications(
  list: readonly RawPublicationInfo[] | undefined,
): RenderablePublication[] {
  return (list ?? []).flatMap((info) => {
    const rendered = renderPublication(info);
    return rendered === undefined ? [] : [{ rendered, ...opt('material', trimmed(info.material)) }];
  });
}

/**
 * Primary publication for search rows over renderable `publication_info` entries:
 * first untagged or `'publication'`, else first outside `CORRECTION_MATERIALS`,
 * else first in `FALLBACK_MATERIALS`; never `'additional material'`.
 */
function pickSearchPublication(entries: readonly RenderablePublication[]): string | undefined {
  return (
    entries.find((e) => isPrimaryMaterial(e.material)) ??
    entries.find((e) => isNonCorrectionMaterial(e.material)) ??
    entries.find((e) => isFallbackMaterial(e.material))
  )?.rendered;
}

/**
 * Primary DOI for search rows: same first two tiers as `pickSearchPublication`;
 * when every DOI is in `CORRECTION_MATERIALS`, omit it if any renderable
 * `publication_info` entry is outside `CORRECTION_MATERIALS`, else pick the
 * first in `FALLBACK_MATERIALS`; never `'additional material'`.
 */
function pickSearchDoi(
  dois: readonly RawLiteratureDoi[] | undefined,
  publications: readonly RenderablePublication[],
): string | undefined {
  const entries = (dois ?? []).flatMap((entry) => {
    const value = str(entry.value);
    return value === undefined ? [] : [{ value, ...opt('material', trimmed(entry.material)) }];
  });
  const preferred =
    entries.find((e) => isPrimaryMaterial(e.material)) ??
    entries.find((e) => isNonCorrectionMaterial(e.material));
  if (preferred !== undefined) return preferred.value;
  if (publications.some((p) => isNonCorrectionMaterial(p.material))) return;
  return entries.find((e) => isFallbackMaterial(e.material))?.value;
}

function toDoiMaterials(
  dois: readonly RawLiteratureDoi[] | undefined,
): { doi: string; material: string }[] | undefined {
  const seen = new Set<string>();
  const result: { doi: string; material: string }[] = [];
  for (const entry of dois ?? []) {
    const doi = str(entry.value);
    const material = trimmed(entry.material);
    if (doi === undefined || material === undefined || material.toLowerCase() === 'publication') {
      continue;
    }
    const key = `${doi}\0${material}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ doi, material });
  }
  return result.length > 0 ? result : undefined;
}

export function toLiteratureHit(hit: RawHit<RawLiteratureMetadata>): LiteratureHit {
  const m = hit.metadata ?? {};
  const firstAuthorName = str(m.first_author?.full_name);
  const arxiv = m.arxiv_eprints?.find((e) => str(e.value));
  const abstract = pickAbstract(m.abstracts);
  const cut = abstract ? snippet(abstract.value) : undefined;
  const pubs = renderablePublications(m.publication_info);
  return {
    recid: recidOf(m.control_number, hit.id),
    title: titlesOf(m.titles)[0] ?? '',
    ...opt('languages', optionalStrings(m.languages)),
    subjects: unique(strings((m.inspire_categories ?? []).map((c) => c.term))),
    ...opt('refereed', bool(m.refereed)),
    ...(m.withdrawn === true ? { withdrawn: true as const } : {}),
    ...(firstAuthorName
      ? {
          firstAuthor: {
            name: firstAuthorName,
            ...opt('recid', readRecid(m.first_author?.recid)),
          },
        }
      : {}),
    ...opt('authorCount', num(m.author_count)),
    collaborations: values(m.collaborations),
    ...opt('date', str(m.earliest_date)),
    documentTypes: strings(m.document_type),
    citationCount: num(m.citation_count) ?? 0,
    ...opt('citationCountWithoutSelf', num(m.citation_count_without_self_citations)),
    ...opt('arxivId', str(arxiv?.value)),
    arxivCategories: strings(arxiv?.categories),
    ...opt('doi', pickSearchDoi(m.dois, pubs)),
    ...opt('publication', pickSearchPublication(pubs)),
    ...(cut ? { abstractSnippet: cut.text, abstractTruncated: cut.truncated } : {}),
  };
}

/** Printed addresses can include contacts even when no email field was requested. */
function printedAffiliation(value: string): string[] {
  if (!value.includes('@')) return [value];
  // Split at opening delimiters so Lab(contact) keeps Lab and the closing delimiter leaves with the contact.
  const parts = value.split(/([\s,;<([]+)/u);
  const kept: string[] = [];
  let separator = '';
  for (const [i, part] of parts.entries()) {
    if (i % 2) {
      separator = part;
    } else if (part && !part.includes('@') && !/^e-?mail:?$/i.test(part)) {
      if (kept.length) kept.push(separator);
      kept.push(part);
    }
  }
  const text = kept.join('');
  return /[\p{L}\p{N}]/u.test(text) ? [text] : [];
}

/** A contributor or thesis supervisor; unnamed entries are dropped. */
function toPaperAuthor(author: RawLiteratureAuthor): PaperAuthor[] {
  const name = str(author.full_name);
  if (name === undefined) return [];
  const affiliations = (author.affiliations ?? []).flatMap(({ value, record }) => {
    const name = str(value);
    const ref = str(record?.$ref);
    const recid = ref === undefined ? undefined : INSTITUTION_REF.exec(ref)?.[1];
    return name === undefined ? [] : [{ name, ...opt('recid', recid) }];
  });
  const printed = affiliations.length
    ? []
    : values(author.raw_affiliations).flatMap(printedAffiliation);
  return [
    {
      name,
      ...(author.inspire_roles === undefined ? {} : { roles: strings(author.inspire_roles) }),
      ...opt('recid', recidFromRef(author.record)),
      ...opt('bai', idOf(author.ids, 'INSPIRE BAI')),
      ...opt('orcid', idOf(author.ids, 'ORCID')),
      affiliations,
      ...opt('rawAffiliations', printed.length ? printed : undefined),
    },
  ];
}

function toPublication(info: RawPublicationInfo): PaperPublication[] {
  const publication: PaperPublication = {
    ...opt('journal', str(info.journal_title)),
    ...opt('volume', str(info.journal_volume)),
    ...opt('year', num(info.year)),
    ...opt('pages', pageRange(info)),
    ...opt('articleId', str(info.artid)),
    ...opt('freetext', str(info.pubinfo_freetext)),
    ...opt('cnum', str(info.cnum)),
    ...opt('conferenceRecid', recidFromRef(info.conference_record)),
    ...opt('parentRecid', recidFromRef(info.parent_record)),
  };
  if (Object.keys(publication).length === 0) return [];
  return [{ ...publication, ...opt('material', trimmed(info.material)) }];
}

/**
 * Thesis details from `thesis_info`, or `undefined` when it holds nothing
 * readable. INSPIRE can list one granting institution twice, unlinked and
 * linked, so a name-only entry is dropped when its name exactly matches one that
 * carries a recid; spelling variants and distinct institutions stay.
 */
function toThesis(info: RawThesisInfo | undefined): PaperThesis | undefined {
  const named = (info?.institutions ?? []).flatMap((institution) => {
    const name = str(institution.name);
    return name === undefined ? [] : [{ name, ...opt('recid', recidFromRef(institution.record)) }];
  });
  const linked = new Set(named.flatMap((i) => (i.recid === undefined ? [] : [i.name])));
  const institutions = named.filter((i) => i.recid !== undefined || !linked.has(i.name));
  const degreeType = str(info?.degree_type);
  const defenseDate = str(info?.defense_date);
  const date = str(info?.date);
  if (institutions.length === 0 && !degreeType && !defenseDate && !date) return;
  return {
    ...opt('degreeType', degreeType),
    institutions,
    ...opt('defenseDate', defenseDate),
    ...opt('date', date),
  };
}

/**
 * One reference entry from `references[]`. Only INSPIRE literature `$ref` links
 * produce `recid`, `title` runs through `markupToText`, and `publication_info`
 * is a single object rendered with `renderPublication`. Entries with no
 * substantive field beyond `label` (such as empty or label-only splitter
 * artifacts) are dropped.
 */
function toPaperReference(item: RawReferenceItem): PaperReference[] {
  const raw = item.reference;
  const ref = trimmed(item.record?.$ref);
  const recid = ref === undefined ? undefined : LITERATURE_REF.exec(ref)?.[1];
  const authors = trimmedStrings(raw?.authors?.map((a) => a.full_name));
  const reportNumbers = trimmedStrings(raw?.report_numbers);
  const misc = trimmedStrings(raw?.misc);
  const substantive: PaperReference = {
    ...opt('recid', recid),
    ...opt('title', textOf(raw?.title?.title)),
    ...opt('authors', authors.length > 0 ? authors : undefined),
    ...opt(
      'publication',
      raw?.publication_info ? renderPublication(raw.publication_info) : undefined,
    ),
    ...opt('doi', trimmedStrings(raw?.dois)[0]),
    ...opt('arxivId', trimmed(raw?.arxiv_eprint)),
    ...opt('url', trimmedStrings(raw?.urls?.map((u) => u.value))[0]),
    ...opt('isbn', trimmed(raw?.isbn)),
    ...opt('reportNumbers', reportNumbers.length > 0 ? reportNumbers : undefined),
    ...opt('text', misc.length > 0 ? misc.join(' ') : undefined),
  };
  if (Object.keys(substantive).length === 0) return [];
  return [{ ...opt('label', trimmed(raw?.label)), ...substantive }];
}

function toReferencePage(
  rawReferences: readonly RawReferenceItem[] | undefined,
  maxReferences: number,
  referenceOffset: number,
) {
  const allReferences = (rawReferences ?? []).flatMap(toPaperReference);
  const referenceCount = allReferences.length;
  const linkedReferenceCount = allReferences.filter((r) => r.recid !== undefined).length;
  const references = allReferences.slice(referenceOffset, referenceOffset + maxReferences);
  const nextReferenceOffset = referenceOffset + references.length;
  return {
    referenceCount,
    linkedReferenceCount,
    referenceOffset,
    ...(references.length > 0 && nextReferenceOffset < referenceCount
      ? { nextReferenceOffset }
      : {}),
    references,
  };
}

/**
 * The `get_paper` dossier, its normalized author list paged from `authorOffset`
 * with at most `maxAuthors` entries, and (only when `maxReferences > 0`) its
 * normalized reference list paged from `referenceOffset` with at most
 * `maxReferences` entries; `resolution`
 * names the identifier form the paper input took and, after a merged recid's
 * redirect, the recid asked for. Thesis supervisors are listed whole, outside
 * the author paging: INSPIRE's search API keeps them out of `authors`.
 */
export function toPaperLookup(
  m: RawLiteratureMetadata,
  hitId: string | undefined,
  resolution: Pick<PaperDossier, 'mergedFrom' | 'resolvedAs'>,
  hepdata: HepdataAvailability,
  maxAuthors: number,
  authorOffset = 0,
  maxReferences = 0,
  referenceOffset = 0,
): PaperLookup {
  const recid = recidOf(m.control_number, hitId);
  const [title = '', ...otherTitles] = titlesOf(m.titles);
  const translations = (m.title_translations ?? []).flatMap((entry) => {
    const title = textOf(entry.title);
    return title ? [{ title, ...opt('language', str(entry.language)) }] : [];
  });
  const abstract = pickAbstract(m.abstracts);
  const arxiv = m.arxiv_eprints?.find((e) => str(e.value));
  const authors = (m.authors ?? []).flatMap(toPaperAuthor);
  const page = authors.slice(authorOffset, authorOffset + maxAuthors);
  const nextOffset = authorOffset + page.length;
  const supervisors = (m.supervisors ?? []).flatMap(toPaperAuthor);
  const referenceFields =
    maxReferences > 0 ? toReferencePage(m.references, maxReferences, referenceOffset) : {};
  return {
    authorsInRecord: authors.length,
    paper: {
      recid,
      ...opt('mergedFrom', resolution.mergedFrom),
      resolvedAs: resolution.resolvedAs,
      ...(m.withdrawn === true ? { withdrawn: true as const } : {}),
      title,
      alternateTitles: unique(otherTitles.filter((t) => t !== title)),
      ...opt('languages', optionalStrings(m.languages)),
      ...opt('titleTranslations', translations.length ? translations : undefined),
      ...(abstract ? { abstract: abstract.value, ...opt('abstractSource', abstract.source) } : {}),
      authorCount: num(m.author_count) ?? authors.length,
      authorOffset,
      ...(page.length > 0 && nextOffset < authors.length ? { nextAuthorOffset: nextOffset } : {}),
      authors: page,
      ...opt('supervisors', supervisors.length > 0 ? supervisors : undefined),
      ...referenceFields,
      documents: (m.documents ?? []).flatMap((document) => {
        const url = str(document.url);
        return document.hidden === true || url === undefined
          ? []
          : [
              {
                url,
                ...opt('filename', str(document.filename)),
                ...opt('description', str(document.description)),
                ...opt('material', str(document.material)),
                ...opt('fulltext', bool(document.fulltext)),
              },
            ];
      }),
      collaborations: values(m.collaborations),
      experiments: (m.accelerator_experiments ?? []).flatMap((e) => {
        const name = str(e.legacy_name);
        return name === undefined ? [] : [{ name, ...opt('recid', recidFromRef(e.record)) }];
      }),
      ...opt('date', str(m.earliest_date)),
      ...opt('preprintDate', str(m.preprint_date)),
      ...opt('publicationDate', str(m.imprints?.[0]?.date)),
      publications: (m.publication_info ?? []).flatMap(toPublication),
      ...opt('thesis', toThesis(m.thesis_info)),
      ...opt('arxivId', str(arxiv?.value)),
      arxivCategories: strings(arxiv?.categories),
      dois: unique(values(m.dois)),
      ...opt('doiMaterials', toDoiMaterials(m.dois)),
      reportNumbers: values(m.report_numbers),
      keywords: unique(values(m.keywords)),
      subjects: strings((m.inspire_categories ?? []).map((c) => c.term)),
      documentTypes: strings(m.document_type),
      ...opt('refereed', bool(m.refereed)),
      ...opt('citeable', bool(m.citeable)),
      ...opt('core', bool(m.core)),
      ...opt('numberOfPages', num(m.number_of_pages)),
      citationCount: num(m.citation_count) ?? 0,
      ...opt('citationCountWithoutSelf', num(m.citation_count_without_self_citations)),
      texkeys: strings(m.texkeys),
      notes: (m.public_notes ?? []).flatMap((note) => {
        const text = str(note.value);
        return note.hidden === true || text === undefined
          ? []
          : [{ text, ...opt('source', str(note.source)) }];
      }),
      relatedRecords: (m.related_records ?? []).flatMap((related) => {
        const ref = str(related.record?.$ref);
        const relatedRecid = ref === undefined ? undefined : LITERATURE_REF.exec(ref)?.[1];
        return relatedRecid === undefined
          ? []
          : [{ recid: relatedRecid, ...opt('relation', str(related.relation)) }];
      }),
      urls: urls(m.urls),
      licenses: (m.license ?? []).flatMap((l) => {
        const url = str(l.url);
        return url === undefined
          ? []
          : [{ url, ...opt('material', str(l.material)), ...opt('imposing', str(l.imposing)) }];
      }),
      inspireUrl: `${INSPIRE_WEB}/literature/${recid}`,
      citingQuery: `refersto:recid:${recid}`,
      referencesQuery: `citedby:recid:${recid}`,
      hepdata,
    },
  };
}

/**
 * HEPData availability for a paper from its `data`-collection lookup. Nothing in
 * INSPIRE's data records marks one record as the paper's own, so the record facts
 * describe the lowest HEPData record number on the page, and `otherRecords` lists
 * the rest in ascending order (records whose DOI names no number last, in
 * INSPIRE's order); it is absent when the page holds one record.
 */
export function toHepdataAvailability(
  envelope: RawSearchEnvelope<RawDataMetadata>,
  paperRecid: string,
): HepdataAvailability {
  if (envelope.hits.total === 0 || envelope.hits.hits.length === 0) return { status: 'none' };
  const [first, ...others] = envelope.hits.hits
    .map((hit) => {
      const { hepdataRecid, ...facts } = hepdataDoiFacts(hit.metadata?.dois);
      return {
        number: hepdataRecid === undefined ? Number.POSITIVE_INFINITY : Number(hepdataRecid),
        facts: {
          ...opt('inspireDataRecid', readRecid(hit.metadata?.control_number, hit.id)),
          ...facts,
          ...opt('hepdataUrl', hepdataRecordUrl(hepdataRecid, paperRecid)),
        },
      };
    })
    .sort((a, b) => (a.number === b.number ? 0 : a.number - b.number))
    .map((record) => record.facts);
  return {
    status: 'available',
    ...first,
    ...opt('otherRecords', others.length > 0 ? others : undefined),
  };
}

// ─── Citation export ────────────────────────────────────────────────────────

/**
 * Splits an INSPIRE export body into entries. BibTeX entries start with a line
 * beginning `@` (fields are indented); LaTeX entries start with `%\cite{`. Text
 * before the first entry start is dropped; each entry is kept verbatim, trimmed.
 */
export function splitCitationEntries(text: string, format: CitationExportFormat): CitationEntry[] {
  const isStart = format === 'bibtex' ? /^@/ : /^%\\cite\{/;
  const keyOf = format === 'bibtex' ? /^@\w+\{\s*([^,\s]+)\s*,/ : /^%\\cite\{([^}]+)\}/;
  const blocks: string[][] = [];
  for (const line of text.split(/\r?\n/)) {
    if (isStart.test(line)) blocks.push([line]);
    else blocks.at(-1)?.push(line);
  }
  return blocks.map((lines) => {
    const entry = lines.join('\n').trim();
    return { texkey: entry.match(keyOf)?.[1] ?? '', text: entry };
  });
}

// ─── Authors ────────────────────────────────────────────────────────────────

const PRIMARY_ID_SCHEMAS = new Set(['INSPIRE BAI', 'ORCID', 'INSPIRE ID']);

const experimentRecid = (record: RawRef | undefined): string | undefined =>
  str(record?.$ref)?.match(
    /^https:\/\/inspirehep\.net\/(?:api\/)?experiments\/(\d{1,10})\/?$/,
  )?.[1];

export function toAuthorProfile(hit: RawHit<RawAuthorMetadata>): AuthorProfile {
  const m = hit.metadata ?? {};
  const recid = recidOf(m.control_number, hit.id);
  const current: AuthorPosition[] = [];
  const past: AuthorPosition[] = [];
  for (const position of m.positions ?? []) {
    const institution = str(position.institution);
    if (institution === undefined) continue;
    (position.current === true ? current : past).push({
      institution,
      ...opt('rank', str(position.rank)),
      ...opt('startDate', str(position.start_date)),
      ...opt('endDate', str(position.end_date)),
      ...opt('institutionRecid', recidFromRef(position.record)),
    });
  }
  return {
    recid,
    name: str(m.name?.value) ?? '',
    ...opt('preferredName', str(m.name?.preferred_name)),
    ...opt('nativeNames', optionalStrings(m.name?.native_names)),
    ...opt('nameVariants', optionalStrings(m.name?.name_variants)),
    ...opt('bai', idOf(m.ids, 'INSPIRE BAI')),
    ...opt('orcid', idOf(m.ids, 'ORCID')),
    ...opt('inspireId', idOf(m.ids, 'INSPIRE ID')),
    otherIds: (m.ids ?? []).flatMap((id) => {
      const schema = str(id.schema);
      const value = str(id.value);
      return schema && value && !PRIMARY_ID_SCHEMAS.has(schema) ? [{ schema, value }] : [];
    }),
    ...opt('status', str(m.status)),
    ...opt('stub', bool(m.stub)),
    currentPositions: current,
    pastPositions: past,
    experiments: (m.project_membership ?? []).flatMap((membership) => {
      const name = str(membership?.name);
      if (!name || membership.hidden === true) return [];
      return [
        {
          name,
          ...opt('recid', experimentRecid(membership.record)),
          ...opt('current', bool(membership.current)),
          ...opt('startDate', str(membership.start_date)),
          ...opt('endDate', str(membership.end_date)),
        },
      ];
    }),
    arxivCategories: strings(m.arxiv_categories),
    advisors: (m.advisors ?? []).flatMap((a) => {
      const name = str(a.name);
      return name === undefined
        ? []
        : [
            {
              name,
              ...opt('degreeType', str(a.degree_type)),
              ...opt('recid', recidFromRef(a.record)),
            },
          ];
    }),
    urls: urls(m.urls),
    awards: (m.awards ?? []).flatMap((a) => {
      const name = str(a.name);
      return name === undefined ? [] : [{ name, ...opt('year', num(a.year)) }];
    }),
    literatureQuery: `authors.recid:${recid}`,
  };
}

// ─── Citation summary ───────────────────────────────────────────────────────

function toTotals(set: RawCitationBucketSet | undefined): CitationTotals {
  return {
    papers: num(set?.doc_count) ?? 0,
    citations: Math.round(num(set?.citations_count?.value) ?? 0),
    ...opt('averageCitations', num(set?.average_citations?.value)),
  };
}

function toBuckets(set: RawCitationBucketSet | undefined): CitationBucket[] {
  return (set?.citation_buckets?.buckets ?? []).flatMap((bucket) => {
    const range = bucket.key === undefined ? undefined : CITATION_BUCKET_KEYS.get(bucket.key);
    return range === undefined ? [] : [{ range, papers: num(bucket.doc_count) ?? 0 }];
  });
}

export function toCitationSummary(body: RawCitationSummaryResponse): CitationSummary {
  const summary = body.aggregations.citation_summary;
  const all = summary.citations?.buckets?.all;
  const published = summary.citations?.buckets?.published;
  return {
    matchedRecords: num(body.hits?.total?.value) ?? 0,
    citeablePapers: num(summary.doc_count) ?? 0,
    hIndex: {
      all: num(summary['h-index']?.value?.all) ?? 0,
      published: num(summary['h-index']?.value?.published) ?? 0,
    },
    all: toTotals(all),
    published: toTotals(published),
    buckets: { all: toBuckets(all), published: toBuckets(published) },
  };
}

/**
 * The `citations_by_year` map as rows in ascending year order. A key that is not
 * a four-digit year or a count that is not a number is dropped, and a year
 * INSPIRE leaves out stays absent: no zero row is added.
 */
export function toCitationsByYear(body: RawCitationsByYearResponse): CitationYear[] {
  return Object.entries(body.aggregations.citations_by_year.value)
    .flatMap(([key, value]) => {
      const citations = num(value);
      return /^\d{4}$/.test(key) && citations !== undefined
        ? [{ year: Number(key), citations }]
        : [];
    })
    .sort((a, b) => a.year - b.year);
}

// ─── Experiments ────────────────────────────────────────────────────────────

/** INSPIRE's `date_completed` sentinel for an experiment still running. */
const ONGOING_SENTINEL = '9999';

/**
 * True for the running sentinel, false for a real completion date, and
 * `undefined` when INSPIRE records no completion date: many active experiments
 * carry none, so the status is unknown and is never inferred from other dates.
 */
const ongoingFrom = (completed: string | undefined): boolean | undefined =>
  completed === undefined ? undefined : completed === ONGOING_SENTINEL;

/**
 * The literature query for an experiment's papers: its legacy name as a quoted
 * clause. Absent without a legacy name, or when the name holds a `"` or `\`,
 * which would end or escape the quotes and select other papers.
 */
const experimentLiteratureQuery = (legacyName: string): string | undefined =>
  legacyName === '' || /["\\]/.test(legacyName)
    ? undefined
    : `accelerator_experiments.legacy_name:"${legacyName}"`;

export function toExperimentRecord(hit: RawHit<RawExperimentMetadata>): ExperimentRecord {
  const m = hit.metadata ?? {};
  const legacyName = str(m.legacy_name) ?? '';
  const completed = str(m.date_completed);
  const collaboration = str(m.collaboration?.value);
  return {
    recid: recidOf(m.control_number, hit.id),
    legacyName,
    ...opt('name', str(m.experiment?.value)),
    ...opt('shortName', str(m.experiment?.short_name)),
    ...opt('longName', str(m.long_name)),
    ...opt('accelerator', str(m.accelerator?.value)),
    institutions: (m.institutions ?? []).flatMap((i) => {
      const name = str(i.value);
      return name === undefined ? [] : [{ name, ...opt('recid', recidFromRef(i.record)) }];
    }),
    ...(collaboration
      ? {
          collaboration: {
            name: collaboration,
            subgroups: strings(m.collaboration?.subgroup_names),
          },
        }
      : {}),
    classification: strings(m.inspire_classification),
    projectTypes: strings(m.project_type),
    ...opt('dateProposed', str(m.date_proposed)),
    ...opt('dateApproved', str(m.date_approved)),
    ...opt('dateStarted', str(m.date_started)),
    ...opt('dateCompleted', completed === ONGOING_SENTINEL ? undefined : completed),
    ...opt('ongoing', ongoingFrom(completed)),
    ...opt('numberOfPapers', num(m.number_of_papers)),
    ...opt('description', str(m.description)),
    urls: urls(m.urls),
    nameVariants: strings(m.name_variants),
    relatedRecords: (m.related_records ?? []).flatMap((related) => {
      const recid = experimentRecid(related?.record);
      return recid === undefined ? [] : [{ recid, ...opt('relation', str(related.relation)) }];
    }),
    ...opt('core', bool(m.core)),
    ...opt('literatureQuery', experimentLiteratureQuery(legacyName)),
  };
}

// ─── Institutions ───────────────────────────────────────────────────────────

/**
 * An institution record. A hierarchy level with neither a name nor an acronym
 * is dropped, and so is a related record whose `$ref` (`…/api/institutions/N`
 * or `…/institutions/N`) carries no recid; cities and country codes are
 * gathered across every address.
 */
export function toInstitutionRecord(hit: RawHit<RawInstitutionMetadata>): InstitutionRecord {
  const m = hit.metadata ?? {};
  const recid = recidOf(m.control_number, hit.id);
  const addresses = m.addresses ?? [];
  return {
    recid,
    ...opt('legacyIcn', str(m.legacy_ICN)),
    hierarchy: (m.institution_hierarchy ?? []).flatMap((level) => {
      const name = str(level.name);
      const acronym = str(level.acronym);
      return name === undefined && acronym === undefined
        ? []
        : [{ ...opt('name', name), ...opt('acronym', acronym) }];
    }),
    institutionTypes: strings(m.institution_type),
    cities: unique(addresses.flatMap((address) => strings(address.cities))),
    countryCodes: unique(strings(addresses.map((address) => address.country_code))),
    ...opt('numberOfPapers', num(m.number_of_papers)),
    relatedRecords: (m.related_records ?? []).flatMap((related) => {
      const relatedRecid = recidFromRef(related.record);
      return relatedRecid === undefined
        ? []
        : [{ recid: relatedRecid, ...opt('relation', str(related.relation)) }];
    }),
    ...opt('inactive', bool(m.inactive)),
    literatureQuery: `affid:${recid}`,
  };
}

// ─── HEPData records (INSPIRE `data` collection) ────────────────────────────

export function toHepdataRecord(hit: RawHit<RawDataMetadata>): HepdataRecord {
  const m = hit.metadata ?? {};
  const paperRecids = (m.literature ?? []).flatMap((l) => {
    const recid = readRecid(l.control_number);
    return recid === undefined ? [] : [recid];
  });
  const abstract = values(m.abstracts)
    .map(textOf)
    .find((text) => text !== undefined);
  const cut = abstract === undefined ? undefined : snippet(abstract);
  const facts = hepdataDoiFacts(m.dois);
  return {
    inspireDataRecid: recidOf(m.control_number, hit.id),
    title: titlesOf(m.titles)[0] ?? '',
    paperRecids,
    collaborations: values(m.collaborations),
    experiments: strings((m.accelerator_experiments ?? []).map((e) => e.legacy_name)),
    keywords: values(m.keywords),
    ...(cut ? { abstractSnippet: cut.text, abstractTruncated: cut.truncated } : {}),
    ...facts,
    ...opt('hepdataUrl', hepdataRecordUrl(facts.hepdataRecid, paperRecids[0])),
    ...opt('created', str(m.creation_date)),
    ...opt('citationCount', num(m.citation_count)),
  };
}

// ─── Literature breakdown facets ────────────────────────────────────────────

function toBreakdownCounts(buckets: readonly RawFacetBucket[] | undefined): BreakdownCount[] {
  return (buckets ?? []).flatMap((bucket) => {
    const value = str(bucket.key);
    const papers = num(bucket.doc_count);
    return value === undefined || papers === undefined ? [] : [{ value, papers }];
  });
}

function positiveCount(value: number | undefined): number | undefined {
  return value !== undefined && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

/** Author keys join recid and display name at the first underscore. */
function topAuthors(
  buckets: readonly RawFacetBucket[] | undefined,
): LiteratureBreakdown['authors'] {
  const authors = [];
  for (const bucket of buckets ?? []) {
    const key = str(bucket?.key);
    const papers = positiveCount(bucket?.doc_count);
    if (!key || papers === undefined) continue;
    const separator = key.indexOf('_');
    if (separator < 1) continue;
    const recid = key.slice(0, separator);
    const name = trimmed(key.slice(separator + 1));
    if (!isRecid(recid) || !name) continue;
    authors.push({ recid, name, papers });
    if (authors.length === 20) break;
  }
  return authors.length ? authors : undefined;
}

/** Preserve terms in INSPIRE order. Parse years from key_as_string, never epoch-ms key. */
export function toLiteratureBreakdown(body: RawLiteratureBreakdownResponse): LiteratureBreakdown {
  const agg = body.aggregations;
  const authors = topAuthors(agg.author?.buckets);
  const bound = positiveCount(agg.author?.doc_count_error_upper_bound);
  const years: BreakdownYear[] = (agg.earliest_date?.buckets ?? [])
    .flatMap((bucket) => {
      const yearText = str(bucket.key_as_string);
      const papers = num(bucket.doc_count);
      return yearText !== undefined && /^\d{4}$/.test(yearText) && papers !== undefined
        ? [{ year: Number(yearText), papers }]
        : [];
    })
    .sort((a, b) => a.year - b.year);

  return {
    totalPapers: num(body.hits.total.value) ?? 0,
    documentTypes: toBreakdownCounts(agg.doc_type?.buckets),
    subjects: toBreakdownCounts(agg.subject?.buckets),
    years,
    collaborations: toBreakdownCounts(agg.collaboration?.buckets),
    ...opt(
      'collaborationsMaxUndercount',
      positiveCount(agg.collaboration?.doc_count_error_upper_bound),
    ),
    arxivCategories: toBreakdownCounts(agg.arxiv_categories?.buckets),
    ...opt(
      'arxivCategoriesMaxUndercount',
      positiveCount(agg.arxiv_categories?.doc_count_error_upper_bound),
    ),
    ...(authors && (bound === undefined || authors.some((a) => a.papers > bound))
      ? { authors }
      : {}),
    ...opt('authorsMaxUndercount', bound),
  };
}
