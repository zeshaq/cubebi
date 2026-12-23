import { useRef, useState } from 'react';
import { dashboardFile, readDashboardFile } from '../dashboardFile.js';
import Button from '../../ui/Button.jsx';

export default function LayoutFile({ dashboard, disabled, onImport }) {
  const { name, description, layout, items } = dashboard;
  const input = useRef(null);
  const [error, setError] = useState('');
  const locked = disabled || items.some(item => !item.report?.uid);

  function download() {
    setError('');
    try {
      const file = dashboardFile(name, description, layout, items);
      const blob = new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' });
      const anchor = document.createElement('a');
      anchor.href = URL.createObjectURL(blob);
      anchor.download = 'dashboard-' + dashboard.id + '.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
    } catch (e) {
      setError(e.message);
    }
  }

  async function upload(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file || locked) return;
    setError('');
    try {
      if (file.size > 1024 * 1024) throw new Error('Choose a layout file smaller than 1 MB.');
      const next = readDashboardFile(await file.text(), items);
      if (window.confirm('Replace this layout, including its text and filters? The dashboard name, date range, reports and sharing will stay the same.')) {
        onImport(next);
      }
    } catch (e) {
      setError(e instanceof SyntaxError ? 'Choose a valid JSON file.' : e.message);
    }
  }

  return (
    <>
      <Button disabled={locked} onClick={download}>Export layout</Button>
      <Button disabled={locked} onClick={() => input.current.click()}>Import layout</Button>
      <input type="file" accept=".json,application/json" hidden ref={input} onChange={upload} />
      {locked && !disabled && <span className="muted small">Layout files require access to every report.</span>}
      {error && <span role="alert">{error}</span>}
    </>
  );
}
