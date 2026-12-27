/**
 * @fileoverview INSPIRE types: the raw upstream shapes the service reads (every
 * field optional — INSPIRE omits what a record lacks), and the normalized domain
 * shapes the service returns to the tools, named as the tool outputs name them.
 * @module services/inspire/types
 */

import type { AuthorMatch, PaperIdKind, PreparedEntityQuery } from './identifiers.js';
import type { CitationBucketRange, DocumentType, Subject } from './vocabulary.js';

// ─── Raw upstream shapes ────────────────────────────────────────────────────

/** A JSON reference to another INSPIRE record (`{ $ref: 'https://…/api/<collection>/<n>' }`). */
export interface RawRef {
  $ref?: string;
}

/** The envelope every INSPIRE search endpoint returns. */
export interface RawSearchEnvelope<M> {
  hits: { hits: RawHit<M>[]; total: number };
  links?: { next?: string };
}

export interface RawHit<M> {
  id?: string;
  metadata?: M;
}

export interface RawValue {
  value?: string;
}

export interface RawId {
  schema?: string;
  value?: string;
}

export interface RawUrl {
  description?: string;
  value?: string;
}

export interface RawPublicationInfo {
  artid?: string;
  /** Conference number (`C22-07-06.1`) of the conference the contribution belongs to. */
  cnum?: string;
  conference_record?: RawRef;
  journal_title?: string;
  journal_volume?: string;
  material?: string;
  page_end?: string;
  page_start?: string;
  /** The record the contribution appears in: a proceedings volume or a book. */
  parent_record?: RawRef;
  pubinfo_freetext?: string;
  year?: number;
}

export interface RawLiteratureDoi {
  material?: string;
  value?: string;
}

/** A contributor in `authors`, or a thesis supervisor in `supervisors` (the same shape). */
export interface RawLiteratureAuthor {
  affiliations?: (RawValue & { record?: RawRef })[];
  full_name?: string;
  ids?: RawId[];
  inspire_roles?: string[];
  raw_affiliations?: RawValue[];
  record?: RawRef;
}

export interface RawThesisInfo {
  date?: string;
  defense_date?: string;
  degree_type?: string;
  institutions?: { name?: string; record?: RawRef }[];
}

export interface RawReferenceItem {
  record?: RawRef;
  reference?: {
    arxiv_eprint?: string;
    authors?: { full_name?: string }[];
    dois?: string[];
    isbn?: string;
    label?: string;
    misc?: string[];
    publication_info?: RawPublicationInfo;
    report_numbers?: string[];
    title?: { title?: string };
    urls?: { value?: string }[];
  };
}

export interface RawLiteratureMetadata {
  abstracts?: { source?: string; value?: string }[];
  accelerator_experiments?: { legacy_name?: string; record?: RawRef }[];
  arxiv_eprints?: { categories?: string[]; value?: string }[];
  author_count?: number;
  authors?: RawLiteratureAuthor[];
  citation_count?: number;
  citation_count_without_self_citations?: number;
  citeable?: boolean;
  collaborations?: RawValue[];
  control_number?: number;
  core?: boolean;
  document_type?: string[];
  documents?: {
    url?: string;
    filename?: string;
    description?: string;
    material?: string;
    fulltext?: boolean;
    hidden?: boolean;
  }[];
  dois?: RawLiteratureDoi[];
  earliest_date?: string;
  first_author?: { full_name?: string; recid?: number };
  imprints?: { date?: string }[];
  inspire_categories?: { term?: string }[];
  keywords?: RawValue[];
  languages?: string[];
  license?: { imposing?: string; license?: string; material?: string; url?: string }[];
  number_of_pages?: number;
  preprint_date?: string;
  public_notes?: { hidden?: boolean; source?: string; value?: string }[];
  publication_info?: RawPublicationInfo[];
  refereed?: boolean;
  references?: RawReferenceItem[];
  related_records?: { record?: RawRef; relation?: string }[];
  report_numbers?: RawValue[];
  /** Thesis supervisors: INSPIRE's search API lists them here, never in `authors`. */
  supervisors?: RawLiteratureAuthor[];
  texkeys?: string[];
  thesis_info?: RawThesisInfo;
  title_translations?: { title?: string; language?: string }[];
  titles?: { title?: string }[];
  urls?: RawUrl[];
  withdrawn?: boolean;
}

