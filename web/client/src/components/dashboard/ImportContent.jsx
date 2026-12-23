import { useRef, useState } from 'react';
import { api } from '../../api.js';
import Button from '../../ui/Button.jsx';
import Dialog from '../../ui/Dialog.jsx';

const strings = {
  import: 'Import dashboard',
  warning: 'This creates a private, unpublished dashboard and new private copies of all included reports. Existing content stays unchanged. Review the file and trust its source before importing.',
  confirm: 'Create private copies',
  importing: 'Importing…',
  tooLarge: 'Choose a JSON file of at most 1,000,000 bytes.',
  invalid: 'Choose a CubeBI dashboard file with reports, saved as UTF-8 JSON.',
  failed: 'The import failed. Check your dashboard list before retrying.',
};

export default function ImportContent({ onImported }) {
  const input = useRef(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function select(event) {
    const [file] = event.target.files;
    event.target.value = '';
    setError('');
    if (!file) return;
    if (file.size > 1_000_000) return setError(strings.tooLarge);
    setBusy(true);
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
      const data = JSON.parse(text);
      if (data?.format !== 'cubebi-dashboard' || !Array.isArray(data.reports) ||
          typeof data.dashboard?.document?.title !== 'string') return setError(strings.invalid);
      setPreview({ file, name: data.dashboard.document.title, count: data.reports.length });
    } catch {
      setError(strings.invalid);
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!preview || busy) return;
    setBusy(true);
    setError('');
    try {
      // Send exactly the bytes selected. Re-encoding parsed JSON can change values.
      const { id } = await api.post('/api/content/apply?mode=copy', preview.file, { rawFile: true, signal: AbortSignal.timeout(60_000) });
      setPreview(null);
      onImported(id);
    } catch (e) {
      setError(e?.name === 'TimeoutError' ? strings.failed : e?.message || strings.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="row">
      <input hidden ref={input} type="file" accept=".json,application/json" onChange={select} />
      <Button disabled={busy} onClick={() => input.current.click()}>{strings.import}</Button>
      {error && !preview && <span role="alert">{error}</span>}
      <Dialog open={!!preview} title={strings.import} error={error} busy={busy}
        onCancel={() => { setPreview(null); setError(''); }} onConfirm={confirm}
        confirmLabel={strings.confirm} busyLabel={strings.importing}>
        {preview && <span><strong>{preview.name}</strong> · {preview.count} reports. </span>}
        {strings.warning}
      </Dialog>
    </div>
  );
}
