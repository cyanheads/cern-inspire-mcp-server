/** @fileoverview Installs a projected recid presence response ahead of the selected literature query. */

import { jsonResponse, literaturePage } from './inspire-upstream.js';
import type { ServiceHarness } from './service-harness.js';

/** The positive lookup for these recids returns those exact IDs, without fallback metadata. */
export function routeIndexedRecids(h: ServiceHarness, ...ids: number[]): void {
  const query = ids.map((id) => `recid:${id}`).join(' or ');
  h.route('/literature', jsonResponse(literaturePage(ids.map((id) => ({ control_number: id })))), {
    when: (params) => params.get('fields') === 'control_number' && params.get('q') === query,
  });
}
