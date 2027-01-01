import Button from '../../ui/Button.jsx';
import { freshness } from '../../format.js';
import { lastRefreshTime } from '../useCubeQuery.js';
import { csvName } from './csv.js';
import { resultCsv } from './resultCsv.js';

export function downloadCsv(resultSet, name) {
  const text = resultCsv(resultSet);
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = csvName(name || 'report', new Date().toISOString().slice(0, 10));
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ResultTools({ resultSet, loadedAt, name }) {
  const fresh = freshness(lastRefreshTime(resultSet), loadedAt);
  return (
    <div className="row muted small" data-result-tools>
      {fresh && <time dateTime={fresh.iso} title={new Date(fresh.iso).toLocaleString()}>{fresh.text}</time>}
      <Button variant="link" title="Download all loaded rows, including rows beyond the table preview"
        onClick={() => downloadCsv(resultSet, name)}>Download CSV</Button>
    </div>
  );
}
