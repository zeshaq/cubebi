import cube from '@cubejs-client/core';

// The token is a placeholder: cubebi-platform replaces it with a server-signed JWT.
export const cubeApi = cube('via-proxy', { apiUrl: '/cubejs-api/v1' });

async function req(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `${res.status} ${res.statusText}`);
  return data;
}

export const api = {
  get: (u) => req('GET', u),
  post: (u, b) => req('POST', u, b),
  put: (u, b) => req('PUT', u, b),
  del: (u) => req('DELETE', u),
};

let metaPromise;
export function loadMeta(force = false) {
  if (!metaPromise || force) {
    metaPromise = api.get('/cubejs-api/v1/meta').then((m) => m.cubes.filter((c) => c.public !== false));
    metaPromise.catch(() => { metaPromise = undefined; });
  }
  return metaPromise;
}

export function viewOf(query) {
  const first = query?.measures?.[0] || query?.dimensions?.[0] || query?.timeDimensions?.[0]?.dimension;
  return first ? first.split('.')[0] : null;
}
