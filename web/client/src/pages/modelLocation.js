export function modelLocation(message, yaml) {
  if (typeof message !== 'string' || typeof yaml !== 'string') return null;
  const match = /^Line ([1-9]\d*), column ([1-9]\d*)\. (?=\S)/.exec(message);
  if (!match) return null;
  const line = Number(match[1]);
  const column = Number(match[2]);
  if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column)) return null;

  // Textarea selection offsets count UTF-16 code units with normalized newlines.
  const text = yaml.replace(/\r\n?/g, '\n');
  let start = 0;
  for (let current = 1; current < line; current++) {
    const newline = text.indexOf('\n', start);
    if (newline === -1) return null;
    start = newline + 1;
  }
  const newline = text.indexOf('\n', start);
  const end = newline === -1 ? text.length : newline;
  if (column - 1 > end - start) return null;
  return { line, offset: start + (column - 1) };
}