export interface RawAuthorMetadata {
  advisors?: { degree_type?: string; name?: string; record?: RawRef }[];
  arxiv_categories?: string[];
  awards?: { name?: string; year?: number }[];
  control_number?: number;
  deleted?: boolean;
  ids?: RawId[];
  name?: {
    name_variants?: string[];
    native_names?: string[];
    preferred_name?: string;
    value?: string;
  };
  positions?: {
    current?: boolean;
    end_date?: string;
    institution?: string;
    rank?: string;
    record?: RawRef;
    start_date?: string;
  }[];
  project_membership?: {
    current?: boolean;
    end_date?: string;
    hidden?: boolean;
    name?: string;
    record?: RawRef;
    start_date?: string;
  }[];
  status?: string;
  stub?: boolean;
  urls?: RawUrl[];
}

export interface RawExperimentMetadata {
  accelerator?: RawValue;
  collaboration?: { subgroup_names?: string[]; value?: string };
  control_number?: number;
  core?: boolean;
  date_approved?: string;
  date_completed?: string;
  date_proposed?: string;
  date_started?: string;
  description?: string;
  experiment?: { short_name?: string; value?: string };
  inspire_classification?: string[];
  institutions?: { record?: RawRef; value?: string }[];
  legacy_name?: string;
  long_name?: string;
  name_variants?: string[];
  number_of_papers?: number;
  project_type?: string[];
  related_records?: { record?: RawRef; relation?: string }[];
  urls?: RawUrl[];
}

/** An institution record as the search selects it (`INSTITUTION_FIELDS`). */
export interface RawInstitutionMetadata {
  /** The primary address first, then secondary ones (several campuses). */
  addresses?: { cities?: string[]; country_code?: string }[];
  control_number?: number;
  inactive?: boolean;
  /** The record's own unit first, then each parent, least specific last. */
  institution_hierarchy?: { acronym?: string; name?: string }[];
  institution_type?: string[];
  legacy_ICN?: string;
  number_of_papers?: number;
  /** `relation` is `parent`, `successor`, or `predecessor` for an institution; a free-text relation is not selected. */
  related_records?: { record?: RawRef; relation?: string }[];
}

export interface RawDataDoi {
  material?: string;
  value?: string;
}

export interface RawDataMetadata {
  abstracts?: RawValue[];
  accelerator_experiments?: { legacy_name?: string }[];
  citation_count?: number;
  collaborations?: RawValue[];
  control_number?: number;
  creation_date?: string;
  dois?: RawDataDoi[];
  keywords?: RawValue[];
  literature?: { control_number?: number }[];
  titles?: { title?: string }[];
}

export interface RawCitationBucketSet {
  average_citations?: { value?: number | null };
  citation_buckets?: { buckets?: { doc_count?: number; key?: string }[] };
  citations_count?: { value?: number };
  doc_count?: number;
}

export interface RawCitationSummaryResponse {
  aggregations: {
    citation_summary: {
      citations?: { buckets?: { all?: RawCitationBucketSet; published?: RawCitationBucketSet } };
      doc_count?: number;
      'h-index'?: { value?: { all?: number; published?: number } };
    };
  };
  hits?: { total?: { value?: number } };
}

/** The `citations_by_year` facet: an unordered `{ "YYYY": count }` map, `{}` on zero matches. */
export interface RawCitationsByYearResponse {
  aggregations: { citations_by_year: { value: Record<string, unknown> } };
  hits?: { total?: { value?: number } };
}

// ─── Request parameters ─────────────────────────────────────────────────────

export type LiteratureSort = 'relevance' | 'mostrecent' | 'mostcited';
export type HepdataSort = 'relevance' | 'mostrecent';
export type CitationExportFormat = 'bibtex' | 'latex-eu' | 'latex-us';

/** Literature facet filters. Multiple document types or subjects AND together upstream. */
export interface FacetFilters {
  documentTypes?: readonly DocumentType[] | undefined;
  subjects?: readonly Subject[] | undefined;
  yearFrom?: number | undefined;
  yearTo?: number | undefined;
}

export interface LiteratureSearchParams extends FacetFilters {
  page: number;
  query: string;
  size: number;
  sort: LiteratureSort;
}

export interface CitationExportParams extends FacetFilters {
  format: CitationExportFormat;
  /** 1-based; page 1 asks for one entry more than `size` to detect truncation. */
  page: number;
  query: string;
  /** Entries per page. */
  size: number;
  sort: LiteratureSort;
}

export interface CitationSummaryParams extends FacetFilters {
  excludeSelfCitations: boolean;
  /** A literature query (an author target is passed as `authors.recid:<n>`). */
  query: string;
}

