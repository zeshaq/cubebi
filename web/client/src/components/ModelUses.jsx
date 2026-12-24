export default function ModelUses({ member, reports = [], dashboards = [] }) {
  if (!reports.length) return <span className="muted small">No visible reports</span>;
  const uses = [
    ...reports.map(item => ({ ...item, label: 'Report', href: `#/reports/${item.id}` })),
    ...dashboards.map(item => ({ ...item, label: 'Dashboard', href: `#/dashboards/${item.id}` })),
  ];
  return (
    <details>
      <summary aria-label={`Where used for ${member}`}>
        {reports.length} {reports.length === 1 ? 'report' : 'reports'} · {dashboards.length} {dashboards.length === 1 ? 'dashboard' : 'dashboards'}
      </summary>
      <ul>
        {uses.map(item => (
          <li key={item.href}>
            <span className="muted small">{item.label} </span>
            <a href={item.href}>{item.name}</a>
          </li>
        ))}
      </ul>
    </details>
  );
}
