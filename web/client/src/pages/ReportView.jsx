import ReportAlerts from '../components/ReportAlerts.jsx';
import DownloadButtons from '../components/DownloadButtons.jsx';
import { useEffect, useState } from 'react';
import { api, can } from '../api.js';
import ResultTools from '../components/result/ResultTools.jsx';
import Chart, { DataTable } from '../components/Chart.jsx';
import SqlParams from '../components/explore/SqlParams.jsx';
import { bindParams, sqlPrintReason } from '../components/explore/sqlParams.js';
import { isSqlReport, mayRun } from '../components/reportQuery.js';
import { isContentRefusal, mayShare } from '../components/sharing/contentAccess.js';
import ContentRefused from '../components/sharing/ContentRefused.jsx';
import SharePanel from '../components/sharing/SharePanel.jsx';
import { filteredReport } from '../components/interaction/reportFilter.js';
import ValueMenu from '../components/interaction/ValueMenu.jsx';
import DrillPanel from '../components/interaction/DrillPanel.jsx';
import useCubeQuery from '../components/useCubeQuery.js';
import Button from '../ui/Button.jsx';
import ErrorState from '../ui/ErrorState.jsx';
import NoAccess, { isRoleRefusal } from '../ui/NoAccess.jsx';
import PageHeader from '../ui/PageHeader.jsx';
import Skeleton from '../ui/Skeleton.jsx';
import { describeReport } from './Reports.jsx';

