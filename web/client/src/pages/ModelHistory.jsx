import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import { draftDiff } from './draftDiff.js';
import './ModelHistory.css';

function validPage(data, before) {
  if (!Array.isArray(data?.revisions) || data.revisions.length > 20) return false;
  const { revisions, nextBefore } = data;
  let limit = before ?? Infinity;
  for (const entry of revisions) {
    if (!entry || typeof entry !== 'object') return false;
    const { revision, author, createdAt } = entry;
    if (!Number.isSafeInteger(revision) || revision < 1 || revision >= limit ||
        (author !== null && typeof author !== 'string') ||
        typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt))) return false;
    limit = revision;
  }
  return nextBefore === null || (revisions.length > 0 && Number.isSafeInteger(nextBefore) &&
    nextBefore === limit);
}

// A large replacement can have tens of thousands of short lines. Bound the
// highlighted elements and keep the complete source in one text node.
function Changes({ diff }) {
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
      <p className="muted small">Showing the first {rows.length} line changes. The complete revision is below.</p>}
    <pre tabIndex={0} aria-label="YAML line changes">{rows}</pre>
  </>;
}

function Review({ selected, savedYaml, revision, disabled, onUse }) {
  const heading = useRef(null);
  const changed = selected.yaml !== savedYaml;
  const baseline = revision ? `saved revision ${revision}` : 'the original YAML';
  const diff = useMemo(() => changed ? draftDiff(savedYaml, selected.yaml) : null,
    [changed, savedYaml, selected.yaml]);

  useEffect(() => {
    heading.current.focus();
  }, [selected]);

  return (
    <section className="model-history-review">
      <h3 ref={heading} tabIndex={-1}>Revision {selected.revision}</h3>
      {changed ? <>
        <p>YAML lines compared with {baseline} · +{diff.added} added · −{diff.removed} removed</p>
        <Changes diff={diff} />
      </> : <p>Identical to {baseline}.</p>}
      <details>
        <summary>Revision {selected.revision} YAML</summary>
        <pre tabIndex={0} aria-label={`Revision ${selected.revision} YAML`}>{selected.yaml}</pre>
      </details>
      {changed && selected.revision < revision && <>
        <p className="muted small">This replaces the editor text with an unsaved draft. Nothing is saved or deployed.</p>
        <Button disabled={disabled} onClick={() => {
          if (!disabled) onUse(selected);
        }}>Use this revision</Button>
      </>}
    </section>
  );
}

function HistoryPanel({ path, savedYaml, revision, disabled, onUse }) {
  const [page, setPage] = useState(null);
  const [ahead, setAhead] = useState(false);
  const [selected, setSelected] = useState(null);
  const [pending, setPending] = useState({ starts: [] });
  const [failure, setFailure] = useState(null);
  const blocked = !!disabled || !!pending;

  useEffect(() => {
    if (!pending || disabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    const { starts, number } = pending;
    const before = starts?.at(-1);
    const query = number ? '?revision=' + number : '?history=1' + (before ? '&before=' + before : '');
    api.get(path + query, { signal, cancelOnAbort: true }).then(data => {
      if (signal.aborted) return;
      if (number) {
        if (data?.revision !== number || typeof data.yaml !== 'string' ||
            (number === revision && data.yaml !== savedYaml)) {
          throw new Error('Revision data does not match. Reload the latest draft and try again.');
        }
        setSelected({ revision: number, yaml: data.yaml });
      } else {
        if (!validPage(data, before)) throw new Error('Invalid revision history. Try again.');
        if (data.revisions.some(entry => entry.revision > revision)) setAhead(true);
        setPage({ starts, revisions: data.revisions, nextBefore: data.nextBefore });
      }
    }).catch(error => {
      if (signal.aborted) return;
      const refused = error.status === 401 || error.status === 403 || isRoleRefusal(error.message);
      if (refused || error.status === 404) setPage(null);
      setFailure({ refused, message: error.message, request: pending });
    }).finally(() => {
      if (!signal.aborted) setPending(null);
    });
    return () => controller.abort();
  }, [pending, disabled, path, revision, savedYaml]);

  function request(next) {
    if (blocked) return;
    setFailure(null);
    setSelected(null);
    setPending(next);
  }

  return (
    <div className="model-history-panel">
      {ahead && <p role="alert">A newer draft is available. Copy any edits you want to keep, then use Reload latest before using a revision.</p>}
      <div role="status">{pending && (disabled ? 'History paused.' :
        pending.number ? `Loading revision ${pending.number}…` : 'Loading revision history…')}</div>
      {failure && (failure.refused ? <NoAccess compact /> : <>
        <p role="alert">{failure.message || 'Could not load revision history.'}</p>
        <Button disabled={blocked} onClick={() => request(page ? failure.request : { starts: [] })}>Retry</Button>
      </>)}
      {page && <>
        {(page.starts.length > 0 || page.nextBefore !== null) &&
          <nav className="model-editor-pages" aria-label="Revision history">
            <Button disabled={blocked || !page.starts.length}
              onClick={() => request({ starts: page.starts.slice(0, -1) })}>Newer</Button>
            <span role="status">Page {page.starts.length + 1}</span>
            <Button disabled={blocked || page.nextBefore === null}
              onClick={() => request({ starts: [...page.starts, page.nextBefore] })}>Older</Button>
          </nav>}
        {page.revisions.length ? <ul key={page.starts.length} role="list" tabIndex={0} aria-label="Saved revisions">
          {page.revisions.map(entry => (
            <li key={entry.revision} aria-current={selected?.revision === entry.revision ? "true" : undefined}>
              <div>
                <strong>Revision {entry.revision}</strong> · <bdi>{entry.author?.trim() || 'Unknown author'}</bdi>
                <time className="muted small" dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
              </div>
              <Button disabled={blocked} aria-label={`Review revision ${entry.revision}`}
                onClick={() => request({ number: entry.revision })}>Review</Button>
            </li>
          ))}
        </ul> : <p role="status">{page.starts.length ? 'No older revisions.' : 'No saved revisions yet.'}</p>}
      </>}
      {selected && <Review key={selected.revision} selected={selected} savedYaml={savedYaml} revision={revision}
        disabled={blocked || ahead} onUse={onUse} />}
    </div>
  );
}

export default function ModelHistory({ path, savedYaml, revision, disabled, onUse }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="model-history" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
      <summary>Revision history</summary>
      {open && <HistoryPanel path={path} savedYaml={savedYaml} revision={revision}
        disabled={disabled} onUse={selection => {
          if (onUse(selection)) setOpen(false);
        }} />}
    </details>
  );
}
