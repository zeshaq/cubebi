import { useState } from 'react';
import { api } from '../../api.js';
import Button from '../../ui/Button.jsx';
import Dialog from '../../ui/Dialog.jsx';

const strings = {
  export: 'Export dashboard',
  download: 'Download JSON',
  exporting: 'Exporting…',
  warning: 'Exports the published layout and all referenced reports, including queries, titles, text, filter values and parameter defaults. Review these before sharing the file. Data rows and permissions are excluded.',
  failed: 'Export could not be completed.',
};

export default function ExportContent({ id }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function download() {
    if (!id || busy) return;
    setBusy(true);
    setError('');
    try {
      const blob = await api.get('/api/dashboards/' + encodeURIComponent(id) + '/export',
        { download: true, signal: AbortSignal.timeout(60_000) });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = 'dashboard.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
      setOpen(false);
    } catch (e) {
      setError(e.message || strings.failed);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button onClick={() => { setError(''); setOpen(true); }}>{strings.export}</Button>
      <Dialog open={open} title={strings.export} confirmLabel={strings.download} onConfirm={download}
        onCancel={() => setOpen(false)} busy={busy} busyLabel={strings.exporting} error={error}>
        {strings.warning}
      </Dialog>
    </>
  );
}
