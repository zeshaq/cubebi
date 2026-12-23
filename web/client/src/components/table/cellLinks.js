// Cell kinds and image data addresses only. No judgement of an address here:
// that is readOutsideLink. Kinds come from the model alone, never from a value.
export function cellKind(column, sql) {
  if (sql) return 'text';
  const format = column?.meta?.format || column?.format;
  if (format === 'link' || (format && typeof format === 'object' && format.type === 'link')) return 'link';
  if (format === 'imageUrl') return 'image';
  return 'text';
}

const IMAGE_PATTERN = /^data:image\/(?:png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

export function safeImage(value) {
  if (typeof value !== 'string' || value.length > 65536) return null;
  const match = IMAGE_PATTERN.exec(value);
  if (!match) return null;
  const payload = match[1];
  if (payload.length < 4 || payload.length % 4 !== 0) return null;
  return value;
}

export function pageLinkQuery(member, linkMember, values) {
  if (typeof member !== 'string' || member === '' || typeof linkMember !== 'string' || linkMember === '') return null;
  if (!Array.isArray(values)) return null;
  const seen = new Set();
  const unique = [];
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    if (seen.has(value)) continue;
    seen.add(value);
    unique.push(value);
    if (unique.length >= 200) break;
  }
  if (!unique.length) return null;
  return {
    dimensions: [member, linkMember],
    filters: [{ member, operator: 'equals', values: unique }],
    limit: 401,
  };
}

export function linkIndex(rows, dimension, member) {
  const index = new Map();
  const ambiguous = new Set();
  if (!Array.isArray(rows) || typeof dimension !== 'string' || dimension === ''
    || typeof member !== 'string' || member === '') return index;
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const value = row[dimension];
    const address = row[member];
    if (value === null || value === undefined || value === '' || typeof value === 'object') continue;
    if (typeof address !== 'string' || address === '') continue;
    if (ambiguous.has(value)) continue;
    if (!index.has(value)) {
      index.set(value, address);
    } else if (index.get(value) !== address) {
      index.delete(value);
      ambiguous.add(value);
    }
  }
  return index;
}
