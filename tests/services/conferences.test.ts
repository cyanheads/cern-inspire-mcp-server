/**
 * @fileoverview Conference projection, routing, and record identity over the production transport.
 * @module tests/services/conferences.test
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyBody, hit, jsonResponse, searchBody } from '../fixtures/inspire-upstream.js';
import { type ServiceHarness, startHarness, stopHarness } from '../fixtures/service-harness.js';

describe('InspireService.searchConferences', () => {
  let h: ServiceHarness;
  beforeEach(() => {
    h = startHarness();
  });
  afterEach(stopHarness);

  it.each([
    ['2107617', 'control_number:2107617'],
    ['2024', 'control_number:2024'],
    ['ICHEP 2024', 'ICHEP 2024'],
    ['C24-07-17', 'cnum:C24-07-17'],
    ['C22-07-06', 'cnum:C22-07-06'],
    ['c22-07-06.1', 'cnum:C22-07-06.1'],
    ['C26-10-05.10', 'cnum:C26-10-05.10'],
    ['C60-00-00.1', 'cnum:C60-00-00.1'],
    ['C22-07-06.1 conference', 'C22-07-06.1 conference'],
    ['"C24-07-17"', '"C24-07-17"'],
    [
      'control_number:1388546 OR acronyms:/ICHEP.*/',
      'control_number:1388546 OR acronyms:/ICHEP.*/',
    ],
  ])('sends %s in one projected request', async (query, q) => {
    h.route('/conferences', jsonResponse(emptyBody()));
    const result = await h.service.searchConferences(
      { query, sort: 'relevance', size: 10, page: 1 },
      h.call(),
    );
    expect(result).toMatchObject({ conferences: [], total: 0, hasMore: false });
    expect(h.requests).toHaveLength(1);
    expect(Object.fromEntries(h.requests[0]!.params)).toEqual({
      q,
      size: '10',
      page: '1',
      fields:
        'control_number,cnum,titles.title,acronyms,series.name,series.number,opening_date,closing_date,addresses.cities,addresses.country,addresses.country_code,inspire_categories.term,urls.value,urls.description,number_of_contributions,proceedings.control_number',
    });
  });

  it('fails an unreadable identity instead of dropping that conference', async () => {
    h.route('/conferences', jsonResponse(searchBody([hit({}, 'x')])));
    await expect(
      h.service.searchConferences({ query: 'ICHEP', sort: 'latest', size: 1, page: 1 }, h.call()),
    ).rejects.toMatchObject({ data: { reason: 'upstream_unreadable' } });
  });
});
