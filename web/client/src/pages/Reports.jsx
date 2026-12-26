import ReportDelivery from '../components/ReportDelivery.jsx';
import { useEffect, useState } from 'react';
import { api, can, currentMe, viewOf } from '../api.js';
import { VIZ_TYPES } from '../components/Chart.jsx';
import WorkbookAction from '../components/WorkbookAction.jsx';
import { isSqlReport, mayRun, reportHref } from '../components/reportQuery.js';
import { mayManage } from '../components/sharing/contentAccess.js';
import Button from '../ui/Button.jsx';
import EmptyState from '../ui/EmptyState.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import SchedulePreview from '../components/SchedulePreview.jsx';

/** What a report shows and where from: its type and its view, or that it is Semantic SQL (always a table). */
export function describeReport(report) {
  if (isSqlReport(report)) return 'Table · Semantic SQL';
  return `${VIZ_TYPES.find((v) => v.id === report.viz?.type)?.label || 'Table'} · ${viewOf(report.query)}`;
}

// The saved reports (plan 1.6 package 1; charts until then). A report opens in Explore for a person who may write, else on
// its own page; one written in Semantic SQL always on its own page (components/reportQuery.js).
// Without content.write (a Viewer) the page lists the reports read-only: each opens its page, and there is no
// New report or Delete (plan 1.5 package 1).
export default function Reports() {
  const writes = can('content.write');
  const [action, setAction] = useState(null);
  const [notice, setNotice] = useState(null);
  const [preview, setPreview] = useState(false);
  const [reports, setReports] = useState(null);
  const [error, setError] = useState(null);
  const [failed, setFailed] = useState(null);
  const load = () => {
    setFailed(null);
    return api.get('/api/reports').then(setReports).catch((e) => setFailed(e.message));
  };
  useEffect(() => { load(); }, []);
  const remove = async (c) => {
    if (!window.confirm(`Delete “${c.name}”? It will also be removed from dashboards.`)) return;
    setError(null);
    try {
      await api.del(`/api/reports/${c.id}`);
    } catch (e) {
      setError({ message: e.message, report: c });
    }
    load();
  };
  return (
    <div className="page">
      <PageHeader title="Saved reports" controls={writes && <Button onClick={() => setPreview(true)}>Preview schedule</Button>} primary={writes && <Button variant="primary" href="#/explore">New report</Button>} />
      {action && <WorkbookAction action={action} close={() => setAction(null)}
        onCreated={info => { setAction(null); setNotice(info); load(); }} />}
      {notice && <p role="status"><a href={notice.href}>{notice.label}</a></p>}
      {writes && preview && <SchedulePreview onClose={() => setPreview(false)} />}
      {error && (isRoleRefusal(error.message)
        ? <NoAccess compact />
        : <ErrorState what="The report could not be deleted" message={error.message} onRetry={() => remove(error.report)} />)}
      {failed && (isRoleRefusal(failed) ? <NoAccess compact /> : <ErrorState what="The saved reports could not be loaded" message={failed} onRetry={load} />)}
      {!reports && !failed && <Skeleton lines={4} />}
      {reports?.length === 0 && <EmptyState message={writes ? 'No saved reports yet. Build one in Explore.' : 'No saved reports yet.'} />}
      <div className="list">
        {reports?.map((c) => (
          <div key={c.id} className="list-row saved-report-row">
            <a href={reportHref(c, writes)} className="list-main" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <strong>{c.name}</strong>
              <span className="muted small">{describeReport(c)} · updated {new Date(c.updated_at).toLocaleString()}</span>
            </a>
            {!currentMe()?.governed && !currentMe()?.viewAs && !isSqlReport(c) && <ReportDelivery report={c} />}
            {writes && !isSqlReport(c) && <Button href={`#/reports/${c.id}`}>View report</Button>}
            {writes && !currentMe()?.viewAs && mayRun(c, can) &&
              <Button onClick={() => { setNotice(null); setAction({ kind: 'report', source: c }); }}>Duplicate</Button>}
            {writes && mayManage(c) && <Button variant="link-danger" onClick={() => remove(c)}>Delete</Button>}
          </div>
        ))}
      </div>
    </div>
  );
}
