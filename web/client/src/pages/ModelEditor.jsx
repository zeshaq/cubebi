import { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import Field from '../ui/Field.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import ModelReview from './ModelReview.jsx';
import ModelHistory from './ModelHistory.jsx';
import ModelConflict from './ModelConflict.jsx';
import DraftQueryPreview from './DraftQueryPreview.jsx';
import { modelLocation } from './modelLocation.js';
import { modelPatch } from './modelPatch.js';
import './ModelEditor.css';

const views = ['sales', 'orders_overview'];

function revealLocation(input, { line, offset }) {
  input.focus();
  input.setSelectionRange(offset, offset);
  // Selection alone doesn't reliably scroll a textarea. Measure the unwrapped
  // line prefix with the editor's font and tab stops, including wide characters.
  const style = window.getComputedStyle(input);
  const prefix = document.createElement('span');
  prefix.className = 'model-editor-measure';
  const before = input.value.slice(0, offset);
  prefix.textContent = before.slice(before.lastIndexOf('\n') + 1);
  input.after(prefix);
  const width = prefix.getBoundingClientRect().width;
  prefix.remove();
  input.scrollLeft = width + parseFloat(style.paddingLeft) - input.clientWidth / 2;
  input.scrollTop = (line - 0.5) * parseFloat(style.lineHeight)
    + parseFloat(style.paddingTop) - input.clientHeight / 2;
  input.scrollIntoView({ block: 'center', inline: 'nearest' });
}

function downloadFile(file, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ImpactFields({ label, fields }) {
  if (!Array.isArray(fields) || fields.length === 0) return null;
  return <div><span className="muted small">{label} </span><code>{fields.join(', ')}</code></div>;
}

function AffectedItem({ kind, id, details }) {
  const sql = kind === 'sql-review';
  const name = sql ? 'SQL report' : kind;
  const label = <code>{name} #{id}</code>;
  if (!details && !sql) return <li>{label}</li>;

  const {
    members, formulaMembers, topNMembers, possibleMembers,
    activeDeliveries, reportId, sqlReportIds, sqlReportCount,
  } = details ?? {};
  const reviewIds = kind === 'dashboard' && Array.isArray(sqlReportIds)
    ? sqlReportIds.filter(value => Number.isSafeInteger(value) && value > 0)
    : [];
  const moreReports = Number.isSafeInteger(sqlReportCount) ? sqlReportCount - reviewIds.length : 0;
  const alert = kind === 'alert';
  const targetId = alert ? reportId : id;
  let href;
  if (Number.isSafeInteger(targetId) && targetId > 0) {
    if (kind === 'report' || sql || alert) href = `#/reports/${targetId}`;
    if (kind === 'dashboard') href = `#/dashboards/${targetId}`;
  }

  return (
    <li>
      <span>
        {(!href || alert) && label}
        {alert && href && ' · '}
        {href && <a href={href} target="_blank" rel="noopener noreferrer"
          aria-label={`${alert ? 'report' : name} #${targetId} (opens in a new tab)`}>
          {alert ? <code>report #{targetId}</code> : label}
        </a>}
      </span>
      <div>
        {sql ? <>
          <strong>Review SQL</strong>
          {Array.isArray(possibleMembers) && possibleMembers.length > 0 &&
            <span className="small"> · Possible fields <code>{possibleMembers.join(', ')}</code></span>}
        </> : <>
          <ImpactFields label="Matched" fields={members} />
          {kind === 'report' && <>
            <ImpactFields label="Used in formulas" fields={formulaMembers} />
            <ImpactFields label="Used in Top N" fields={topNMembers} />
          </>}
          <ImpactFields label="Unconfirmed fields" fields={possibleMembers} />
        </>}
        {reviewIds.length > 0 && <div className="small">
          <strong>Review SQL</strong>
          {reviewIds.map(reviewId => (
            <span key={reviewId}> · <a href={`#/reports/${reviewId}`} target="_blank" rel="noopener noreferrer"
              aria-label={`report #${reviewId} (opens in a new tab)`}>
              <code>report #{reviewId}</code>
            </a></span>
          ))}
          {moreReports > 0 && <span> · +{moreReports} more</span>}
        </div>}
      </div>
      {Number.isSafeInteger(activeDeliveries) && activeDeliveries > 0 &&
        <strong className="small">{activeDeliveries} active {activeDeliveries === 1 ? 'delivery' : 'deliveries'}</strong>}
    </li>
  );
}

function Impact({ result, starts, busy, onPage }) {
  const { certified, affected, affectedDetails, affectedNext, affectedTruncated } = result;
  const page = starts.length + 1;
  const groups = [
    ['Removed members', result.removed],
    ['Added members', result.added],
  ];
  return (
    <section className="card">
      <h2>Change impact</h2>
      {result.removed.length > 0 && <p>
        Content matches include published dashboards, drafts and controls.
        Check formulas manually, even when no matches are listed. Unconfirmed fields may be text matches.
        Check each SQL report and the dashboard tiles that use it.
        Possible fields are hints and may be incomplete or missing.
      </p>}
      <section className="model-editor-certified" aria-labelledby="certified-heading">
        <h3 id="certified-heading">Certified queries</h3>
        {certified ? <>
          <p>Checked {certified.checked} public {certified.checked === 1 ? 'example' : 'examples'} across both shipped views.
            {certified.checked > 0 && !certified.affected.length && ' None of the checked examples would lose members.'}</p>
          {certified.affected.length > 0 && <ul>
            {certified.affected.map(({ name, members }) => (
              <li key={name}><code>{name}</code> would lose <code>{members.join(', ')}</code>.</li>
            ))}
          </ul>}
          {certified.reviewRequired && <p>Other shipped examples need offline review.</p>}
        </> : <p>Results are unavailable. Review the shipped examples manually.</p>}
        <p>Only shipped examples are indexed. Check local examples offline and review external uses separately.</p>
      </section>
      {affectedTruncated && !affectedNext && page === 1 && <p role="status">
        Only the first {affected.length} matches are shown. Review the remaining content before deploying.
      </p>}
      <div className="model-editor-impact">
        {groups.map(([title, items]) => (
          <div key={title}>
            <h3>{title} ({items.length})</h3>
            {items.length ? <ul>{items.map(item => <li key={item}><code>{item}</code></li>)}</ul>
              : <span className="muted">None</span>}
          </div>
        ))}
        <section className="model-editor-matches" aria-labelledby="affected-heading">
          <h3 id="affected-heading">Affected content ({affected.length}{affectedTruncated ? '+' : ''})</h3>
          {(page > 1 || affectedNext) && <nav className="model-editor-pages" aria-label="Affected content">
            <Button disabled={busy || page === 1} onClick={() => onPage(starts.slice(0, -1))}>Previous</Button>
            <span role="status">Page {page}</span>
            {affectedNext && <Button disabled={busy} onClick={() => onPage([...starts, affectedNext])}>Next</Button>}
          </nav>}
          {affected.length ? <ul role="list" key={page} className="model-editor-affected" tabIndex={0} aria-labelledby="affected-heading">
            {affected.map(({ kind, id }) => (
              <AffectedItem key={`${kind}-${id}`} kind={kind} id={id} details={affectedDetails?.[`${kind}:${id}`]} />
            ))}
          </ul> : page > 1 ? <p role="status">No matches remain on this page. Use Previous to review earlier matches.</p>
            : <span className="muted">None</span>}
        </section>
      </div>
    </section>
  );
}

export default function ModelEditor({ draftGuard, tellUnsaved }) {
  const [name, setName] = useState(views[0]);
  const [attempt, setAttempt] = useState(0);
  const [draft, setDraft] = useState(null);
  const [yaml, setYaml] = useState('');
  const [result, setResult] = useState(null);
  const [starts, setStarts] = useState([]);
  const [busy, setBusy] = useState('Loading draft…');
  const [message, setMessage] = useState('');
  const [downloaded, setDownloaded] = useState(null);
  const [error, setError] = useState(null);
  const [location, setLocation] = useState(null);
  const [stale, setStale] = useState(false);
  const [newer, setNewer] = useState(null);
  const controller = useRef(null);
  const editor = useRef(null);
  const path = `/api/admin/model-drafts/${name}`;
  const dirty = draft && yaml !== draft.yaml;
  const saved = draft && draft.saved && !dirty;

  useEffect(() => {
    const request = new AbortController();
    controller.current = request;
    const { signal } = request;
    api.get(path, { signal, cancelOnAbort: true }).then(data => {
      if (signal.aborted) return;
      setDraft({ ...data, saved: data.revision > 0 });
      setYaml(data.yaml);
      setNewer(null);
      setStale(false);
    }).catch(e => {
      if (!signal.aborted) setError(e.message);
    }).finally(() => {
      if (!signal.aborted) setBusy('');
    });
    return () => request.abort();
  }, [path, attempt]);

  useEffect(() => {
    if (!dirty) return;
    const guard = {
      source: window.location.hash,
      entry: window.navigation?.currentEntry?.key,
      check: () => window.confirm('Discard unsaved changes to the view draft?'),
    };
    draftGuard.current = guard;
    tellUnsaved('model-editor', true);
    function warn(event) {
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      if (draftGuard.current === guard) draftGuard.current = null;
      tellUnsaved('model-editor', false);
    };
  }, [dirty, draftGuard, tellUnsaved]);

  function clearFeedback() {
    setDownloaded(null);
    setResult(null);
    setStarts([]);
    setMessage('');
    setError(null);
    setLocation(null);
  }

  function load(next) {
    if (busy || (dirty && !window.confirm(`Discard unsaved changes to views/${name}.yml?`))) return;
    clearFeedback();
    setBusy('Loading draft…');
    // Keep local edits available if reloading a conflicting revision fails.
    if (next !== name) {
      setDraft(null);
      setYaml('');
      setNewer(null);
      setStale(false);
      setName(next);
    } else {
      setAttempt(n => n + 1);
    }
  }

  function useRevision(selected) {
    if (busy || stale || !draft || selected.revision >= draft.revision) return;
    if (dirty && !window.confirm(`Discard unsaved edits and use revision ${selected.revision}?`)) return;
    clearFeedback();
    setYaml(selected.yaml);
    setMessage(`Revision ${selected.revision} loaded as unsaved text. Validate the changes before saving.`);
    editor.current?.focus();
    return true;
  }

  async function compareLatest() {
    if (busy || !stale || !dirty || newer) return;
    const { signal } = controller.current;
    setError(null);
    setBusy('Loading the newer draft…');
    try {
      const data = await api.get(path, { signal, cancelOnAbort: true });
      if (signal.aborted) return;
      if (!Number.isSafeInteger(data?.revision) || data.revision <= draft.revision ||
          typeof data.original !== 'string' || data.original !== draft.original ||
          typeof data.yaml !== 'string' || !data.yaml.trim() || data.yaml.length > 65536) {
        setError('Could not confirm a newer revision of this view. Copy your edits before reloading.');
        return;
      }
      setNewer({ original: data.original, yaml: data.yaml, revision: data.revision });
    } catch (e) {
      if (!signal.aborted) setError(e.status === 401 || e.status === 403 || isRoleRefusal(e.message)
        ? 'You do not have access to the newer draft.' : 'Could not load the newer draft. Try again.');
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  function useReviewed(latest, reviewed) {
    if (busy || !stale || newer !== latest) return;
    clearFeedback();
    setDraft({ ...latest, saved: true });
    setYaml(reviewed);
    setStale(false);
    setNewer(null);
    setMessage(reviewed === latest.yaml ? 'Loaded the saved revision.'
      : `Review based on revision ${latest.revision}. Validate the unsaved changes before saving.`);
    editor.current?.focus();
  }

  async function submit(action, nextStarts = [], review) {
    const exporting = action === 'download' || action === 'patch';
    if (busy || stale || !draft || (exporting && !saved)) return;
    const { signal } = controller.current;
    const body = { yaml, revision: draft.revision };
    if (review) body.review = review;
    if (action === 'page') {
      setDownloaded(null);
      if (nextStarts.length) body.after = nextStarts.at(-1);
      setError(null);
      setLocation(null);
      setBusy('Loading affected content…');
    } else {
      clearFeedback();
      setBusy(review ? 'Updating review…' : action === 'save' ? 'Saving draft…' : 'Validating YAML…');
    }
    try {
      const data = action === 'save'
        ? await api.put(path, body, { signal })
        : await api.post(path, body, { signal });
      if (signal.aborted) return;
      if (action === 'save') {
        setDraft({ ...draft, yaml: data.yaml, revision: data.revision, saved: true });
        setYaml(data.yaml);
        setMessage('Shared draft saved and validated.');
      } else if (data.revision !== draft.revision) {
        clearFeedback();
        setStale(true);
        return;
      } else if (review) {
        if (!data.review || data.original !== draft.original || data.yaml !== draft.yaml ||
            data.review.fingerprint !== review.expected) {
          setError('Reload and validate this revision to confirm its review status.');
          return;
        }
        setMessage('Review updated.');
      } else if (action === 'page') {
        setStarts(nextStarts);
      } else if (exporting) {
        // Check the saved revision again even after a successful save in this tab.
        if (data.yaml !== draft.yaml) {
          setError('Validated YAML differs from the saved file. Reload and review it before downloading.');
          return;
        }
        if (typeof data.exportYaml !== 'string' || !data.exportYaml) {
          setError('The validated file is unavailable. Reload and try again.');
          return;
        }
        if (action === 'patch') {
          // A tab can outlive a platform upgrade. Require the same bundled
          // original the operator reviewed and a freshly validated export.
          if (!data.original || data.original !== draft.original ||
              !Number.isSafeInteger(draft.revision) || draft.revision < 1) {
            setError('The original view could not be confirmed. Reload and review it before downloading a patch.');
            return;
          }
          const patch = modelPatch(name, data.original, data.exportYaml);
          if (patch) {
            const file = `${name}-r${draft.revision}.patch`;
            downloadFile(file, patch, 'text/x-diff;charset=utf-8');
            setDownloaded({ patch: file });
            setMessage('Saved draft validated. Review patch download started.');
          } else {
            setMessage('The saved view matches the original. There is no patch to download.');
          }
        } else {
          downloadFile(`${name}.yml`, data.exportYaml, 'application/yaml;charset=utf-8');
          setDownloaded({ yaml: true });
          setMessage('Saved draft validated. Download started.');
        }
      } else {
        setMessage(dirty ? 'YAML is valid. Changes remain unsaved.' : 'YAML is valid.');
      }
      setResult(data);
    } catch (e) {
      if (signal.aborted) return;
      if (e.status === 409 || e.status === 401 || e.status === 403 || e.status === 404 || isRoleRefusal(e.message)) clearFeedback();
      if (e.status === 409 && e.message !== 'End view as before editing models') setStale(true);
      else {
        setError(e.message);
        if (e.status === 400 && (action === 'validate' || action === 'save') && !isRoleRefusal(e.message)) {
          setLocation(modelLocation(e.message, yaml));
        }
      }
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  return (
    <div className="page wide model-editor">
      <PageHeader title="Model editor" controls={
        <Field label="View file">
          <select value={name} disabled={!!busy} onChange={e => load(e.target.value)}>
            {views.map(view => <option key={view} value={view}>views/{view}.yml</option>)}
          </select>
        </Field>
      } />
      <p className="muted">Saving updates a shared draft. The running model stays unchanged.
        Validate a saved change to submit it for review or check its status.</p>
      {!draft && error && (isRoleRefusal(error) ? <NoAccess compact /> :
        <ErrorState what="Could not load the draft" message={error} onRetry={() => load(name)} />)}
      {!draft && busy && <Skeleton lines={8} block />}
      {draft && <section className="card model-editor-workspace">
        <div className="model-editor-row">
          <h2>Shared draft</h2>
          <span className="muted small">Revision {draft.revision} · {dirty ? 'Unsaved changes' : saved ? 'Saved' : 'Original'}</span>
          <Button disabled={!!busy} onClick={() => load(name)}>Reload latest</Button>
        </div>
        <details key={name}>
          <summary>Original YAML</summary>
          <pre tabIndex={0}>{draft.original}</pre>
        </details>
        <ModelHistory key={`${name}-${draft.revision}-${attempt}`} path={path}
          savedYaml={draft.yaml} revision={draft.revision} disabled={!!busy || stale} onUse={useRevision} />
        <label htmlFor="model-editor-yaml">YAML for views/{name}.yml</label>
        <p id="model-editor-help" className="muted small">Only change the title, description (20 to 200 characters), permitted included members
          and their aliases. Validate to preview the impact without saving.</p>
        <textarea ref={editor} id="model-editor-yaml" rows={20}
          aria-invalid={location ? true : undefined}
          aria-describedby={location ? 'model-editor-help model-editor-error' : 'model-editor-help'}
          readOnly={!!busy || stale} spellCheck={false} autoCapitalize="off" autoCorrect="off"
          wrap="off" value={yaml} onChange={e => {
            setYaml(e.target.value);
            clearFeedback();
          }} />
        <div className="model-editor-row">
          <Button disabled={!!busy || stale} onClick={() => submit('validate')}>Validate</Button>
          <Button variant="primary" disabled={!!busy || stale || saved} onClick={() => submit('save')}>Save draft</Button>
          <Button disabled={!!busy || stale || !saved} onClick={() => submit('download')}>Download saved YAML</Button>
          <Button disabled={!!busy || stale || !saved} onClick={() => submit('patch')}>Download review patch</Button>
        </div>
        {stale && <p role="alert">This draft has changed since you loaded it.{' '}
          {dirty ? 'Your edits are preserved above.' : 'Use Reload latest to see the new revision.'}</p>}
        {stale && dirty && !newer &&
          <Button disabled={!!busy} onClick={compareLatest}>Compare with latest</Button>}
        {newer && <ModelConflict draft={draft} local={yaml} latest={newer}
          disabled={!!busy} onUse={useReviewed} />}
        {error && (isRoleRefusal(error) ? <NoAccess compact /> : <p className="error" id="model-editor-error" role="alert">{error}</p>)}
        {location && <Button type="button" aria-controls="model-editor-yaml"
          onClick={() => revealLocation(editor.current, location)}>Go to line {location.line}</Button>}
      </section>}
      <div role="status">{busy || message}</div>
      {downloaded?.patch && saved && !stale && <section className="card model-editor-verify" aria-labelledby="patch-heading">
        <h2 id="patch-heading">Review the change in Git</h2>
        <p>With Docker running and the platform built, verify the patch from the matching checkout.
          The check compiles the view and compares queries with synthetic PostgreSQL data.</p>
        <code>{`node scripts/check-model-patch.mjs "$HOME/Downloads/${downloaded.patch}"`}</code>
        <p>To check the Git context alone, run</p>
        <code>{`git apply --check "$HOME/Downloads/${downloaded.patch}"`}</code>
      </section>}
      {downloaded?.yaml && saved && !stale && <section className="card model-editor-verify" aria-labelledby="verify-heading">
        <h2 id="verify-heading">Verify the downloaded draft</h2>
        <p>With Docker running and the platform built, run this command from the checkout root.
          If you saved the file elsewhere, replace the quoted path.</p>
        <code>{`scripts/check-model-draft.sh ${name} "$HOME/Downloads/${name}.yml"`}</code>
        <p>The command compiles the file and checks the shipped certified queries against a disposable
          PostgreSQL database with synthetic data. It leaves the running model untouched.</p>
        <details>
          <summary>Check local certified queries</summary>
          <p>Build the agent as well. Replace the last path with your local agent configuration directory.</p>
          <code>{`node scripts/check-draft-examples.mjs ${name} "$HOME/Downloads/${name}.yml" "./agents"`}</code>
          <p>This offline check includes restricted examples. It checks field names without running queries
            or contacting an AI provider.</p>
        </details>
      </section>}
      {saved && !stale && result?.review && result.original === draft.original && result.yaml === draft.yaml &&
        result.revision === draft.revision && result.exportYaml &&
        <ModelReview key={result.review.status} name={name} result={result} busy={!!busy}
          decide={review => submit('review', [], review)} />}
      {!stale && Array.isArray(result?.previewMembers) && result.previewMembers.length > 0 &&
        <DraftQueryPreview key={JSON.stringify([name, result.previewMembers])}
          view={name} members={result.previewMembers} />}
      {result && <Impact result={result} starts={starts} busy={!!busy} onPage={next => submit('page', next)} />}
    </div>
  );
}
