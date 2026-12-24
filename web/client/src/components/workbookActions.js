import { addWidth } from './dashboardChanges.js';
import { draftRequest } from './dashboard/draftRequests.js';

// Allowlist the saved definition. Never reuse placement, sharing, IDs or ownership.
export function reportCopy(report, name) {
  const { description, query, query_kind, viz } = report;
  if (query == null) throw new Error('You cannot copy this report.');
  return { name: name.trim(), description: description ?? '', query, query_kind, viz };
}

// The draft may have changed since the picker loaded. Get its revision at
// confirmation and let the server reject any intervening change.
export async function addToDraft(api, dashboardId, report, options) {
  const path = '/api/dashboards/' + dashboardId;
  const latest = await api.get(path + '/draft', options);
  if (options?.signal?.aborted) return;
  const request = draftRequest(dashboardId, latest.revision, {
    method: 'POST', path: path + '/items', body: { report_id: report.id, width: addWidth(report) },
  });
  return api.put(request.path, request.body, options);
}
