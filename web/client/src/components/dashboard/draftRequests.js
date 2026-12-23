function positive(value, name) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new TypeError(`${name} must be a positive integer`);
  return value;
}

export function draftRequest(id, revision, request) {
  positive(id, 'id');
  positive(revision, 'revision');
  return { method: 'PUT', path: `/api/dashboards/${id}/draft`, body: { revision, change: request } };
}

export function publishRequest(id, revision) {
  positive(id, 'id');
  positive(revision, 'revision');
  return { method: 'POST', path: `/api/dashboards/${id}/publish`, body: { revision } };
}

export function restoreRequest(id, revision, number) {
  positive(id, 'id');
  positive(revision, 'revision');
  positive(number, 'number');
  return { method: 'POST', path: `/api/dashboards/${id}/restore`, body: { revision, number } };
}
