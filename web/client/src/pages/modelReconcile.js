// Keep the comparison within draftDiff's exact square diff budget.
const MAX_LINES = 446;

export function reconcileDraft(base, local, latest) {
  const [original, mine, theirs] = [base, local, latest].map(text => text.replaceAll('\r\n', '\n'));
  if (mine === theirs || theirs === original) return mine;
  if (mine === original) return theirs;

  // Keep the trailing empty line so a final newline is a real change.
  const drafts = [original, mine, theirs].map(text => text.split('\n', MAX_LINES + 1));
  const [before, left, right] = drafts;
  if (before.length > MAX_LINES || left.length !== before.length || right.length !== before.length) {
    return null;
  }

  // A line seen at different positions could be a move or a repeated edit.
  // Unchanged repetitions are harmless unless an edit touches one of them.
  const positions = new Map();
  for (const lines of drafts) {
    lines.forEach((line, index) => {
      if (!positions.has(line)) positions.set(line, index);
      else if (positions.get(line) !== index) positions.set(line, -1);
    });
  }

  const result = [];
  for (let i = 0; i < before.length; i++) {
    const old = before[i];
    if (left[i] !== old && right[i] !== old && left[i] !== right[i]) return null;
    const next = left[i] === old ? right[i] : left[i];
    if (next !== old) {
      if (positions.get(old) !== i || positions.get(next) !== i) return null;
      // Leave changed mapping keys, indentation and blank lines to manual review.
      if (!old.trim() || !next.trim() || anchor(old) !== anchor(next)) return null;
    }
    result.push(next);
  }
  return result.join('\n');
}

function anchor(line) {
  const colon = line.indexOf(':');
  return colon < 0 ? line.match(/^\s*/)[0] : line.slice(0, colon + 1);
}
