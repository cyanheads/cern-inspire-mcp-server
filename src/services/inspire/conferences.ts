/**
 * @fileoverview Conference field selection, query composition and normalization.
 * @module services/inspire/conferences
 */

import { isRecid } from './identifiers.js';
import { readRecid, recidOf, titlesOf, trimmedStrings, urls } from './normalize.js';
import type { RawHit, RawUrl } from './types.js';
import type { Subject } from './vocabulary.js';

/** Select individual address and proceedings fields without requesting contacts. */
export const CONFERENCE_FIELDS = [
  'control_number',
  'cnum',
  'titles.title',
  'acronyms',
  'series.name',
  'series.number',
  'opening_date',
  'closing_date',
  'addresses.cities',
  'addresses.country',
  'addresses.country_code',
  'inspire_categories.term',
  'urls.value',
  'urls.description',
  'number_of_contributions',
  'proceedings.control_number',
].join(',');

/** Projected metadata. Historical meetings can lack dates and series numbers. */
export interface RawConferenceMetadata {
  acronyms?: string[];
  addresses?: { cities?: string[]; country?: string; country_code?: string }[];
  closing_date?: string;
  cnum?: string;
  control_number?: number;
  inspire_categories?: { term?: string }[];
  number_of_contributions?: number;
  opening_date?: string;
  proceedings?: { control_number?: number }[];
  series?: { name?: string; number?: number }[];
  titles?: { title?: string }[];
  urls?: RawUrl[];
}

/** At least one query or filter is required by the tool. Both date bounds are inclusive. */
export interface ConferenceSearchParams {
  country?: string | undefined;
  openingFrom?: string | undefined;
  openingTo?: string | undefined;
  page: number;
  query?: string | undefined;
  size: number;
  sort: 'relevance' | 'earliest' | 'latest';
  subjects?: readonly Subject[] | undefined;
}

const CNUM = /^C\d{2}-\d{2}-\d{2}(?:\.\d+)?$/i;

/** Group the complete query before appending filters so an OR cannot escape them. */
export function conferenceQuery(params: ConferenceSearchParams): string {
  const { query, country, openingFrom, openingTo, subjects } = params;
  const clauses: string[] = [];
  if (country) clauses.push(`addresses.country_code:${country}`);
  for (const subject of subjects ?? []) clauses.push(`inspire_categories.term:"${subject}"`);
  if (openingFrom || openingTo) {
    clauses.push(`opening_date:[${openingFrom ?? '*'} TO ${openingTo ?? '*'}]`);
  }
  if (query) {
    const term = isRecid(query)
      ? `control_number:${query}`
      : CNUM.test(query)
        ? `cnum:${query.toUpperCase()}`
        : query;
    clauses.unshift(clauses.length ? `(${term})` : term);
  }
  return clauses.join(' AND ');
}

/** Keep series numbers and cities on the particular series and address that supplied them. */
export function toConferenceRecord(hit: RawHit<RawConferenceMetadata>) {
  const m = hit.metadata ?? {};
  const title = titlesOf(m.titles)[0];
  const cnum = m.cnum?.trim();
  return {
    recid: recidOf(m.control_number, hit.id),
    ...(title && { title }),
    ...(cnum && { cnum, literatureQuery: `publication_info.cnum:${cnum}` }),
    acronyms: trimmedStrings(m.acronyms),
    series: (m.series ?? []).flatMap(({ name, number }) => {
      const entry = {
        ...(name?.trim() && { name }),
        ...(typeof number === 'number' && { number }),
      };
      return entry.name || entry.number !== undefined ? [entry] : [];
    }),
    ...(m.opening_date?.trim() && { openingDate: m.opening_date }),
    ...(m.closing_date?.trim() && { closingDate: m.closing_date }),
    addresses: (m.addresses ?? []).flatMap(({ cities, country, country_code }) => {
      const address = {
        cities: trimmedStrings(cities),
        ...(country?.trim() && { country }),
        ...(country_code?.trim() && { countryCode: country_code }),
      };
      return address.cities.length || address.country || address.countryCode ? [address] : [];
    }),
    subjects: trimmedStrings(m.inspire_categories?.map((item) => item.term)),
    urls: urls(m.urls),
    ...(typeof m.number_of_contributions === 'number' && {
      numberOfContributions: m.number_of_contributions,
    }),
    proceedingsRecids: (m.proceedings ?? []).flatMap((p) => readRecid(p.control_number) ?? []),
  };
}
