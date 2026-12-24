import { describeCheck } from './alertResult.js';

export default function AlertResult({ result }) {
  const [title, ...lines] = describeCheck(result);
  return (
    <div className="alert-check" role="status">
      <strong>{title}</strong>
      <span className="muted small">Checked <time dateTime={result.checkedAt}>{new Date(result.checkedAt).toLocaleString()}</time></span>
      {lines.map(line => <span key={line}>{line}</span>)}
    </div>
  );
}
