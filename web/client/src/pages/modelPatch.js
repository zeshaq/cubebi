import { draftDiff } from './draftDiff.js';

const MAX_BYTES = 64 * 1024;
const PREFIX = { same: ' ', remove: '-', add: '+' };

function validSource(source) {
  return typeof source === 'string' && source.length > 0 && source.length <= MAX_BYTES
    && !source.includes('\0') && !/[\uD800-\uDFFF]/u.test(source)
    && new TextEncoder().encode(source).length <= MAX_BYTES;
}

// Tag every line before diffing so CRs, empty lines and the final LF survive
// draftDiff's normalization. Only the last character of each line is a tag.
function tagged(source) {
  return source.replaceAll('\n', 'L\n') + (source.endsWith('\n') ? '' : 'N');
}

export function modelPatch(view, original, exported) {
  if ((view !== 'sales' && view !== 'orders_overview')
      || !validSource(original) || !validSource(exported)) {
    throw new Error('Invalid model patch input');
  }
  if (original === exported) return null;

  const path = 'cube/model/views/' + view + '.yml';
  const { lines, added, removed } = draftDiff(tagged(original), tagged(exported));
  const patch = [
    'diff --git a/' + path + ' b/' + path,
    '--- a/' + path,
    '+++ b/' + path,
    '@@ -1,' + (lines.length - added) + ' +1,' + (lines.length - removed) + ' @@',
  ];
  for (const { kind, text } of lines) {
    patch.push(PREFIX[kind] + text.slice(0, -1));
    if (text.endsWith('N')) patch.push('\\ No newline at end of file');
  }
  return patch.join('\n') + '\n';
}
