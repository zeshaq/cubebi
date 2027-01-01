// A large replacement can have tens of thousands of short lines. Bound the
// highlighted elements and keep the complete source in one text node.
export default function DraftChanges({ diff, label = 'YAML line changes' }) {
  const rows = [];
  let before = 0;
  let after = 0;
  for (const { kind, text } of diff.lines) {
    if (kind !== 'add') before++;
    if (kind !== 'remove') after++;
    if (kind === 'same') continue;
    const number = kind === 'add' ? after : before;
    rows.push(<span className={`model-history-${kind}`} key={rows.length}>
      {kind === 'add' ? '+ ' : '− '}{number}{'  '}{text}
    </span>);
    if (rows.length === 200) break;
  }
  return <>
    {diff.simplified && <p className="muted small">Simplified comparison for a large change.</p>}
    {diff.added + diff.removed > rows.length &&
      <p className="muted small">Showing the first {rows.length} line changes. See the full YAML for the rest.</p>}
    <pre tabIndex={0} aria-label={label}>{rows}</pre>
  </>;
}
