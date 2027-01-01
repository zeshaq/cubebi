import { useLayoutEffect, useRef, useState } from 'react';
import { api, can, currentMe } from '../../api.js';
import Button from '../../ui/Button.jsx';
import { downloadCsv } from './ResultTools.jsx';

function mayDownload(me) {
  return me?.sub && !me.governed && !me.viewAs && can('content.download');
}

export default function TileCsv({ dashboardId, dashboardUpdatedAt, item, resultSet, loaded, cycle }) {
  const me = currentMe();
  const userId = me?.sub;
  const { id: tile, report } = item;
  const active = useRef(null);
  const [status, setStatus] = useState('');
  const eligible = Boolean(mayDownload(me) && dashboardId && tile && report.id && report.version &&
    typeof dashboardUpdatedAt === 'string' && Number.isFinite(Date.parse(dashboardUpdatedAt)));

  // Invalidate the previous approval request as soon as a different answer commits.
  useLayoutEffect(() => {
    setStatus('');
    return () => {
      const request = active.current;
      active.current = null;
      request?.abort();
    };
  }, [eligible, me, userId, dashboardId, dashboardUpdatedAt, tile, report.id, report.version, loaded, resultSet, cycle]);

  if (!eligible) return null;

  const stillAllowed = () => currentMe() === me && me.sub === userId && mayDownload(me);
  async function download() {
    if (active.current || !stillAllowed()) return;
    const controller = new AbortController();
    active.current = controller;
    setStatus('pending');
    const timer = setTimeout(() => controller.abort(), 15_000);
    controller.signal.addEventListener('abort', () => {
      clearTimeout(timer);
      if (active.current === controller) {
        active.current = null;
        setStatus('failed');
      }
    }, { once: true });
    try {
      const response = await api.post('/api/dashboards/' + dashboardId + '/download', {
        format: 'csv', tile, reportId: report.id, reportVersion: report.version, updatedAt: dashboardUpdatedAt,
      }, { signal: controller.signal, cancelOnAbort: true });
      if (active.current !== controller || controller.signal.aborted) return;
      if (response?.ready !== true || !stillAllowed()) {
        setStatus('failed');
        return;
      }
      downloadCsv(resultSet, report.name);
      setStatus('');
    } catch {
      if (active.current === controller) setStatus('failed');
    } finally {
      clearTimeout(timer);
      if (active.current === controller) active.current = null;
    }
  }

  return <>
    <Button variant="link" disabled={status === 'pending'} onClick={download}
      title="Download all loaded rows for the current tile selection and filters, up to the query limit">
      {status === 'pending' ? 'Preparing CSV…' : 'CSV'}
    </Button>
    {status === 'failed' && <span className="tile-csv-status small" role="alert">CSV unavailable. Refresh and try again.</span>}
  </>;
}
