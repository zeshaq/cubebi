import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button.jsx';
import { api, can, currentMe } from '../api.js';

export default function DownloadButtons({ kind, id, tile, noticeId, dashboardName, onDownloaded }) {
  const [pending, setPending] = useState(null);
  const [error, setError] = useState('');
  const active = useRef(null);
  useEffect(() => () => active.current?.abort(), []);
  if (!currentMe()?.downloads || !can('content.download')) return null;
  const fromInbox = noticeId !== undefined;

  async function download(format) {
    if (active.current) return;
    setError('');
    setPending(format);
    const controller = new AbortController();
    active.current = controller;
    const timer = setTimeout(() => controller.abort(), 75_000);
    try {
      const body = fromInbox ? { format, noticeId } : { format, tile };
      if (!fromInbox && kind === 'dashboard') body.search = location.hash.split('?').slice(1).join('?');
      const file = await api.download(`/api/${kind}s/${id}/download`, body, controller.signal);
      controller.signal.throwIfAborted();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = kind + '-' + id + (tile ? '-tile-' + tile : '') + '.' + format;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      onDownloaded?.();
    } catch {
      setError(fromInbox ? 'Could not download. Please refresh the Inbox.' : 'Could not download. Please try again.');
    } finally {
      clearTimeout(timer);
      active.current = null;
      setPending(null);
    }
  }

  return <span className="row" role="group"
    aria-label={fromInbox ? 'Download dashboard ' + dashboardName : 'Download ' + (tile ? 'tile' : kind)}>
    {fromInbox && <span className="muted small">Saved view with current data</span>}
    {['png', 'pdf'].map(format =>
      <Button key={format} variant="link" disabled={!!pending} onClick={() => download(format)}>
        {pending === format ? 'Preparing…' : format.toUpperCase()}
      </Button>)}
    {error && <span role="alert">{error}</span>}
  </span>;
}
