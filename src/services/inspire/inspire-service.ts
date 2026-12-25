/**
 * @fileoverview InspireService — every INSPIRE-HEP read the tools and the
 * literature resource make. One outbound pacer (INSPIRE allows 15 requests per
 * 5 s per IP), a retry boundary around fetch + parse, one 55 s budget per tool
 * call threaded through every request in that call, an 8 MiB byte ceiling, and a
 * strict query-parameter allowlist (INSPIRE silently ignores unknown parameters).
 * @module services/inspire/inspire-service
 */

import type { Context } from '@cyanheads/mcp-ts-core';
import type { AppConfig } from '@cyanheads/mcp-ts-core/config';
import {
  invalidParams,
  JsonRpcErrorCode,
  McpError,
  rateLimited,
  serviceUnavailable,
  timeout,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { createPacer, type Pacer, withRetry } from '@cyanheads/mcp-ts-core/utils';
import { errorText } from '@/utils/render.js';
import { type BoundedResponse, fetchBounded } from '../http/fetch-bounded.js';
import {
  type AuthorRoute,
  arxivIdFromArxivDoi,
  classifyPaperId,
  normalizePaperId,
  type PaperIdKind,
  paperIdKey,
  prepareNamedSearchQuery,
  routeAuthorQuery,
} from './identifiers.js';
import {
  readRecid,
  splitCitationEntries,
  toAuthorProfile,
  toCitationSummary,
  toCitationsByYear,
  toExperimentRecord,
  toHepdataAvailability,
  toHepdataRecord,
  toInstitutionRecord,
  toLiteratureBreakdown,
  toLiteratureHit,
  toPaperLookup,
} from './normalize.js';
import type {
  AuthorSearchPage,
  AuthorSearchParams,
  CitationExport,
  CitationExportParams,
  CitationSummaryLookup,
  CitationSummaryParams,
  ExperimentSearchPage,
  ExperimentSearchParams,
  FacetFilters,
  HepdataAvailability,
  HepdataLookup,
  HepdataSearchPage,
  HepdataSearchParams,
  InstitutionSearchPage,
  InstitutionSearchParams,
  LiteratureBreakdown,
  LiteratureSearchPage,
  LiteratureSearchParams,
  PaperLookup,
  RawAuthorMetadata,
  RawCitationSummaryResponse,
  RawCitationsByYearResponse,
  RawDataMetadata,
  RawExperimentMetadata,
  RawInstitutionMetadata,
  RawLiteratureBreakdownResponse,
  RawLiteratureMetadata,
  RawSearchEnvelope,
  ResolvedAuthor,
  ResolvedPaper,
  SeriesIgnoredFilter,
} from './types.js';

const ORIGIN = 'https://inspirehep.net';
const BASE_URL = `${ORIGIN}/api`;
const REPO_URL = 'https://github.com/cyanheads/cern-inspire-mcp-server';

/** Largest page INSPIRE accepts on its search endpoints. */
export const MAX_PAGE_SIZE = 1_000;

/** Largest reference page `cern_inspire_get_paper` returns in one call. */
export const MAX_REFERENCES = 5_000;

/**
 * Largest citation-export page (`format=bibtex|latex-eu|latex-us`). INSPIRE renders
 * large-collaboration author lists slowly past 100 entries (15+ s or HTTP 502).
 */
export const MAX_EXPORT_SIZE = 100;
/** One budget per tool call, inside a 60 s client timeout. */
export const CALL_BUDGET_MS = 55_000;
const ATTEMPT_TIMEOUT_MS = 15_000;
/** Single-attempt timeout for optional literature breakdown facets. */
export const BREAKDOWN_TIMEOUT_MS = 10_000;
/** Largest selected response observed: 0.79 MB (2,932 authors with affiliations and ids). */
const MAX_BYTES = 8 * 1024 * 1024;
/** INSPIRE asks for at least 5 s after a 429 when it sends no Retry-After. */
const DEFAULT_RETRY_AFTER_S = 5;
/**
 * The citations-by-year series' own budget: one attempt's timeout. Its time grows
 * with the matched set (0.5 s for an author, 4 s at 10,000 records, 10.5 s at
 * 122,000; 278,875 took 25 s and 644,000 drew a 500 after 30 s) while the summary
 * beside it stays near 0.5 s, so a broad query's series is cut here, not retried.
 */
export const CITATIONS_BY_YEAR_BUDGET_MS = ATTEMPT_TIMEOUT_MS;
/**
 * Past this many matched records INSPIRE takes longer than the series' budget to
 * answer it cold (2026-10-01: 121,921 records in 10.5 s, 149,688 in 16.8 s), so
 * the series is cut early instead of waited on.
 */
export const BROAD_SERIES_RECORDS = 150_000;
/**
 * How long after the facet requests start a broad query's series still may land:
 * INSPIRE answers a series it has cached in 0.2–0.5 s, whatever the matched set.
 */
const BROAD_SERIES_CUT_MS = 2_000;
/** In-flight ceiling of the INSPIRE pacer, which every request shares. */
const INSPIRE_MAX_CONCURRENT = 4;
/**
 * Optional facet requests (`citations-by-year` and `include_breakdown`) in flight
 * at once across both features combined. A slow optional facet holds an INSPIRE
 * slot for up to 10–15 s, so one shared 2-slot gate leaves at least two of the
 * four pacer slots open for required calls even under mixed optional traffic.
 */
const OPTIONAL_FACET_MAX_CONCURRENT = 2;

const LITERATURE_SEARCH_FIELDS = [
  'control_number',
  'titles.title',
  'first_author.full_name',
  'first_author.recid',
  'author_count',
  'collaborations.value',
  'earliest_date',
  'document_type',
  'citation_count',
  'citation_count_without_self_citations',
  'arxiv_eprints',
  'dois.value',
  'dois.material',
  'publication_info',
  'abstracts.value',
  'abstracts.source',
  'withdrawn',
].join(',');

/**
 * Contributors and thesis supervisors are selected by projection, never whole:
 * `authors.emails` and `supervisors.emails` hold addresses INSPIRE's terms bar
 * collecting in bulk. `publication_info` carries the conference number and the
 * conference and parent-record links.
 */
const PAPER_DOSSIER_FIELDS = [
  'control_number',
  'titles',
  'abstracts',
  'authors.full_name',
  'authors.affiliations.value',
  'authors.affiliations.record',
  'authors.record',
  'authors.ids',
  'authors.inspire_roles',
  'supervisors.full_name',
  'supervisors.affiliations.value',
  'supervisors.affiliations.record',
  'supervisors.record',
  'supervisors.ids',
  'supervisors.inspire_roles',
  'documents.url',
  'documents.filename',
  'documents.description',
  'documents.material',
  'documents.fulltext',
  'documents.hidden',
  'author_count',
  'collaborations',
  'accelerator_experiments',
  'arxiv_eprints',
  'dois',
  'publication_info',
  'thesis_info',
  'report_numbers',
  'keywords',
  'inspire_categories',
  'document_type',
  'refereed',
  'core',
  'citeable',
  'number_of_pages',
  'earliest_date',
  'preprint_date',
  'imprints',
  'citation_count',
  'citation_count_without_self_citations',
  'texkeys',
  'urls',
  'license',
  'withdrawn',
  'public_notes.value',
  'public_notes.source',
  'public_notes.hidden',
  'related_records.record',
  'related_records.relation',
].join(',');

/**
 * Reference subfields appended to `PAPER_DOSSIER_FIELDS` only when `maxReferences > 0`.
 * Excludes `raw_refs` to stay well under the 8 MiB ceiling on large reviews, and
 * projects `authors.full_name` explicitly so whole author objects or emails are never requested.
 */
const PAPER_REFERENCE_FIELDS = [
  'references.record',
  'references.reference.label',
  'references.reference.title.title',
  'references.reference.authors.full_name',
  'references.reference.publication_info',
  'references.reference.dois',
  'references.reference.arxiv_eprint',
  'references.reference.urls.value',
  'references.reference.isbn',
  'references.reference.report_numbers',
  'references.reference.misc',
].join(',');

/** Never includes `email_addresses` — INSPIRE's terms bar collecting them in bulk. */
const AUTHOR_FIELDS = [
  'control_number',
  'name',
  'ids',
  'positions',
  'arxiv_categories',
  'advisors',
  'urls',
  'awards',
  'status',
  'stub',
  'deleted',
].join(',');

const EXPERIMENT_FIELDS = [
  'control_number',
  'legacy_name',
  'experiment',
  'long_name',
  'accelerator',
  'institutions',
  'collaboration',
  'inspire_classification',
  'project_type',
  'date_proposed',
  'date_approved',
  'date_started',
  'date_completed',
  'number_of_papers',
  'description',
  'urls',
  'name_variants',
  'core',
].join(',');

/** `ICN` is left out: most records hold only "obsolete" there. */
const INSTITUTION_FIELDS = [
  'control_number',
  'legacy_ICN',
  'institution_hierarchy',
  'institution_type',
  'addresses.cities',
  'addresses.country_code',
  'number_of_papers',
  'related_records.record',
  'related_records.relation',
  'inactive',
].join(',');

const HEPDATA_SEARCH_FIELDS = [
  'control_number',
  'titles.title',
  'literature.control_number',
  'collaborations.value',
  'accelerator_experiments.legacy_name',
  'keywords.value',
  'abstracts.value',
  'dois.value',
  'dois.material',
  'creation_date',
  'citation_count',
].join(',');

const HEPDATA_AVAILABILITY_FIELDS = 'control_number,dois.value,dois.material';
/**
 * Data records read per paper. No paper links more than 2 of INSPIRE's 11,633
 * (2026-10-01); a paper past this many gets its total in a notice.
 */
const HEPDATA_RECORDS_PER_PAPER = 10;

/** The recid, plus the identifiers a resolve hit is checked against. */
const RESOLVE_FIELDS = 'control_number,dois.value,arxiv_eprints.value,texkeys';

/** The statuses INSPIRE answers a merged recid's record URL with, pointing at the record it was merged into. */
const REDIRECT_STATUSES = [301, 302, 303, 307, 308];
/** Merged-record redirects one paper read follows (each merged recid probed on 2026-10-01 took one). */
const MAX_MERGE_REDIRECTS = 3;

type InspirePath =
  | '/literature'
  | `/literature/${string}`
  | '/literature/facets'
  | '/authors'
  | '/experiments'
  | '/institutions'
  | '/data';

/** Every query parameter INSPIRE is ever sent. Caller keys never reach the URL. */
interface InspireParams {
  doc_type?: readonly string[] | undefined;
  earliest_date?: string | undefined;
  'exclude-self-citations'?: boolean | undefined;
  facet_name?: string | undefined;
  fields?: string | undefined;
  format?: string | undefined;
  page?: number | undefined;
  q?: string | undefined;
  size?: number | undefined;
  sort?: string | undefined;
  subject?: readonly string[] | undefined;
}

const PARAM_NAMES = [
  'q',
  'sort',
  'size',
  'page',
  'fields',
  'format',
  'doc_type',
  'subject',
  'earliest_date',
  'facet_name',
  'exclude-self-citations',
] as const satisfies readonly (keyof InspireParams)[];

function buildUrl(path: InspirePath, params: InspireParams): string {
  const search = new URLSearchParams();
  for (const name of PARAM_NAMES) {
    const value = params[name];
    if (value === undefined) continue;
    if (Array.isArray(value)) for (const item of value) search.append(name, item);
    else search.append(name, String(value));
  }
  const query = search.toString();
  return query ? `${BASE_URL}${path}?${query}` : `${BASE_URL}${path}`;
}

/** The facet params a set of filters maps to; `earliest_date` uses open ends (`2012--`, `--1990`). */
function facetParams(filters: FacetFilters): InspireParams {
  const { documentTypes, subjects, yearFrom, yearTo } = filters;
  return {
    ...(documentTypes?.length ? { doc_type: documentTypes } : {}),
    ...(subjects?.length ? { subject: subjects } : {}),
    ...(yearFrom !== undefined || yearTo !== undefined
      ? { earliest_date: `${yearFrom ?? ''}--${yearTo ?? ''}` }
      : {}),
  };
}

/** `relevance` is INSPIRE's default order with a query, so it sends no `sort`. */
const sortParam = (sort: string): string | undefined => (sort === 'relevance' ? undefined : sort);

/** One tool call's view of INSPIRE: its context and the deadline every request in it shares. */
export interface InspireCall {
  readonly ctx: Context;
  /** Epoch ms after which no request in this call may run. */
  readonly deadline: number;
  /** Abandons a request the call no longer needs; `ctx.signal` still cancels it too. */
  readonly signal?: AbortSignal;
}

/** A named literature record's index status after following any merges. */
export type QueryRecid =
  | { kind: 'indexed'; recid: string }
  | { kind: 'missing' }
  | { kind: 'unindexed' }
  | { kind: 'unpublished' };

/** Discriminated lookup outcome for `getPaper`: found dossier, unpublished 401 record, or missing. */
export type PaperLookupResult =
  | ({ kind: 'found' } & PaperLookup)
  | { kind: 'unpublished'; recid: string; mergedFrom?: string }
  | { kind: 'missing' };

type RecidProbe = Exclude<QueryRecid, { kind: 'indexed' }> | { kind: 'redirect'; recid: string };

/** The statuses one request returns to its reader, and whether it follows redirects. */
interface ExchangeOptions {
  accept: readonly number[];
  redirect: NonNullable<RequestInit['redirect']>;
}

/** Per-request transport overrides for {@link InspireService.request}. */
interface RequestOptions {
  attemptTimeoutMs?: number;
  exchange?: ExchangeOptions;
  /** Transforms an attempt failure when neither caller nor deadline aborted the attempt. */
  mapAttemptError?: (error: unknown) => unknown;
  maxRetries?: number;
}

/** Every search, facet, and export request: a 200 body, or INSPIRE's 400 or 429 mapped to a reason. */
const SEARCH_EXCHANGE: ExchangeOptions = { accept: [200, 400, 429], redirect: 'follow' };

/** Constructor options; `fetch` and `pacer` are the test seams. */
export interface InspireServiceOptions {
  fetch?: typeof fetch;
  pacer?: Pacer;
  /** The server version, carried in the User-Agent. */
  version: string;
}

const unreadable = (message: string, cause?: unknown) =>
  serviceUnavailable(
    message,
    { reason: 'upstream_unreadable' },
    cause === undefined ? undefined : { cause },
  );

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Classify a missing search endpoint after the retry layer has handled the original HTTP status. */
async function queryLookup<T>(request: Promise<T>, context: string, call: InspireCall): Promise<T> {
  try {
    return await request;
  } catch (error) {
    if (
      !call.ctx.signal.aborted &&
      !call.signal?.aborted &&
      error instanceof McpError &&
      error.code === JsonRpcErrorCode.NotFound &&
      error.data?.status === 404
    ) {
      throw serviceUnavailable(
        `INSPIRE's literature search endpoint returned HTTP 404 while ${context}.`,
        { reason: 'upstream_unreadable', status: error.data.status },
        { cause: error },
      );
    }
    throw error;
  }
}

/**
 * The Unicode tag block (U+E0000–E007F): invisible characters that can spell out
 * hidden text and have no use in INSPIRE metadata. Dropped from every decoded
 * string, so `structuredContent` never carries them; decoding changes nothing else.
 */
const TAG_CHARACTERS = /[\u{E0000}-\u{E007F}]/gu;

const dropTags = (text: string): string => text.replace(TAG_CHARACTERS, '');

/**
 * Parses a JSON route's body, dropping tag characters from every string value
 * (raw or `\u`-escaped); HTML or invalid JSON is `upstream_unreadable`.
 */
function parseJson(text: string): unknown {
  if (/^\s*</.test(text)) {
    throw unreadable('INSPIRE returned an HTML page where JSON was expected.');
  }
  try {
    return JSON.parse(text, (_key, value: unknown) =>
      typeof value === 'string' ? dropTags(value) : value,
    );
  } catch (err) {
    throw unreadable('INSPIRE returned a body that is not valid JSON.', err);
  }
}

function parseSearchEnvelope<M>(text: string): RawSearchEnvelope<M> {
  const body = parseJson(text);
  if (
    !isRecord(body) ||
    !isRecord(body.hits) ||
    !Array.isArray(body.hits.hits) ||
    typeof body.hits.total !== 'number'
  ) {
    throw unreadable(
      'INSPIRE returned JSON without the expected search envelope (hits.total, hits.hits).',
    );
  }
  return body as unknown as RawSearchEnvelope<M>;
}

function parseCitationSummary(text: string): RawCitationSummaryResponse {
  const body = parseJson(text);
  if (
    !isRecord(body) ||
    !isRecord(body.aggregations) ||
    !isRecord(body.aggregations.citation_summary)
  ) {
    throw unreadable('INSPIRE returned JSON without the citation_summary aggregation.');
  }
  return body as unknown as RawCitationSummaryResponse;
}

function parseCitationsByYear(text: string): RawCitationsByYearResponse {
  const body = parseJson(text);
  if (
    !isRecord(body) ||
    !isRecord(body.aggregations) ||
    !isRecord(body.aggregations.citations_by_year) ||
    !isRecord(body.aggregations.citations_by_year.value)
  ) {
    throw unreadable('INSPIRE returned JSON without the citations_by_year aggregation.');
  }
  return body as unknown as RawCitationsByYearResponse;
}

function parseLiteratureBreakdown(text: string): RawLiteratureBreakdownResponse {
  const body = parseJson(text);
  if (
    !isRecord(body) ||
    !isRecord(body.hits) ||
    !isRecord(body.hits.total) ||
    typeof body.hits.total.value !== 'number' ||
    !isRecord(body.aggregations)
  ) {
    throw unreadable(
      'INSPIRE returned JSON without the expected literature facets envelope (hits.total.value, aggregations).',
    );
  }
  return body as unknown as RawLiteratureBreakdownResponse;
}

/**
 * Maps a citation-export attempt Timeout (including HTTP 504) or HTTP 502 to a
 * non-retryable `export_too_slow` ServiceUnavailable error so `withRetry` fails
 * fast instead of repeating the same slow page size.
 */
function mapExportSlowError(error: unknown, size: number): unknown {
  if (!(error instanceof McpError)) return error;
  const isTimeout = error.code === JsonRpcErrorCode.Timeout;
  const isBadGateway =
    error.code === JsonRpcErrorCode.ServiceUnavailable && error.data?.status === 502;
  if (!isTimeout && !isBadGateway) return error;
  const entries = size === 1 ? 'entry' : 'entries';
  const detail = isBadGateway ? 'returned HTTP 502 while rendering' : 'timed out rendering';
  return serviceUnavailable(
    `INSPIRE ${detail} ${size} citation ${entries}.`,
    { reason: 'export_too_slow', retryable: false, size },
    { cause: error },
  );
}

/** The citation-summary filters the citations-by-year facet ignores (verified 2026-10-01). */
function seriesIgnoredFilters(params: CitationSummaryParams): SeriesIgnoredFilter[] {
  return [
    ...(params.yearFrom !== undefined ? ['yearFrom' as const] : []),
    ...(params.yearTo !== undefined ? ['yearTo' as const] : []),
    ...(params.excludeSelfCitations ? ['excludeSelfCitations' as const] : []),
  ];
}

/**
 * An export body must be BibTeX/LaTeX text, returned with tag characters dropped;
 * JSON or HTML on a 200 is `upstream_unreadable`.
 */
function parseExportText(text: string): string {
  if (/^\s*[{[<]/.test(text)) {
    throw unreadable('INSPIRE returned JSON or HTML where citation text was expected.');
  }
  return dropTags(text);
}

/**
 * INSPIRE's `message` from a 400 body, or the body itself when it is not JSON:
 * tag characters dropped, trimmed, and cut to 300 characters.
 */
function upstreamMessage(text: string): string {
  let message = text;
  try {
    const body: unknown = JSON.parse(text);
    if (isRecord(body) && typeof body.message === 'string') message = body.message;
  } catch {
    // Not JSON — the raw text stands.
  }
  return dropTags(message).trim().slice(0, 300);
}

/** Verified carrier recids returned by {@link InspireService.lookupPaperId}. */
interface PaperIdLookup {
  recids: string[];
  total: number;
  visible: number;
}

/** Returns the sole verified carrier recid when every hit in `total` was checked; else `undefined`. */
function uniqueCarrier({ recids, total, visible }: PaperIdLookup): string | undefined {
  const distinct = new Set(recids);
  return distinct.size === 1 && total <= visible ? distinct.values().next().value : undefined;
}

/** True when a resolve hit lists the requested arXiv ID, DOI, or texkey among its own. */
function carriesPaperId(
  metadata: RawLiteratureMetadata | undefined,
  kind: Exclude<PaperIdKind, 'recid'>,
  id: string,
): boolean {
  if (kind === 'texkey') {
    return (metadata?.texkeys ?? []).includes(id);
  }
  const key = paperIdKey(kind, id);
  const carried = kind === 'doi' ? metadata?.dois : metadata?.arxiv_eprints;
  return (carried ?? []).some(
    (entry) => typeof entry.value === 'string' && paperIdKey(kind, entry.value) === key,
  );
}

/**
 * The recid a merged record's redirect names. The `Location` (absolute or
 * relative) must be an INSPIRE literature record URL with a readable recid;
 * anything else is `upstream_unreadable`, and its target is never requested.
 */
function redirectedRecid(location: string | null, recid: string): string {
  const target = location === null ? null : URL.parse(location, `${BASE_URL}/literature/${recid}`);
  const path =
    target?.origin === ORIGIN ? /^\/api\/literature\/(\d+)\/?$/.exec(target.pathname) : null;
  const survivor = readRecid(path?.[1]);
  if (survivor === undefined) {
    throw unreadable(`INSPIRE redirected recid ${recid} somewhere other than a literature record.`);
  }
  return survivor;
}

/** `Retry-After` as seconds (delta-seconds or HTTP-date), else INSPIRE's documented 5 s. */
function retryAfterSeconds(headers: Headers): number {
  const header = headers.get('retry-after')?.trim();
  if (header && /^\d+$/.test(header)) return Number(header);
  const date = header ? Date.parse(header) : Number.NaN;
  if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  return DEFAULT_RETRY_AFTER_S;
}

/** HTTP client for INSPIRE-HEP's search endpoints. */
export class InspireService {
  private readonly fetchImpl: typeof fetch;
  private readonly pacer: Pacer;
  /**
   * Admits optional facet requests (`citations-by-year` and `include_breakdown`)
   * to the INSPIRE pacer at most `OPTIONAL_FACET_MAX_CONCURRENT` combined at a
   * time, leaving at least two of the four pacer slots for required calls. Sets
   * no rate of its own: every request still starts through `pacer`, keeping
   * start-rate accounting and the 429 cooldown in one place.
   */
  private readonly optionalFacetGate: Pacer;
  private readonly userAgent: string;

  constructor(options: InspireServiceOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.pacer =
      options.pacer ??
      createPacer({
        name: 'inspire',
        limits: [{ requests: 12, perMs: 5_000 }],
        maxConcurrent: INSPIRE_MAX_CONCURRENT,
        cooldown: { baseMs: 5_000, maxMs: 30_000 },
      });
    this.optionalFacetGate = createPacer({
      name: 'inspire-optional-facets',
      maxConcurrent: OPTIONAL_FACET_MAX_CONCURRENT,
    });
    this.userAgent = `cern-inspire-mcp-server/${options.version} (+${REPO_URL})`;
  }

  /** Opens one tool call's budget; pass the result to every method the call makes. */
  beginCall(ctx: Context, budgetMs = CALL_BUDGET_MS): InspireCall {
    return { ctx, deadline: Date.now() + budgetMs };
  }

  /** Releases both pacers' timers and rejects their queued waiters. */
  dispose(): void {
    this.pacer.dispose();
    this.optionalFacetGate.dispose();
  }

  // ─── Literature ───────────────────────────────────────────────────────────

  /** One page of literature search results. */
  async searchLiterature(
    params: LiteratureSearchParams,
    call: InspireCall,
  ): Promise<LiteratureSearchPage> {
    const filters = facetParams(params);
    const verify = params.page > 1 || Object.keys(filters).length > 0;
    const [envelope, verifiedTotal] = await Promise.all([
      this.send(
        '/literature',
        {
          q: params.query,
          sort: sortParam(params.sort),
          size: params.size,
          page: params.page,
          fields: LITERATURE_SEARCH_FIELDS,
          ...filters,
        },
        call,
        'searchLiterature',
        parseSearchEnvelope<RawLiteratureMetadata>,
      ),
      verify ? this.literatureTotal(params, call, 'searchLiteratureTotal') : undefined,
    ]);
    const total = verifiedTotal ?? envelope.hits.total;
    const offset = (params.page - 1) * params.size;
    return {
      total,
      hasMore: Boolean(envelope.links?.next) && (!verify || offset + params.size < total),
      papers: !verify || offset < total ? envelope.hits.hits.map(toLiteratureHit) : [],
    };
  }

  /**
   * Optional facet breakdown for a literature query via `GET /literature/facets`
   * (without `facet_name`, `sort`, `page`, `size`, or `fields`). Runs as a single
   * attempt (no retry) under `BREAKDOWN_TIMEOUT_MS` (capped by `call.deadline`)
   * behind `optionalFacetGate` so optional facets never starve required calls.
   */
  async getLiteratureBreakdown(
    query: string,
    filters: FacetFilters,
    call: InspireCall,
    abortSignal?: AbortSignal,
  ): Promise<LiteratureBreakdown> {
    const started = Date.now();
    const auxSignal =
      call.signal && abortSignal
        ? AbortSignal.any([call.signal, abortSignal])
        : (abortSignal ?? call.signal);
    const combinedSignal = auxSignal
      ? AbortSignal.any([call.ctx.signal, auxSignal])
      : call.ctx.signal;
    const breakdownCall: InspireCall = {
      ctx: call.ctx,
      deadline: Math.min(call.deadline, started + BREAKDOWN_TIMEOUT_MS),
      ...(auxSignal ? { signal: auxSignal } : {}),
    };
    const raw = await this.optionalFacetGate.run(
      () =>
        this.send(
          '/literature/facets',
          { q: query, ...facetParams(filters) },
          breakdownCall,
          'getLiteratureBreakdown',
          parseLiteratureBreakdown,
          { attemptTimeoutMs: BREAKDOWN_TIMEOUT_MS, maxRetries: 0 },
        ),
      {
        signal: combinedSignal,
        maxWaitMs: Math.max(0, breakdownCall.deadline - started),
      },
    );
    return toLiteratureBreakdown(raw);
  }

  /**
   * Verifies a filtered or paged selection without rewriting its query. INSPIRE's
   * reference fallback discards source selection: required `titles` reappear
   * despite `fields=control_number`. Under semantic filters that means no
   * selected hits; without filters the fallback's count remains useful.
   */
  private async literatureTotal(
    params: LiteratureSearchParams | CitationExportParams,
    call: InspireCall,
    operation: string,
  ): Promise<number> {
    const filters = facetParams(params);
    const envelope = await this.send(
      '/literature',
      { q: params.query, fields: 'control_number', size: 1, ...filters },
      call,
      operation,
      parseSearchEnvelope<RawLiteratureMetadata>,
    );
    const fallback = envelope.hits.hits.some((hit) => hit.metadata?.titles !== undefined);
    return Object.keys(filters).length > 0 && fallback ? 0 : envelope.hits.total;
  }

  /**
   * Resolves a paper identifier (any form the `paper` input accepts) to a recid.
   * A recid is returned as-is without a request; an arXiv ID, DOI, or texkey is
   * looked up, and only a hit that carries that identifier itself (with a readable
   * recid) counts, never whatever INSPIRE ranked first. Texkeys require a unique
   * verified carrier. For an arXiv DataCite DOI (`10.48550/arXiv.<id>`), tries
   * `doi:` first (since some INSPIRE records store the DOI without matching
   * `arxiv_eprints`), falling back to `arxiv:<id>` only when zero hits carry the
   * DOI. `undefined` when no hit does.
   */
  async resolvePaper(paper: string, call: InspireCall): Promise<ResolvedPaper | undefined> {
    const id = normalizePaperId(paper);
    const kind = classifyPaperId(id);
    if (kind === undefined) {
      throw invalidParams(`"${id}" is not an INSPIRE recid, arXiv ID, DOI, or texkey.`, { paper });
    }
    if (kind === 'recid') return { recid: id, resolvedAs: 'recid' };

    const warnAmbiguous = (
      target: string,
      resolvedAs: Exclude<PaperIdKind, 'recid'>,
      total: number,
      carriers: number,
    ) => {
      call.ctx.log.warning('Paper identifier is not carried by exactly one INSPIRE record', {
        paper: target,
        resolvedAs,
        total,
        carriers,
      });
    };

    const first = await this.lookupPaperId(kind, id, call);
    if (kind === 'texkey') {
      const recid = uniqueCarrier(first);
      if (recid !== undefined) return { recid, resolvedAs: 'texkey' };
      if (first.visible > 0) warnAmbiguous(id, kind, first.total, new Set(first.recids).size);
      return;
    }

    const pick = (
      target: string,
      resolvedAs: Exclude<PaperIdKind, 'recid'>,
      lookup: PaperIdLookup,
    ): ResolvedPaper | undefined => {
      if (lookup.recids.length !== 1 && lookup.visible > 0) {
        warnAmbiguous(target, resolvedAs, lookup.total, lookup.recids.length);
      }
      const [recid] = lookup.recids;
      return recid === undefined ? undefined : { recid, resolvedAs };
    };

    if (first.recids.length > 0) return pick(id, kind, first);
    const fallbackArxiv = kind === 'doi' ? arxivIdFromArxivDoi(id) : undefined;
    if (fallbackArxiv !== undefined) {
      return pick(fallbackArxiv, 'arxiv', await this.lookupPaperId('arxiv', fallbackArxiv, call));
    }
    return pick(id, kind, first);
  }

  /** Resolves a relation's paper operand only when exactly one distinct carrier can be verified. */
  async resolveQueryPaper(
    kind: Exclude<PaperIdKind, 'recid'>,
    id: string,
    call: InspireCall,
  ): Promise<string | undefined> {
    // Parentheses inside a DOI are data, even though the query grammar treats them as grouping.
    const operand = kind === 'doi' && /[()"\\]/.test(id) ? `"${id.replace(/["\\]/g, '\\$&')}"` : id;
    const first = await queryLookup(
      this.lookupPaperId(kind, id, call, operand),
      'resolving a citation relation paper identifier',
      call,
    );
    const match = uniqueCarrier(first);
    if (match !== undefined) return match;
    if (first.recids.length > 0) return;

    const fallbackArxiv = kind === 'doi' ? arxivIdFromArxivDoi(id) : undefined;
    if (fallbackArxiv === undefined) return;

    const fallback = await queryLookup(
      this.lookupPaperId('arxiv', fallbackArxiv, call),
      'resolving a citation relation paper identifier',
      call,
    );
    return uniqueCarrier(fallback);
  }

  private async lookupPaperId(
    kind: Exclude<PaperIdKind, 'recid'>,
    id: string,
    call: InspireCall,
    operand = id,
  ): Promise<PaperIdLookup> {
    const q = kind === 'texkey' ? `texkey "${id}"` : `${kind}:${operand}`;
    const { hits } = await this.send(
      '/literature',
      { q, fields: RESOLVE_FIELDS, size: 2 },
      call,
      'resolvePaper',
      parseSearchEnvelope<RawLiteratureMetadata>,
    );
    const recids = hits.hits.flatMap((hit) => {
      const recid = readRecid(hit.metadata?.control_number, hit.id);
      return recid !== undefined && carriesPaperId(hit.metadata, kind, id) ? [recid] : [];
    });
    return { recids, visible: hits.hits.length, total: hits.total };
  }

  /**
   * Resolves canonical decimal IDs independently of the caller's Boolean expression and filters.
   * Each round checks distinct targets in one projection and probes only absent targets.
   */
  async resolveQueryRecids(
    recids: readonly string[],
    call: InspireCall,
  ): Promise<Map<string, QueryRecid>> {
    const resolved = new Map<string, QueryRecid>();
    const seen = new Map<string, QueryRecid | RecidProbe>();
    const pending = new Map(recids.map((recid) => [recid, recid]));
    for (let hops = 0; pending.size > 0; hops++) {
      const targets = [...new Set(pending.values())].filter((target) => !seen.has(target));
      if (targets.length > 0) {
        const indexed = await this.findIndexedRecids(targets, call);
        for (const recid of indexed) seen.set(recid, { kind: 'indexed', recid });
        const misses = targets.filter((target) => !seen.has(target));
        for (let start = 0; start < misses.length; start += INSPIRE_MAX_CONCURRENT) {
          const batch = misses.slice(start, start + INSPIRE_MAX_CONCURRENT);
          const results = await Promise.allSettled(
            batch.map(async (recid) =>
              seen.set(recid, await this.probeLiteratureRecid(recid, call)),
            ),
          );
          for (const result of results) {
            if (result.status === 'rejected') throw result.reason;
          }
        }
      }
      for (const [source, target] of pending) {
        const record = seen.get(target);
        if (!record) throw new Error('Missing literature recid lookup result');
        if (record.kind === 'redirect') {
          if (hops >= MAX_MERGE_REDIRECTS) {
            throw unreadable(
              `INSPIRE redirected recid ${source} through more than ${MAX_MERGE_REDIRECTS} merged records.`,
            );
          }
          pending.set(source, record.recid);
        } else {
          resolved.set(source, record);
          pending.delete(source);
        }
      }
    }
    return resolved;
  }

  private async findIndexedRecids(
    recids: readonly string[],
    call: InspireCall,
  ): Promise<Set<string>> {
    const requested = new Set(recids);
    const { hits } = await queryLookup(
      this.send(
        '/literature',
        {
          q: recids.map((recid) => `recid:${recid}`).join(' or '),
          fields: 'control_number',
          size: recids.length,
        },
        call,
        'findIndexedRecids',
        parseSearchEnvelope<RawLiteratureMetadata>,
      ),
      'checking which literature recids are indexed',
      call,
    );
    return new Set(
      hits.hits.flatMap((hit) => {
        if (hit.metadata?.titles !== undefined) return [];
        const recid = readRecid(hit.metadata?.control_number, hit.id);
        return recid !== undefined && requested.has(recid) ? [recid] : [];
      }),
    );
  }

  /**
   * The `get_paper` dossier: resolves the identifier, then reads the record and
   * its HEPData availability in parallel. When the `recid:N` search returns no
   * hit, INSPIRE may have merged the record into another and kept N as a
   * redirect, which its search does not follow: the record URL is asked where N
   * went, and the record and availability are read again for the recid it names
   * (`mergedFrom` then holds N), up to `MAX_MERGE_REDIRECTS` times. Returns
   * `{ kind: 'found', ... }` when found, `{ kind: 'unpublished', recid, mergedFrom? }`
   * when INSPIRE returns HTTP 401 on the record probe, or `{ kind: 'missing' }`
   * when no record matches. A failed availability lookup degrades to
   * `hepdata.status: 'lookup_failed'` — except a cancelled call or an
   * input-class rejection, which rethrow — unless `requireHepdata` is set, when it
   * throws its own error once the record is known to exist. Any failure of the
   * resolve, a record read, or a redirect lookup throws.
   */
  async getPaper(
    paper: string,
    maxAuthors: number,
    call: InspireCall,
    options: {
      requireHepdata?: boolean;
      authorOffset?: number;
      maxReferences?: number;
      referenceOffset?: number;
    } = {},
  ): Promise<PaperLookupResult> {
    const resolved = await this.resolvePaper(paper, call);
    if (!resolved) return { kind: 'missing' };

    const maxReferences = options.maxReferences ?? 0;
    const fields =
      maxReferences > 0
        ? `${PAPER_DOSSIER_FIELDS},${PAPER_REFERENCE_FIELDS}`
        : PAPER_DOSSIER_FIELDS;

    let recid = resolved.recid;
    for (let redirects = 0; ; redirects++) {
      const [record, availability] = await Promise.allSettled([
        this.send(
          '/literature',
          { q: `recid:${recid}`, fields, size: 1 },
          call,
          'getPaper',
          parseSearchEnvelope<RawLiteratureMetadata>,
        ),
        this.getHepdataAvailability(recid, call),
      ]);
      if (record.status === 'rejected') throw record.reason;
      const [hit] = record.value.hits.hits;
      if (hit) {
        if (!hit.metadata) return { kind: 'missing' };
        const resolution = {
          resolvedAs: resolved.resolvedAs,
          ...(recid === resolved.recid ? {} : { mergedFrom: resolved.recid }),
        };
        let hepdata: HepdataAvailability;
        let hepdataRecordCount: number | undefined;
        if (availability.status === 'rejected') {
          if (options.requireHepdata) throw availability.reason;
          hepdata = this.degradeAvailability(availability.reason, recid, call);
        } else {
          hepdata = availability.value.availability;
          hepdataRecordCount = availability.value.recordCount;
        }
        return {
          kind: 'found',
          ...toPaperLookup(
            hit.metadata,
            hit.id,
            resolution,
            hepdata,
            maxAuthors,
            options.authorOffset,
            maxReferences,
            options.referenceOffset,
          ),
          ...(hepdataRecordCount === undefined ? {} : { hepdataRecordCount }),
        };
      }
      if (redirects === MAX_MERGE_REDIRECTS) {
        throw unreadable(
          `INSPIRE redirected recid ${resolved.recid} through more than ${MAX_MERGE_REDIRECTS} merged records.`,
        );
      }
      const probe = await this.probeLiteratureRecid(recid, call);
      if (probe.kind === 'redirect') {
        recid = probe.recid;
        continue;
      }
      if (probe.kind === 'unpublished') {
        return {
          kind: 'unpublished',
          recid,
          ...(recid === resolved.recid ? {} : { mergedFrom: resolved.recid }),
        };
      }
      if (probe.kind === 'unindexed') {
        call.ctx.log.warning(
          'INSPIRE serves a recid its search does not return; reporting it as not found',
          { recid },
        );
      }
      return { kind: 'missing' };
    }
  }

  private probeLiteratureRecid(recid: string, call: InspireCall): Promise<RecidProbe> {
    return this.request(
      `/literature/${recid}`,
      {},
      call,
      'followMergedRecid',
      (response) => {
        if (REDIRECT_STATUSES.includes(response.status)) {
          return {
            kind: 'redirect',
            recid: redirectedRecid(response.headers.get('location'), recid),
          };
        }
        if (response.status === 200) {
          return { kind: 'unindexed' };
        }
        if (response.status === 401) {
          return { kind: 'unpublished' };
        }
        return { kind: 'missing' };
      },
      { exchange: { accept: [200, ...REDIRECT_STATUSES, 401, 404, 410, 429], redirect: 'manual' } },
    );
  }

  /**
   * HEPData availability for one paper recid, from INSPIRE's `data` collection:
   * up to `HEPDATA_RECORDS_PER_PAPER` of its data records in one request, and
   * INSPIRE's total.
   */
  async getHepdataAvailability(recid: string, call: InspireCall): Promise<HepdataLookup> {
    const envelope = await this.send(
      '/data',
      {
        q: `literature.control_number:${recid}`,
        fields: HEPDATA_AVAILABILITY_FIELDS,
        size: HEPDATA_RECORDS_PER_PAPER,
      },
      call,
      'getHepdataAvailability',
      parseSearchEnvelope<RawDataMetadata>,
    );
    return {
      availability: toHepdataAvailability(envelope, recid),
      recordCount: envelope.hits.total,
    };
  }

  private degradeAvailability(
    reason: unknown,
    recid: string,
    call: InspireCall,
  ): HepdataAvailability {
    const inputClass =
      reason instanceof McpError &&
      (reason.code === JsonRpcErrorCode.ValidationError ||
        reason.code === JsonRpcErrorCode.InvalidParams);
    if (call.ctx.signal.aborted || inputClass) throw reason;
    call.ctx.log.warning('HEPData availability lookup failed; returning the record without it', {
      recid,
      error: reason instanceof Error ? reason.message : String(reason),
    });
    return { status: 'lookup_failed' };
  }

  /**
   * Below INSPIRE's page ceiling, page 1 probes for one extra citation to
   * detect continuation. The ceiling and later pages send the exact size.
   * The parallel selection count verifies every filtered page and supplies
   * continuation for exact-size pages. It also detects leftover entries past
   * the last page of an OR query. A required count failure fails the call.
   */
  async exportCitations(params: CitationExportParams, call: InspireCall): Promise<CitationExport> {
    const firstPage = params.page === 1;
    const probe = firstPage && params.size < MAX_PAGE_SIZE;
    const filters = facetParams(params);
    const requestExport = (exportCall: InspireCall) =>
      this.send(
        '/literature',
        {
          q: params.query,
          sort: sortParam(params.sort),
          size: probe ? params.size + 1 : params.size,
          page: firstPage ? undefined : params.page,
          format: params.format,
          ...filters,
        },
        exportCall,
        'exportCitations',
        parseExportText,
        { mapAttemptError: (error) => mapExportSlowError(error, params.size) },
      ).then((text) => splitCitationEntries(text, params.format));

    if (probe && Object.keys(filters).length === 0) {
      const entries = await requestExport(call);
      return { entries: entries.slice(0, params.size), truncated: entries.length > params.size };
    }

    const siblingCut = new AbortController();
    const siblingCall: InspireCall = {
      ...call,
      signal: call.signal ? AbortSignal.any([call.signal, siblingCut.signal]) : siblingCut.signal,
    };
    const [page, total] = await Promise.all([
      requestExport(siblingCall).catch((error: unknown) => {
        siblingCut.abort();
        throw error;
      }),
      this.literatureTotal(params, siblingCall, 'exportCitationsTotal').catch((error: unknown) => {
        siblingCut.abort();
        throw error;
      }),
    ]);
    const offset = (params.page - 1) * params.size;
    return {
      entries: offset < total ? page.slice(0, params.size) : [],
      total,
      truncated: offset + params.size < total,
    };
  }

  // ─── Authors ──────────────────────────────────────────────────────────────

  /**
   * One page of author profiles for a name or identifier (normalize it with
   * `normalizeAuthorId` first). Identifiers route to exact `ids.value:` /
   * `control_number:` queries, anything else to free text. Profiles marked
   * deleted are dropped and counted in `deletedDropped`; `hasMore` is INSPIRE's
   * `links.next`, which counts the raw page, so a dropped profile never ends
   * paging early.
   */
  async searchAuthors(params: AuthorSearchParams, call: InspireCall): Promise<AuthorSearchPage> {
    const route = routeAuthorQuery(params.query);
    const envelope = await this.send(
      '/authors',
      { q: route.q, fields: AUTHOR_FIELDS, size: params.size, page: params.page },
      call,
      'searchAuthors',
      parseSearchEnvelope<RawAuthorMetadata>,
    );
    const live = envelope.hits.hits.filter((hit) => hit.metadata?.deleted !== true);
    return {
      matchedAs: route.matchedAs,
      total: envelope.hits.total,
      hasMore: Boolean(envelope.links?.next),
      authors: live.map(toAuthorProfile),
      deletedDropped: envelope.hits.hits.length - live.length,
    };
  }

  /**
   * Resolves a routed author identifier (`routeAuthorQuery`, never a `name`
   * route) to the profile's recid and name. `undefined` when no profile matches.
   */
  async resolveAuthor(route: AuthorRoute, call: InspireCall): Promise<ResolvedAuthor | undefined> {
    const envelope = await this.send(
      '/authors',
      { q: route.q, fields: 'control_number,name', size: 1 },
      call,
      'resolveAuthor',
      parseSearchEnvelope<RawAuthorMetadata>,
    );
    const hit = envelope.hits.hits[0];
    const recid = readRecid(hit?.metadata?.control_number, hit?.id);
    if (recid === undefined) return;
    return { recid, name: hit?.metadata?.name?.value ?? '' };
  }

  /**
   * INSPIRE's citation summary for a literature query under the given facet
   * filters, and its citations-by-year series. The series facet honors `doc_type`
   * and `subject` but ignores `earliest_date` and `exclude-self-citations`, so with
   * a year bound or the self-citation exclusion set it is not requested (`skipped`,
   * naming those filters). Otherwise both facets are requested in parallel, since
   * one request keeps only its first `facet_name`; the series runs under its own
   * 15 s budget inside the call's. A failure of the summary fails the call and
   * abandons the series. When the summary counts more than `BROAD_SERIES_RECORDS`
   * matches, the series is abandoned `BROAD_SERIES_CUT_MS` after the requests
   * started unless it has landed (`too_broad`). Any other failure of the series
   * returns the summary with the series `failed`; only a cancelled call rethrows.
   */
  async getCitationSummary(
    params: CitationSummaryParams,
    call: InspireCall,
  ): Promise<CitationSummaryLookup> {
    const summaryRequest = () =>
      this.send(
        '/literature/facets',
        {
          q: params.query,
          facet_name: 'citation-summary',
          ...facetParams(params),
          ...(params.excludeSelfCitations ? { 'exclude-self-citations': true } : {}),
        },
        call,
        'getCitationSummary',
        parseCitationSummary,
      );

    const ignoredFilters = seriesIgnoredFilters(params);
    if (ignoredFilters.length > 0) {
      return {
        summary: toCitationSummary(await summaryRequest()),
        series: { status: 'skipped', ignoredFilters },
      };
    }

    const started = Date.now();
    const cut = new AbortController();
    let cutTimer: ReturnType<typeof setTimeout> | undefined;
    const seriesCall: InspireCall = {
      ctx: call.ctx,
      deadline: Math.min(call.deadline, started + CITATIONS_BY_YEAR_BUDGET_MS),
      signal: cut.signal,
    };
    const [summary, series] = await Promise.allSettled([
      summaryRequest().then(
        (raw) => {
          const read = toCitationSummary(raw);
          if (read.matchedRecords > BROAD_SERIES_RECORDS) {
            cutTimer = setTimeout(
              () => cut.abort(),
              Math.max(0, started + BROAD_SERIES_CUT_MS - Date.now()),
            );
          }
          return read;
        },
        (error: unknown) => {
          cut.abort();
          throw error;
        },
      ),
      // Time spent waiting at the gate comes out of the series' own budget.
      this.optionalFacetGate.run(
        () =>
          this.send(
            '/literature/facets',
            {
              q: params.query,
              facet_name: 'citations-by-year',
              ...facetParams({ documentTypes: params.documentTypes, subjects: params.subjects }),
            },
            seriesCall,
            'getCitationsByYear',
            parseCitationsByYear,
          ),
        {
          signal: AbortSignal.any([call.ctx.signal, cut.signal]),
          maxWaitMs: Math.max(0, seriesCall.deadline - started),
        },
      ),
    ]);
    clearTimeout(cutTimer);
    if (summary.status === 'rejected') throw summary.reason;
    if (series.status === 'rejected') {
      if (call.ctx.signal.aborted) throw series.reason;
      if (cut.signal.aborted) {
        call.ctx.log.info('Citations-by-year request cut: the query matches too many records', {
          query: params.query,
          matchedRecords: summary.value.matchedRecords,
        });
        return { summary: summary.value, series: { status: 'too_broad' } };
      }
      call.ctx.log.warning('Citations-by-year request failed; returning the summary without it', {
        query: params.query,
        error: series.reason instanceof Error ? series.reason.message : String(series.reason),
      });
      return { summary: summary.value, series: { status: 'failed' } };
    }
    return {
      summary: summary.value,
      series: { status: 'read', rows: toCitationsByYear(series.value) },
    };
  }

  // ─── Experiments ──────────────────────────────────────────────────────────

  /**
   * One page of experiments, collaborations, and facilities: digits alone look
   * up a recid (`control_number:N`), multi-entry `legacy_name:"…"` / recid `OR`
   * lists normalize bare recids and `OR`, and accented Latin free text searches
   * both the original and ASCII-folded forms. `hasMore` is INSPIRE's `links.next`.
   */
  async searchExperiments(
    params: ExperimentSearchParams,
    call: InspireCall,
  ): Promise<ExperimentSearchPage> {
    const envelope = await this.send(
      '/experiments',
      {
        q: prepareNamedSearchQuery(params.query, 'legacy_name').q,
        fields: EXPERIMENT_FIELDS,
        size: params.size,
        page: params.page,
      },
      call,
      'searchExperiments',
      parseSearchEnvelope<RawExperimentMetadata>,
    );
    return {
      total: envelope.hits.total,
      hasMore: Boolean(envelope.links?.next),
      experiments: envelope.hits.hits.map(toExperimentRecord),
    };
  }

  // ─── Institutions ─────────────────────────────────────────────────────────

  /**
   * One page of institution records in INSPIRE's order: digits alone look up a
   * recid (`control_number:N`), multi-entry `legacy_ICN:"…"` / recid `OR` lists
   * normalize bare recids and `OR`, and accented Latin free text searches both
   * the original and ASCII-folded forms. `hasMore` is INSPIRE's `links.next`.
   */
  async searchInstitutions(
    params: InstitutionSearchParams,
    call: InspireCall,
  ): Promise<InstitutionSearchPage> {
    const envelope = await this.send(
      '/institutions',
      {
        q: prepareNamedSearchQuery(params.query, 'legacy_ICN').q,
        fields: INSTITUTION_FIELDS,
        size: params.size,
        page: params.page,
      },
      call,
      'searchInstitutions',
      parseSearchEnvelope<RawInstitutionMetadata>,
    );
    return {
      total: envelope.hits.total,
      hasMore: Boolean(envelope.links?.next),
      institutions: envelope.hits.hits.map(toInstitutionRecord),
    };
  }

  // ─── HEPData index (INSPIRE `data` collection) ─────────────────────────────

  /** One page of HEPData records from INSPIRE's `data` collection. */
  async searchHepdata(params: HepdataSearchParams, call: InspireCall): Promise<HepdataSearchPage> {
    const envelope = await this.send(
      '/data',
      {
        q: params.query,
        sort: sortParam(params.sort),
        size: params.size,
        page: params.page,
        fields: HEPDATA_SEARCH_FIELDS,
      },
      call,
      'searchHepdata',
      parseSearchEnvelope<RawDataMetadata>,
    );
    return {
      total: envelope.hits.total,
      hasMore: Boolean(envelope.links?.next),
      records: envelope.hits.hits.map(toHepdataRecord),
    };
  }

  // ─── Transport ────────────────────────────────────────────────────────────

  /** One INSPIRE request whose body `parse` reads; see {@link InspireService.request}. */
  private send<T>(
    path: InspirePath,
    params: InspireParams,
    call: InspireCall,
    operation: string,
    parse: (text: string) => T,
    options?: RequestOptions,
  ): Promise<T> {
    return this.request(path, params, call, operation, (response) => parse(response.text), options);
  }

  /**
   * One INSPIRE request inside the call's budget: retry (outside) around the
   * pacer (inside) around fetch + status mapping, with `read` inside the retry
   * so an unreadable response is retried like a failed fetch. `options.exchange`
   * sets the statuses returned to `read` and whether redirects are followed.
   */
  private request<T>(
    path: InspirePath,
    params: InspireParams,
    call: InspireCall,
    operation: string,
    read: (response: BoundedResponse) => T,
    options: RequestOptions = {},
  ): Promise<T> {
    const exchange = options.exchange ?? SEARCH_EXCHANGE;
    const attemptTimeoutMs = options.attemptTimeoutMs ?? ATTEMPT_TIMEOUT_MS;
    const remainingMs = call.deadline - Date.now();
    if (remainingMs <= 0) {
      return Promise.reject(
        timeout(
          `This call's ${CALL_BUDGET_MS / 1000} s budget ran out before INSPIRE could be queried.`,
          {
            operation,
          },
        ),
      );
    }
    const url = buildUrl(path, params);
    // The context binds its own `operation`, which would replace this one under the same key.
    call.ctx.log.debug('INSPIRE request', { inspireOperation: operation, path });
    return withRetry(
      async (attempt) => {
        try {
          const response = await this.pacer.run(
            (signal) => this.exchange(url, signal, call.deadline, exchange, attemptTimeoutMs),
            {
              signal: attempt.signal,
              maxWaitMs: attempt.remainingMs,
            },
          );
          return read(response);
        } catch (error) {
          if (
            options.mapAttemptError &&
            !call.ctx.signal.aborted &&
            !call.signal?.aborted &&
            !attempt.signal.aborted
          ) {
            throw options.mapAttemptError(error);
          }
          throw error;
        }
      },
      {
        operation: `InspireService.${operation}`,
        context: call.ctx,
        // An abandoned request is a caller abort to withRetry: no retry, and the pacer frees its slot.
        signal: call.signal ? AbortSignal.any([call.ctx.signal, call.signal]) : call.ctx.signal,
        deadlineMs: remainingMs,
        maxRetries: options.maxRetries ?? 2,
        baseDelayMs: 1_000,
      },
    );
  }

  /** One HTTP exchange; maps INSPIRE's 400 and 429 onto the shared contract reasons. */
  private async exchange(
    url: string,
    signal: AbortSignal,
    deadline: number,
    { accept, redirect }: ExchangeOptions,
    attemptTimeoutMs = ATTEMPT_TIMEOUT_MS,
  ): Promise<BoundedResponse> {
    const response = await fetchBounded(url, {
      accept,
      fetch: this.fetchImpl,
      headers: { 'User-Agent': this.userAgent },
      maxBytes: MAX_BYTES,
      redirect,
      service: 'INSPIRE',
      signal,
      timeoutMs: Math.max(1, Math.min(attemptTimeoutMs, deadline - Date.now())),
    });
    if (response.status === 400) {
      const message = upstreamMessage(response.text);
      // The framework escapes the raw message once when building content[].
      throw validationError(
        `INSPIRE rejected the request: ${errorText(message).replace(/\s+/g, ' ')}`,
        {
          reason: 'invalid_query',
          upstreamMessage: message,
        },
      );
    }
    if (response.status === 429) {
      const retryAfter = retryAfterSeconds(response.headers);
      throw rateLimited(
        `INSPIRE rate limit reached (15 requests per 5 s per address); retry after ${retryAfter} s.`,
        {
          reason: 'inspire_rate_limited',
          retryAfter,
        },
      );
    }
    return response;
  }
}

// ─── Init / accessor ────────────────────────────────────────────────────────

let _service: InspireService | undefined;

/** Constructs the service; called from `createApp`'s `setup()`. */
export function initInspireService(config: AppConfig): void {
  _service = new InspireService({ version: config.mcpServerVersion });
}

/** The initialized service. Throws when `initInspireService()` has not run. */
export function getInspireService(): InspireService {
  if (!_service) {
    throw new Error('InspireService not initialized — call initInspireService() in setup()');
  }
  return _service;
}

/** Disposes the service's pacers; called from `createApp`'s `teardown()`. */
export function disposeInspireService(): void {
  _service?.dispose();
  _service = undefined;
}
