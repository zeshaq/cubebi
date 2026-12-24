function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// A quoted JSON string is a YAML scalar. It cannot add another frontmatter
// key, even for names such as "true" or questions containing ':' or '#'.
export function certifyAnswer(name, userRequest, query) {
  if (typeof name !== 'string' || !/^[a-z0-9-]{1,80}$/.test(name) ||
      typeof userRequest !== 'string' || !userRequest.trim() || userRequest.length > 500 ||
      /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(userRequest) ||
      !isPlainObject(query) ||
      ![query.measures, query.dimensions].some(list => Array.isArray(list) && list.length) ||
      ![query.measures, query.dimensions].every(list => list === undefined || Array.isArray(list) &&
        list.every(v => typeof v === 'string' && v.trim() && !/[\p{Cc}\p{Cs}]/u.test(v)))) throw new Error('Invalid example');
  const json = JSON.stringify(query, null, 2).replaceAll('`', '\\u0060')
    .replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  if (/[\x7f-\x9f]/.test(json)) throw new Error('Control character in query');
  const markdown = ['---', 'name: ' + JSON.stringify(name), 'user_request: ' + JSON.stringify(userRequest.trim()),
    '---', '```json', json, '```', ''].join('\n');
  if (new TextEncoder().encode(markdown).length > 16384) throw new Error('Example exceeds 16 KiB');
  return markdown;
}
