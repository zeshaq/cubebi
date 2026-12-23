import Button from '../../ui/Button.jsx';

const MAX_LENGTH = 8192;
const SAMPLE = 'SELECT channel, MEASURE(revenue) FROM sales GROUP BY 1';

export default function SqlEditor({ sql = '', onChange, onRun, onConvert, onDetect, loading = false }) {
  const handleKeyDown = (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      if (!loading) onRun?.();
    }
  };

  return (
    <div className="field">
      <label htmlFor="sql-editor">Semantic SQL</label>
      <textarea
        id="sql-editor"
        aria-label="Semantic SQL"
        aria-describedby="sql-editor-hint"
        value={sql}
        maxLength={MAX_LENGTH}
        rows={8}
        spellCheck={false}
        style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}
        onChange={(event) => onChange?.(event.target.value.slice(0, MAX_LENGTH))}
        onKeyDown={handleKeyDown}
      />
      <p id="sql-editor-hint" className="muted small">
        Write Semantic SQL. For example: <code>{SAMPLE}</code>. Press Ctrl+Enter to run. Maximum {MAX_LENGTH} characters.
      </p>
      <div className="row" style={{ gap: 8 }}>
        <Button variant="primary" onClick={() => onRun?.()} disabled={loading}>Run</Button>
        <Button onClick={() => onConvert?.()} disabled={loading}>Edit as fields</Button>
        <Button onClick={() => onDetect?.()} disabled={loading}>Find parameters</Button>
        <span className="muted small">{sql.length} / {MAX_LENGTH}</span>
      </div>
    </div>
  );
}