export interface HepdataSearchParams {
  page: number;
  query: string;
  size: number;
  sort: HepdataSort;
}

export interface AuthorSearchParams {
  /** 1-based. */
  page: number;
  /** A name or identifier, routed by `routeAuthorQuery`. */
  query: string;
  /** Profiles per page, deleted ones included. */
  size: number;
}

/** One page of named institutions or experiments, after quote normalization. */
export interface NamedSearchParams {
  /** 1-based. */
  page: number;
  /** Free text or INSPIRE syntax; digits alone are a recid. */
  query: string;
  /** Records per page. */
  size: number;
}

// ─── Normalized domain shapes ───────────────────────────────────────────────

export interface LiteratureHit {
  abstractSnippet?: string;
  abstractTruncated?: boolean;
  arxivCategories: string[];
  arxivId?: string;
  authorCount?: number;
  citationCount: number;
  citationCountWithoutSelf?: number;
  collaborations: string[];
  date?: string;
  documentTypes: string[];
  doi?: string;
  firstAuthor?: { name: string; recid?: string };
  languages?: string[];
  publication?: string;
  recid: string;
  refereed?: boolean;
  subjects: string[];
  title: string;
  withdrawn?: true;
}

export interface LiteratureSearchPage {
  hasMore: boolean;
  papers: LiteratureHit[];
  total: number;
}

export interface ResolvedPaper {
  recid: string;
  resolvedAs: PaperIdKind;
}

export interface PaperAuthor {
  affiliations: { name: string; recid?: string }[];
  bai?: string;
  name: string;
  orcid?: string;
  rawAffiliations?: string[];
  recid?: string;
  roles?: string[];
}

export interface PaperPublication {
  articleId?: string;
  cnum?: string;
  conferenceRecid?: string;
  freetext?: string;
  journal?: string;
  material?: string;
  pages?: string;
  /** Literature recid of the proceedings volume or book the contribution appears in. */
  parentRecid?: string;
  volume?: string;
  year?: number;
}

export interface PaperThesis {
  date?: string;
  defenseDate?: string;
  degreeType?: string;
  /** Granting institutions in record order, a name-only repeat of a linked one dropped. */
  institutions: { name: string; recid?: string }[];
}

export interface PaperReference {
  arxivId?: string;
  authors?: string[];
  doi?: string;
  isbn?: string;
  label?: string;
  publication?: string;
  recid?: string;
  reportNumbers?: string[];
  text?: string;
  title?: string;
  url?: string;
}

/** One HEPData record linked to a paper, as INSPIRE's `data` collection describes it. */
export interface HepdataRecordFacts {
  /** `https://www.hepdata.net/record/<n>` from the record DOI, else the paper's `ins<recid>` page. */
  hepdataUrl?: string;
  inspireDataRecid?: string;
  latestVersion?: number;
  recordDoi?: string;
  tableCount?: number;
}

/**
 * HEPData availability for one paper, read from INSPIRE's `data` collection. The
 * record facts describe the lowest-numbered record the lookup returned (it reads up
 * to 10); `otherRecords` holds the rest and is absent when the paper has one.
 */
export interface HepdataAvailability extends HepdataRecordFacts {
  otherRecords?: HepdataRecordFacts[];
  status: 'available' | 'none' | 'lookup_failed';
}

/** A paper's HEPData availability and INSPIRE's count of its data records (`hits.total`). */
export interface HepdataLookup {
  availability: HepdataAvailability;
  recordCount: number;
}

