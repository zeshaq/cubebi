export function chatSlash(text, skills) {
  if (typeof text !== 'string' || text[0] !== '/') return null;
  const isSpace = ch => ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v';
  let end = 1;
  while (end < text.length && !isSpace(text[end])) end++;
  const prefix = text.slice(1, end);
  let start = end;
  while (start < text.length && isSpace(text[start])) start++;
  const list = Array.isArray(skills) ? skills : [];
  const matches = list.filter(skill => skill && typeof skill.name === 'string' && skill.name.startsWith(prefix));
  const selected = matches.some(skill => skill.name === prefix) ? prefix : '';
  return { matches, selected, rest: text.slice(start) };
}
