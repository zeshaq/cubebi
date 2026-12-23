import type { ContentFile } from './contentFile.js';

const REPORT_KEYS = ['uid', 'name', 'description', 'queryKind', 'query', 'viz'] as const;

const pad = (level: number): string => '  '.repeat(level);

/** Unicode code point order: the order of the UTF-8 bytes, not JavaScript's default sort. */
const byUtf8 = (a: string, b: string): number => Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));

function dump(value: unknown, level: number, order?: readonly string[]): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    return `[\n${value.map((item) => `${pad(level + 1)}${dump(item, level + 1)}`).join(',\n')}\n${pad(level)}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0) return '{}';
  const ordered = order
    ? [...order.filter((key) => Object.hasOwn(record, key)), ...keys.filter((key) => !order.includes(key)).sort(byUtf8)]
    : keys.sort(byUtf8);
  return `{\n${ordered
    .map((key) => `${pad(level + 1)}${JSON.stringify(key)}: ${dump(record[key], level + 1)}`)
    .join(',\n')}\n${pad(level)}}`;
}

/** The one way to write a content file (F1): fixed key order at the top, UTF-8 key order elsewhere, reports by uid. */
export function canonicalContent(file: ContentFile): string {
  const reports = [...file.reports].sort((a, b) => byUtf8(a.uid, b.uid));
  const reportsText =
    reports.length === 0
      ? '[]'
      : `[\n${reports.map((report) => `${pad(2)}${dump(report, 2, REPORT_KEYS)}`).join(',\n')}\n${pad(1)}]`;
  return (
    '{\n' +
    [
      `  "format": ${JSON.stringify(file.format)}`,
      `  "formatVersion": ${JSON.stringify(file.formatVersion)}`,
      `  "dashboard": ${dump(file.dashboard, 1, ['uid', 'document'])}`,
      `  "reports": ${reportsText}`,
    ].join(',\n') +
    '\n}\n'
  );
}