// One report, run and shown, with no editing control (#/reports/<id>; the read-only chart view of plan 1.5 package 1 until
// plan 1.6 package 1). The Reports page and the dashboard tiles link here for a role without content.write, and for every
// role when the report is Semantic SQL. Such a report is shown as a table; a role without cube.semantic-sql gets the
// no-access state in its place, and nothing is asked of Cube (the server would refuse it).
const CRUMBS = [{ label: 'Reports', href: '#/reports' }];
export default function ReportView({ id, embedded = false, paper = false }) {
  const [picks, setPicks] = useState([]);
  const [drill, setDrill] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [showTable, setShowTable] = useState(false);
  const load = () => {
    setError(null);
    api.get(`/api/reports/${id}`).then(setReport).catch((e) => setError(e.message));
  };
  useEffect(load, [id]);
  const sql = isSqlReport(report);
  const allowed = mayRun(report, can);
  const [values, setValues] = useState({});
  const [applied, setApplied] = useState({});
  const pending = JSON.stringify(values) !== JSON.stringify(applied);
  const definitions = allowed && sql && report.query?.params;
  const printReason = sqlPrintReason(definitions);
  const printBlocked = paper && Boolean(printReason);
  const bound = !printBlocked && definitions?.length ? bindParams(definitions, values) : null;
  const requested = report && !sql ? filteredReport(report.query, picks)
    : bound?.error || pending ? null : bound ? { sql: report.query.sql, params: bound.params } : report?.query;
  const {
    loading, slow, stopped, stop, loadedAt, error: queryError, reference, retry, resultSet, query,
  } = useCubeQuery(allowed && !printBlocked ? requested : null, { slowAfter: 30_000, viz: report?.viz || {}, kind: sql ? 'sql' : 'json' });

  if (isContentRefusal(error)) {
    return (
      <div className="page">
        <ContentRefused title="report" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="page">
        {isRoleRefusal(error) ? <NoAccess /> : <ErrorState what="The report could not be loaded" message={error} onRetry={load} />}
      </div>
    );
  }
  if (!report) return <div className="page"><Skeleton lines={4} block /></div>;
  if (printBlocked) return <div className="page"><p role="status">{printReason}</p></div>;
  const onMark = !paper && !sql && !loading && !shareOpen && resultSet
    ? mark => setDrill({ query, mark, answered: resultSet.query().timeDimensions }) : undefined;
  const type = sql ? 'table' : report.viz?.type || 'table';
  return (
    <div className={shareOpen || drill ? "page with-panel" : "page"}>
      <PageHeader
        crumbs={paper || embedded ? [] : CRUMBS}
        heading={embedded && <h2>{report.name}</h2>}
        primary={!paper && !picks.length && allowed && (printReason
          ? <Button disabled title={printReason}>Print view</Button>
          : <a href={`#/print/reports/${id}`}>Print view</a>)}
        title={report.name}
        controls={!paper && sql && allowed && can('content.write')
          ? <Button href={'#/explore/' + id}>Edit SQL</Button>
          : !paper && !sql && type !== 'table' && (
          <Button onClick={() => setShowTable((s) => !s)}>{showTable ? 'Show chart' : 'Show table'}</Button>
        )}
        share={!paper && !drill && mayShare(report, can('content.write')) && <Button onClick={() => setShareOpen(true)}>Share</Button>}
      />
      {report.description && <p className="muted">{report.description}</p>}
      {printReason && <p className="muted small">{printReason}</p>}
      <p className="muted small">
        {describeReport(report)} · updated {new Date(report.updated_at).toLocaleString()}
      </p>
      {picks.length > 0 && <div className="dashboard-picks">
        {picks.map((pick, index) => <Button key={index} onClick={() => setPicks(old => old.filter((_, i) => i !== index))}>
          {pick.not ? 'Exclude ' : ''}{pick.parts.map(p => p.member + ' = ' + (p.value ?? 'No value')).join(', ')} ×
        </Button>)}
        <Button onClick={() => setPicks([])}>Reset filters</Button>
      </div>}
      {!paper && allowed && definitions?.length > 0 &&
        <form onSubmit={event => {
          event.preventDefault();
          if (!bound.error) setApplied(values);
        }}>
          <SqlParams params={definitions} values={values} onChange={setValues} />
          <Button type="submit" disabled={!!bound.error || !pending}>Apply parameters</Button>
        </form>}
      {bound?.error && <p role="alert">{bound.error}</p>}
      <div className="card result">
        {!allowed && <NoAccess compact />}
        {loading && <div className="loading-bar" aria-label="Loading" />}
        {loading && !resultSet && <Skeleton lines={3} block />}
        {queryError && (isRoleRefusal(queryError)
          ? <NoAccess compact />
          : <ErrorState what="The report's data could not be loaded" message={queryError} reference={reference} onRetry={retry} />)}
        {slow && <div className="row" role="status">
          <span>Still working…</span><Button onClick={stop}>Stop waiting</Button>
        </div>}
        {stopped && <p role="status">Stopped waiting. The database may finish work it already started. <Button onClick={retry}>Retry</Button></p>}
        {!paper && allowed && resultSet && !loading && !stopped && !queryError && !picks.length &&
          !printReason && !pending && !Object.keys(applied).length && <DownloadButtons kind="report" id={id} />}
        {!paper && allowed && resultSet && !loading && !stopped && !queryError && JSON.stringify(query) === JSON.stringify(requested) &&
          <ResultTools resultSet={resultSet} loadedAt={loadedAt} name={report.name} />}
        {allowed && !stopped && !queryError && resultSet?.analysis?.label && <p className="muted small">{resultSet.analysis.label}</p>}
        {allowed && !stopped && !queryError && resultSet && query && (!sql || JSON.stringify(query) === JSON.stringify(requested)) && (showTable
          ? <DataTable options={report.viz?.options} paper={paper} onMark={onMark} resultSet={resultSet} query={query} maxRows={1000} />
          : <Chart paper={paper} onMark={onMark} resultSet={resultSet} query={query} type={type} options={report.viz?.options} height={400} />)}
      </div>
      {drill && !drill.open && <ValueMenu source={drill} onClose={() => setDrill(null)}
        onFilter={pick => { setPicks(old => [...old, pick]); setDrill(null); }}
        onDrill={() => setDrill({ ...drill, open: true })} />}
      {drill?.open && <DrillPanel source={drill} onClose={() => setDrill(null)} />}
      {!paper && <ReportAlerts key={id} reportId={id} />}
      <SharePanel kind="report" id={id} open={shareOpen} onClose={() => setShareOpen(false)} />
    </div>
  );
}
