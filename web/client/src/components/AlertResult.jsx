import { checkOutcome, describeCheck } from './alertResult.js';

function CheckTime({ checkedAt }) {
  return <time dateTime={checkedAt}>{new Date(checkedAt).toLocaleString()}</time>;
}

export function CheckHistory({ checks, condition, daily = false }) {
  if (!checks?.length) return null;
  const summary = `${daily ? 'Daily check history' : 'Check history'} (${checks.length}) · ${checkOutcome(checks[0])}`;
  return (
    <details className="small">
      <summary style={{ cursor: 'pointer' }} aria-label={`${summary} for ${condition}`}>{summary}</summary>
      <ol>
        {checks.map(check => (
          <li key={check.checkedAt}>
            <CheckTime checkedAt={check.checkedAt} /> · {checkOutcome(check)}
          </li>
        ))}
      </ol>
    </details>
  );
}

export default function AlertResult({ result, rule }) {
  const [title, ...lines] = describeCheck(result, rule);
  return (
    <div className="alert-check" role="status">
      <strong>{title}</strong>
      <span className="muted small">Checked <CheckTime checkedAt={result.checkedAt} /></span>
      {lines.map(line => <span key={line}>{line}</span>)}
    </div>
  );
}