export interface PaperDossier {
  abstract?: string;
  abstractSource?: string;
  alternateTitles: string[];
  arxivCategories: string[];
  arxivId?: string;
  authorCount: number;
  /** Zero-based position in the normalized available author list. */
  authorOffset: number;
  /** A page capped at the effective `maxAuthors`. */
  authors: PaperAuthor[];
  citationCount: number;
  citationCountWithoutSelf?: number;
  citeable?: boolean;
  citingQuery: string;
  collaborations: string[];
  core?: boolean;
  date?: string;
  documents: {
    url: string;
    filename?: string;
    description?: string;
    material?: string;
    fulltext?: boolean;
  }[];
  documentTypes: string[];
  doiMaterials?: { doi: string; material: string }[];
  dois: string[];
  experiments: { name: string; recid?: string }[];
  hepdata: HepdataAvailability;
  inspireUrl: string;
  keywords: string[];
  languages?: string[];
  licenses: { imposing?: string; material?: string; url: string }[];
  /** Count of normalized references linked to an INSPIRE literature recid; present only when `max_references > 0`. */
  linkedReferenceCount?: number;
  /** The recid asked for, when INSPIRE had merged it into this record and redirected it here. */
  mergedFrom?: string;
  /** Next position only when this page advances and more authors are available. */
  nextAuthorOffset?: number;
  /** Next position only when this reference page advances and more references remain. */
  nextReferenceOffset?: number;
  notes: { source?: string; text: string }[];
  numberOfPages?: number;
  preprintDate?: string;
  publicationDate?: string;
  publications: PaperPublication[];
  recid: string;
  refereed?: boolean;
  /** Count of normalized non-empty references; present only when `max_references > 0`. */
  referenceCount?: number;
  /** Zero-based starting position in the normalized reference list; present only when `max_references > 0`. */
  referenceOffset?: number;
  /** References in record order from `referenceOffset`; present only when `max_references > 0`. */
  references?: PaperReference[];
  referencesQuery: string;
  relatedRecords: { recid: string; relation?: string }[];
  reportNumbers: string[];
  resolvedAs: PaperIdKind;
  subjects: string[];
  /** Every thesis supervisor, never paged; absent when the record names none. */
  supervisors?: PaperAuthor[];
  texkeys: string[];
  thesis?: PaperThesis;
  title: string;
  titleTranslations?: { title: string; language?: string }[];
  urls: { description?: string; url: string }[];
  withdrawn?: true;
}

export interface PaperLookup {
  /** Length of the normalized available author list, before paging. */
  authorsInRecord: number;
  /** INSPIRE's count of the paper's HEPData records; absent when the lookup failed. */
  hepdataRecordCount?: number;
  paper: PaperDossier;
}

export interface CitationEntry {
  texkey: string;
  text: string;
}

export interface CitationExport {
  entries: CitationEntry[];
  /**
   * Verified match total for filtered or later pages. Absent on unfiltered page
   * 1, whose extra entry answers `truncated`. Failed verification throws.
   */
  total?: number;
  /**
   * True when more matched papers follow this page.
   */
  truncated: boolean;
}

export interface AuthorPosition {
  endDate?: string;
  institution: string;
  institutionRecid?: string;
  rank?: string;
  startDate?: string;
}

export interface AuthorProfile {
  advisors: { degreeType?: string; name: string; recid?: string }[];
  arxivCategories: string[];
  awards: { name: string; year?: number }[];
  bai?: string;
  currentPositions: AuthorPosition[];
  experiments: {
    current?: boolean;
    endDate?: string;
    name: string;
    recid?: string;
    startDate?: string;
  }[];
  inspireId?: string;
  literatureQuery: string;
  name: string;
  /** Used only by the page-local surname check. */
  nameVariants?: string[];
  nativeNames?: string[];
  orcid?: string;
  otherIds: { schema: string; value: string }[];
  pastPositions: AuthorPosition[];
  preferredName?: string;
  recid: string;
  status?: string;
  stub?: boolean;
  urls: { description?: string; url: string }[];
}

export interface AuthorSearchPage {
  authors: AuthorProfile[];
  /** Hits dropped because the profile is marked deleted. */
  deletedDropped: number;
  /** INSPIRE's `links.next`, which counts the raw page, deleted profiles included. */
  hasMore: boolean;
  matchedAs: AuthorMatch;
  mergeNotice?: string;
  total: number;
}

export interface ResolvedAuthor {
  mergeNotice?: string;
  name: string;
  recid: string;
}

export interface CitationTotals {
  averageCitations?: number;
  citations: number;
  papers: number;
}

export interface CitationBucket {
  papers: number;
  range: CitationBucketRange;
}

export interface CitationSummary {
  all: CitationTotals;
  buckets: { all: CitationBucket[]; published: CitationBucket[] };
  citeablePapers: number;
  hIndex: { all: number; published: number };
  matchedRecords: number;
  published: CitationTotals;
}

/** Citations made in one year (the citing record's earliest date) to the matched records. */
export interface CitationYear {
  citations: number;
  year: number;
}

/** The filters INSPIRE's citations-by-year facet ignores; with any set, the series is not requested. */
export type SeriesIgnoredFilter = 'yearFrom' | 'yearTo' | 'excludeSelfCitations';

/**
 * The per-year series beside a citation summary: read; not requested because a
 * filter it ignores was set; cut early because the query matches more records
 * than INSPIRE counts in time; or failed. The summary is returned in every case.
 */
