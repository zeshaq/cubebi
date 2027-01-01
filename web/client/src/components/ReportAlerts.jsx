import { useEffect, useState } from 'react';
import { api, currentMe } from '../api.js';
import Button from '../ui/Button.jsx';
import AlertResult, { CheckHistory } from './AlertResult.jsx';
import AlertSchedule from './AlertSchedule.jsx';
import Field from '../ui/Field.jsx';

const reasons = {
  sql: 'Use a Cube report instead of Semantic SQL.',
  'several-queries': 'Use one query.',
  split: 'This report is split by a dimension, so an alert cannot watch one value. Remove the dimension to add an alert.',
  'several-times': 'This report uses more than one time field, so alerts cannot watch it yet.',
  compare: 'Remove the comparison range.',
  ungrouped: 'Use grouped data.',
  grouping: 'Choose a time grouping from hour to year.',
  'no-measure': 'Add a measure.',
};
const conditions = {
  above: 'Above', below: 'Below', rise: 'Rises by at least', fall: 'Falls by at least',
  either: 'Changes by at least', unusual: 'Is unusual',
};

function describe(rule) {
  if (rule.kind === 'level') return `${conditions[rule.is]} ${rule.line}`;
  if (rule.kind === 'change') return `${conditions[rule.direction]} ${rule.percent}%`;
  return conditions.unusual;
}

function AlertEditor({ reportId }) {
  const path = `/api/reports/${reportId}/alerts`;
  const [data, setData] = useState(null);
  const [retry, setRetry] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(null);
  const [results, setResults] = useState({});
  const [condition, setCondition] = useState('above');
  const [measure, setMeasure] = useState('');
  const [value, setValue] = useState('');
  const level = condition === 'above' || condition === 'below';
  const change = !level && condition !== 'unusual';
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api.get(path, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setData(result);
      setMeasure(result.measures[0] || '');
    }).catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [path, retry]);

  function showError(error) {
    // A change to the report, access or alert list invalidates the open panel.
    if ([401, 403, 404, 409].includes(error.status)) {
      setResults({});
      setData(null);
    }
    setError(error.message);
  }

  async function check(id) {
    if (busy) return;
    function replaceChecks(checks) {
      setData(old => ({
        ...old,
        items: old.items.map(item => item.id === id ? { ...item, checks } : item),
      }));
    }
    setBusy(true);
    setChecking(id);
    setResults(old => ({ ...old, [id]: null }));
    setError('');
    try {
      const result = await api.post(path + '/' + id + '/check', {});
      replaceChecks(result.checks);
      setResults(old => ({ ...old, [id]: result }));
    } catch (e) {
      replaceChecks([]);
      showError(e);
    } finally {
      setChecking(null);
      setBusy(false);
    }
  }

  async function saveSchedule(id, form) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const { schedule } = await api.put(path + '/' + id, { schedule: form });
      setData(old => ({
        ...old,
        items: old.items.map(item => item.id === id ? { ...item, schedule } : item),
      }));
    } catch (e) {
      showError(e);
    } finally {
      setBusy(false);
    }
  }

  async function save(id) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (id) {
        await api.del(path + '/' + id);
        setData({ ...data, items: data.items.filter(item => item.id !== id) });
      } else {
        const rule = level ? { kind: 'level', is: condition, line: Number(value) }
          : change ? { kind: 'change', direction: condition, percent: Number(value) } : { kind: 'unusual' };
        const item = await api.post(path, { measure, rule });
        setData({ ...data, items: [...data.items, item] });
        setValue('');
      }
    } catch (e) {
      if (e.status === 409 && !id) setError(e.message);
      else showError(e);
    } finally {
      setBusy(false);
    }
  }

  if (!data) return error ? <p role="alert">{error} <Button onClick={() => setRetry(n => n + 1)}>Try again</Button></p>
    : <p role="status">Loading alerts…</p>;
  if (data.viewAs) return <p>End view as to manage your alerts.</p>;
  return (
    <>
      <p>Alerts use the saved report, without temporary filters. Only you see your conditions. Choose Check now to evaluate a condition manually. Manual checks send no notifications.</p>
      {data.measures.length ? (
        <form aria-label="New alert" className="audit-filters" onSubmit={e => { e.preventDefault(); save(); }}>
          <Field label="Measure">
            <select disabled={busy} value={measure} onChange={e => setMeasure(e.target.value)}>
              {data.measures.map(m => <option key={m}>{m}</option>)}
            </select>
          </Field>
          <Field label="Condition">
            <select disabled={busy} value={condition} onChange={e => { setCondition(e.target.value); setValue(''); }}>
              {Object.entries(conditions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          {(level || change) && <Field label={level ? 'Threshold' : 'Change (%)'}>
            <input type="number" disabled={busy} required step="any" value={value} onChange={e => setValue(e.target.value)} />
          </Field>}
          <Button variant="primary" type="submit" disabled={busy || (change && !(Number(value) > 0))}>Save alert</Button>
        </form>
      ) : <p>{reasons[data.reason] || 'Choose a shorter measure name.'}</p>}
      {data.measures.length > 0 && <p className="muted small">
        {level ? 'A missing value does not count as zero.' : change ? 'Compare with the previous period or check. Enter a positive percentage.' : 'Requires at least eight earlier values.'}
      </p>}
      {error && <p role="alert">{error}</p>}
      <p role="status">{data.items.length} saved on this report</p>
      {data.items.map(({ id, measure: name, rule, checks, schedule }) => (
        <div key={id}>
          <div className="row">
            <span style={{ overflowWrap: 'anywhere' }}>{name} · {describe(rule)}{!data.measures.includes(name) && ' · No longer available'}</span>
            {data.measures.includes(name) && (
              <Button disabled={busy} aria-label={`Check now for ${name}, alert ${id}`} onClick={() => check(id)}>
                {checking === id ? 'Checking…' : 'Check now'}
              </Button>
            )}
            <Button variant="link-danger" disabled={busy} aria-label={`Remove alert ${id} for ${name}`} onClick={() => save(id)}>Remove</Button>
          </div>
          {results[id] && <AlertResult result={results[id]} rule={rule} />}
          <CheckHistory checks={checks} condition={`${name} · ${describe(rule)}`} />
          {(data.schedulingEnabled || schedule) && (
            <AlertSchedule schedule={schedule} busy={busy} condition={`${name}, alert ${id}`}
              enabled={data.schedulingEnabled && data.measures.includes(name)}
              onSave={form => saveSchedule(id, form)} />
          )}
        </div>
      ))}
    </>
  );
}

export default function ReportAlerts({ reportId }) {
  const [opened, setOpened] = useState(false);
  if (currentMe()?.governed) return null;
  return (
    <details className="card" onToggle={e => setOpened(e.currentTarget.open)}>
      <summary style={{ cursor: 'pointer' }}>Alerts</summary>
      {opened && <AlertEditor key={reportId} reportId={reportId} />}
    </details>
  );
}
