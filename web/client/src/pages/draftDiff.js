const MAX_CELLS = 200_000;

function sourceLines(source) {
  const normalized = source.replaceAll('\r\n', '\n');
  const text = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized;
  return text === '' ? [] : text.split('\n');
}

export function draftDiff(before, after) {
  const left = sourceLines(before);
  const right = before === after ? left : sourceLines(after);
  const lines = [];
  let added = 0;
  let removed = 0;
  let i = 0;
  let j = 0;
  let endLeft = left.length;
  let endRight = right.length;

  while (i < endLeft && j < endRight && left[i] === right[j]) {
    lines.push({ kind: 'same', text: left[i++] });
    j++;
  }
  while (endLeft > i && endRight > j && left[endLeft - 1] === right[endRight - 1]) {
    endLeft--;
    endRight--;
  }

  const rows = endLeft - i;
  const cols = endRight - j;
  const stride = cols + 1;
  const cells = (rows + 1) * stride;
  const simplified = rows > 0 && cols > 0 && cells > MAX_CELLS;
  if (rows && cols && !simplified) {
    // Longest common subsequence lengths for each pair of remaining suffixes.
    // The cell limit keeps the shorter dimension well within Uint16 range.
    const lengths = new Uint16Array(cells);
    for (let r = rows - 1; r >= 0; r--) {
      for (let c = cols - 1; c >= 0; c--) {
        const k = r * stride + c;
        lengths[k] = left[i + r] === right[j + c]
          ? 1 + lengths[k + stride + 1]
          : Math.max(lengths[k + stride], lengths[k + 1]);
      }
    }

    let k = 0;
    while (i < endLeft && j < endRight) {
      if (left[i] === right[j]) {
        lines.push({ kind: 'same', text: left[i++] });
        j++;
        k += stride + 1;
      } else if (lengths[k + stride] >= lengths[k + 1]) {
        lines.push({ kind: 'remove', text: left[i++] });
        removed++;
        k += stride;
      } else {
        lines.push({ kind: 'add', text: right[j++] });
        added++;
        k++;
      }
    }
  }

  // Also handles one-sided edits and the entire oversized middle block.
  while (i < endLeft) {
    lines.push({ kind: 'remove', text: left[i++] });
    removed++;
  }
  while (j < endRight) {
    lines.push({ kind: 'add', text: right[j++] });
    added++;
  }
  while (i < left.length) lines.push({ kind: 'same', text: left[i++] });
  return { lines, added, removed, simplified };
}