export type CitationSeries =
  | { rows: CitationYear[]; status: 'read' }
  | { ignoredFilters: SeriesIgnoredFilter[]; status: 'skipped' }
  | { status: 'too_broad' }
  | { status: 'failed' };

export interface CitationSummaryLookup {
  series: CitationSeries;
  summary: CitationSummary;
}

export interface ExperimentRecord {
  accelerator?: string;
  classification: string[];
  collaboration?: { name: string; subgroups: string[] };
  core?: boolean;
  dateApproved?: string;
  dateCompleted?: string;
  dateProposed?: string;
  dateStarted?: string;
  description?: string;
  institutions: { name: string; recid?: string }[];
  legacyName: string;
  /** Absent without a legacy name, or when the name holds a `"` or `\`. */
  literatureQuery?: string;
  longName?: string;
  name?: string;
  nameVariants: string[];
  numberOfPapers?: number;
  /** Absent when INSPIRE records no completion date: the status is unknown. */
  ongoing?: boolean;
  projectTypes: string[];
  recid: string;
  relatedRecords: { recid: string; relation?: string }[];
  shortName?: string;
  urls: { description?: string; url: string }[];
}

export interface ExperimentSearchPage {
  experiments: ExperimentRecord[];
  /** INSPIRE's `links.next`: a further page exists. */
  hasMore: boolean;
  mergeNotice?: string;
  prepared: PreparedEntityQuery;
  total: number;
}

export interface InstitutionRecord {
  /** Every city across the record's addresses, in address order, repeats dropped. */
  cities: string[];
  /** Every country code across the record's addresses, repeats dropped. */
  countryCodes: string[];
  /** Most specific unit first; a level carries a name, an acronym, or both. */
  hierarchy: { acronym?: string; name?: string }[];
  inactive?: boolean;
  institutionTypes: string[];
  /** The recorded name `aff` matches and paper affiliations carry. */
  legacyIcn?: string;
  /** `affid:<recid>`. */
  literatureQuery: string;
  numberOfPapers?: number;
  recid: string;
  /** Linked institutions; `relation` is absent when INSPIRE records none of its fixed relations. */
  relatedRecords: { recid: string; relation?: string }[];
}

export interface InstitutionSearchPage {
  /** INSPIRE's `links.next`: a further page exists. */
  hasMore: boolean;
  institutions: InstitutionRecord[];
  mergeNotice?: string;
  prepared: PreparedEntityQuery;
  total: number;
}

export interface HepdataRecord {
  abstractSnippet?: string;
  abstractTruncated?: boolean;
  citationCount?: number;
  collaborations: string[];
  created?: string;
  experiments: string[];
  hepdataRecid?: string;
  hepdataUrl?: string;
  inspireDataRecid: string;
  keywords: string[];
  latestVersion?: number;
  paperRecids: string[];
  recordDoi?: string;
  tableCount?: number;
  title: string;
}

export interface HepdataSearchPage {
  hasMore: boolean;
  records: HepdataRecord[];
  total: number;
}

// ─── Literature breakdown facets ────────────────────────────────────────────

export interface RawFacetBucket {
  doc_count?: number;
  key?: string;
}

export interface RawEarliestDateBucket {
  doc_count?: number;
  key?: number;
  key_as_string?: string;
}

interface RawTermsFacet {
  buckets?: RawFacetBucket[];
  doc_count_error_upper_bound?: number;
}

export interface RawLiteratureBreakdownResponse {
  aggregations: {
    arxiv_categories?: RawTermsFacet;
    author?: RawTermsFacet;
    collaboration?: RawTermsFacet;
    doc_type?: { buckets?: RawFacetBucket[] };
    earliest_date?: { buckets?: RawEarliestDateBucket[] };
    subject?: { buckets?: RawFacetBucket[] };
  };
  hits: { total: { relation?: string; value: number } };
}

export interface BreakdownCount {
  papers: number;
  value: string;
}

export interface BreakdownYear {
  papers: number;
  year: number;
}

export interface LiteratureBreakdown {
  arxivCategories: BreakdownCount[];
  arxivCategoriesMaxUndercount?: number;
  authors?: { recid: string; name: string; papers: number }[];
  authorsMaxUndercount?: number;
  collaborations: BreakdownCount[];
  collaborationsMaxUndercount?: number;
  documentTypes: BreakdownCount[];
  subjects: BreakdownCount[];
  totalPapers: number;
  years: BreakdownYear[];
}
