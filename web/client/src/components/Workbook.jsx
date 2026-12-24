import { lazy, Suspense, useState } from 'react';
import { api } from '../api.js';
import Button from '../ui/Button.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import { moveTab, workbookRows } from './workbook.js';
import WorkbookTabs from './WorkbookTabs.jsx';

const ReportView = lazy(() => import('../pages/ReportView.jsx'));

export default function Workbook({ folder, reports, editable, reload, updating }) {
  const [selected, select] = useState(null);
  const [saving, save] = useState(false);
  const [error, fail] = useState('');
  if (!reports) return null;
  const tabs = workbookRows(folder, reports);
  const active = tabs.find(t => t.id === selected) || tabs[0];
  const index = tabs.indexOf(active);
  const busy = saving || updating;
  const move = async step => {
    if (busy) return;
    save(true);
    fail('');
    select(active.id);
    try {
      await api.put('/api/folders/' + folder.id, { tabs: moveTab(folder.tabs, index, step) });
    } catch (e) {
      fail(e.message);
    } finally {
      reload();
      save(false);
    }
  };
  return (
    <section className="workbook" aria-label="Workbook">
      <p className="muted small">Workbook · {tabs.length} of 50 tabs
        {editable && ' · To add a tab, use Move on a report in Home and choose this workbook.'}</p>
      {error && <p role="alert" className="error">{error}</p>}
      {!updating && (folder.tabs.length !== tabs.length || reports.length !== tabs.length)
        ? <Button onClick={() => reload()}>Reports changed. Reload workbook</Button>
        : active && <>
          <WorkbookTabs tabs={tabs} activeId={active.id} onSelect={select} />
          {editable && <div className="row">
            <Button disabled={busy || index === 0} onClick={() => move(-1)}>Move tab earlier</Button>
            <Button disabled={busy || index === tabs.length - 1} onClick={() => move(1)}>Move tab later</Button>
          </div>}
          <Suspense fallback={<Skeleton lines={4} block />}>
            <ReportView key={active.id} id={String(active.id)} embedded />
          </Suspense>
        </>}
    </section>
  );
}
