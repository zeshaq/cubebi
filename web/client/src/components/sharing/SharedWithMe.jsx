import { reportHref } from '../reportQuery.js';
import { kindLabel, levelLabel } from './sharing.js';

// "Shared with me" (plan 1.6 package 5, step 6): entries built by sharing.js sharedEntries. Absent when empty.
export default function SharedWithMe({ entries }) {
  if (!entries?.length) return null;
  const href = (entry) => (entry.kind === 'folder'
    ? `#/home/${entry.id}`
    : entry.kind === 'dashboard'
      ? `#/dashboards/${entry.id}`
      : reportHref({ id: entry.id }, false));
  return (
    <section className="home-list shared-with-me" aria-label="Shared with me">
      <h2>Shared with me</h2>
      <div className="list">
        {entries.map((entry) => (
          <div key={`${entry.kind}-${entry.id}`} className="list-row">
            <a href={href(entry)} className="list-main">
              <strong>{entry.name}</strong>
              <span className="muted small">{kindLabel(entry.kind)} · {levelLabel(entry.level)}</span>
            </a>
          </div>
        ))}
      </div>
    </section>
  );
}
