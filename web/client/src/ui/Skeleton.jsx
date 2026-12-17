// The loading state (pattern 5 of plan 2.0): grey bars in the shape of what is coming, never an endless spinner. It is
// announced once as "Loading…" (role="status"); the bars are hidden from assistive technology. The wait it shows
// belongs to the caller, which owns its limit and its way out.

const strings = {
  loading: 'Loading…',
};

export default function Skeleton({ lines = 3, label = strings.loading, block = false }) {
  return (
    <div className="skeleton" role="status" aria-busy="true">
      <span className="visually-hidden">{label}</span>
      {block && <div className="skeleton-block" aria-hidden="true" />}
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="skeleton-line" aria-hidden="true" />
      ))}
    </div>
  );
}
