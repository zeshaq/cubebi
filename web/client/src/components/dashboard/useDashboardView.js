import { useEffect, useMemo, useRef, useState } from 'react';
import { currentMe, loadMeta } from '../../api.js';
import { defaults, formatView, parseView, viewModel } from './viewState.js';

function address(path) {
  return location.hash.startsWith(path + '?') ? location.hash.slice(path.length + 1) : '';
}

// Page navigation belongs to App. Back and Forward within the same dashboard
// reuse this page, while pushState needs an explicit local update.
export default function useDashboardView(id, dashboard, editing, paper = false) {
  const path = (paper ? '#/print/dashboards/' : '#/dashboards/') + id;
  const [search, setSearch] = useState(() => address(path));
  const current = useRef(search);
  function remember(next) {
    current.current = next;
    setSearch(next);
  }
  const [notice, setNotice] = useState('');
  const [meta, setMeta] = useState(null);
  const [error, setError] = useState(null);
  const country = currentMe()?.country;
  const model = useMemo(() => viewModel(dashboard, meta, country), [dashboard, meta, country]);
  const needsMeta = Boolean(dashboard);
  const loading = needsMeta && !meta;
  useEffect(() => {
    if (!loading || error) return undefined;
    let active = true;
    loadMeta().then(data => { if (active) setMeta(data); }, e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [loading, error]);

  useEffect(() => {
    const read = () => {
      // A history traversal can dispatch both events. Ignore the echo after
      // replacing a malformed link so its notice stays visible.
      if (location.hash.split('?')[0] !== path || address(path) === current.current) return;
      setNotice('');
      remember(address(path));
    };
    window.addEventListener('hashchange', read);
    window.addEventListener('popstate', read);
    return () => {
      window.removeEventListener('hashchange', read);
      window.removeEventListener('popstate', read);
    };
  }, [path]);

  const state = useMemo(() => parseView(search, model), [search, model]);
  const href = query => path + (query ? '?' + query : '');
  useEffect(() => {
    if (editing || !dashboard || loading || location.hash.split('?')[0] !== path || address(path) !== search) return;
    const canonical = formatView(state, model);
    if (state.reasons.length) setNotice('Part of this link could not be applied. ' + state.reasons.join(' '));
    const clean = canonical ?? '';
    if (canonical === null) setNotice('This view is too long to share. The saved view is shown.');
    if (location.hash !== href(clean)) {
      history.replaceState(history.state, '', href(clean));
      remember(clean);
    }
  }, [search, model, state, dashboard, loading, path, editing]);

  function change(patch) {
    if (editing || loading || location.hash.split('?')[0] !== path) return;
    const next = formatView({ ...state, ...patch }, model);
    if (next === null || parseView(next, model).reasons.length) {
      setNotice('This choice is invalid or too long for a link. The previous view is still active.');
      return;
    }
    if (next !== search) {
      try { history.pushState(history.state, '', href(next)); }
      catch { setNotice('The address could not be updated. The previous view is still active.'); return; }
      remember(next);
    }
    setNotice('');
  }
  function applyPreset(encoded) {
    const parsed = parseView(encoded, model);
    change({ choices: parsed.choices, passed: parsed.passed, values: parsed.values, cross: parsed.cross, range: parsed.range });
    if (parsed.reasons.length) setNotice('Some preset settings no longer apply. ' + parsed.reasons.join(' '));
  }
  const timeZone = dashboard?.layout?.timeZone;
  const view = useMemo(() => ({ ...model, timeZone, cubes: meta || [], ...(editing ? defaults() : state) }), [model, meta, state, editing, timeZone]);
  return { view, change, applyPreset, encoded: formatView(state, model), notice, dismiss: () => setNotice(''), loading, error, retry: () => setError(null) };
}
