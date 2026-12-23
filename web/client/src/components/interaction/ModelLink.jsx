import { useEffect, useState } from 'react';
import { api, currentMe } from '../../api.js';
import useCubeQuery from '../useCubeQuery.js';
import { readOutsideLink } from '../table/outsideLink.js';
import { linkQuery } from './linkQuery.js';
import { readDashboardLink } from './links.js';
import { dashboardHref } from './landing.js';

export default function ModelLink({ mark, link, meta, onClose }) {
  const hosts = currentMe()?.linkHosts || [];
  const query = link.dashboard || hosts.length ? linkQuery(mark, link) : null;
  const { loading, error, resultSet, query: answered } = useCubeQuery(query);
  const rows = query && JSON.stringify(query) === JSON.stringify(answered) && !loading && !error
    ? resultSet?.rawData() : null;
  const text = rows?.length === 1 ? rows[0][link.hidden] : null;
  const parsed = link.dashboard && readDashboardLink(text, link);
  const slug = parsed?.slug;
  const [lookup, setLookup] = useState(null);
  useEffect(() => {
    if (!slug) return;
    let live = true;
    api.get('/api/dashboard-links/' + encodeURIComponent(slug)).then(
      target => { if (live) setLookup({ slug, target }); },
      () => { if (live) setLookup({ slug, target: null }); },
    );
    return () => { live = false; };
  }, [slug]);

  if (loading || (slug && lookup?.slug !== slug)) return <span role="status">Checking link…</span>;
  if (!link.dashboard) {
    const href = text && readOutsideLink(text, hosts);
    return href ? <p><a href={href} target="_blank" rel="noopener noreferrer">{link.label}</a></p> : null;
  }
  if (!parsed || !lookup?.target) return null;
  const href = dashboardHref(lookup.target, parsed.params, meta);
  return href ? <p><a href={href} onClick={onClose}>Open in {lookup.target.name || link.label}</a></p> : null;
}
