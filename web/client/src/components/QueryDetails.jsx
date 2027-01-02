import SidePanel from '../ui/SidePanel.jsx';

const strings = {
  title: 'Query details',
  identity: 'Identity',
  timing: 'Timing',
  error: 'Error',
  sql: 'Generated SQL',
  query: 'Query',
  time: 'Time',
  status: 'Status',
  event: 'Event',
  apiType: 'API type',
  database: 'Database',
  user: 'User',
  subject: 'Subject',
  requestId: 'Request ID',
  entry: 'Log entry',
  duration: 'Duration',
  queueWait: 'Queue wait',
  cacheHit: 'Cache hit',
  preAggregations: 'Pre-aggregations used',
  none: '—',
  noSql: 'No SQL recorded.',
  noQuery: 'No query recorded.',
  yes: 'Yes',
  no: 'No',
};

function display(value) {
  return value === null || value === undefined || value === '' ? strings.none : String(value);
}

function Detail({ label, children }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function QueryDetails({ row, onClose }) {
  const queryText = row.query == null ? null : JSON.stringify(row.query, null, 2);
  const at = new Date(row.at);
  const boolean = (value) => value == null ? strings.none : value ? strings.yes : strings.no;
  const ms = (value) => value == null ? strings.none : value + ' ms';

  return (
    <SidePanel
      modalOnPhone
      open
      focusKey={row.id}
      title={strings.title}
      onClose={onClose}
    >
      <section>
        <h3>{strings.identity}</h3>
        <dl className="directory-details">
          <Detail label={strings.time}>
            <time dateTime={row.at}>{at.toLocaleString()}</time>
          </Detail>
          <Detail label={strings.status}>
            {row.status === 'success' ? 'Success' : row.status === 'error' ? 'Error' : display(row.status)}
          </Detail>
          <Detail label={strings.event}>{display(row.event)}</Detail>
          <Detail label={strings.apiType}>{display(row.api_type)}</Detail>
          <Detail label={strings.database}>{display(row.db_type)}</Detail>
          <Detail label={strings.user}>{display(row.username)}</Detail>
          <Detail label={strings.subject}>{display(row.user_sub)}</Detail>
          <Detail label={strings.requestId}>{display(row.request_id)}</Detail>
          <Detail label={strings.entry}>{display(row.id)}</Detail>
        </dl>
      </section>

      <section>
        <h3>{strings.timing}</h3>
        <dl className="directory-details">
          <Detail label={strings.duration}>{ms(row.duration_ms)}</Detail>
          <Detail label={strings.queueWait}>{ms(row.queue_wait_ms)}</Detail>
          <Detail label={strings.cacheHit}>{boolean(row.cache_hit)}</Detail>
          <Detail label={strings.preAggregations}>{boolean(row.used_pre_aggregations)}</Detail>
        </dl>
      </section>

      {row.error && (
        <section>
          <h3>{strings.error}</h3>
          <pre className="code" tabIndex={0} aria-label={strings.error}>{row.error}</pre>
        </section>
      )}

      <section>
        <h3>{strings.sql}</h3>
        {row.sql ? (
          <pre className="code" tabIndex={0} aria-label={strings.sql}>{row.sql}</pre>
        ) : (
          <p className="muted">{strings.noSql}</p>
        )}
      </section>

      <section>
        <h3>{strings.query}</h3>
        {queryText ? (
          <pre className="code" tabIndex={0} aria-label={strings.query}>{queryText}</pre>
        ) : (
          <p className="muted">{strings.noQuery}</p>
        )}
      </section>
    </SidePanel>
  );
}
