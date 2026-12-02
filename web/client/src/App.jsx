import { useEffect, useState } from 'react';
import Explore from './pages/Explore.jsx';
import Charts from './pages/Charts.jsx';
import Dashboards from './pages/Dashboards.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Model from './pages/Model.jsx';
import { setThemePref } from './theme.js';

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/dashboards');
  useEffect(() => {
    const f = () => setHash(window.location.hash || '#/dashboards');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash;
}

const NAV = [['#/dashboards', 'Dashboards'], ['#/explore', 'Explore'], ['#/charts', 'Charts'], ['#/model', 'Data model']];

export default function App() {
  const hash = useHash();
  const [, section, id] = hash.split('/');
  const navigate = (h) => { window.location.hash = h; };
  const [pref, setPref] = useState(() => localStorage.getItem('cubebi-theme') || 'system');

  let page;
  if (section === 'explore') page = <Explore key={id || 'new'} chartId={id} navigate={navigate} />;
  else if (section === 'charts') page = <Charts />;
  else if (section === 'model') page = <Model />;
  else if (section === 'dashboards' && id) page = <Dashboard key={id} id={id} navigate={navigate} />;
  else page = <Dashboards navigate={navigate} />;

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/dashboards" className="brand">CubeBI</a>
        <nav>
          {NAV.map(([h, label]) => (
            <a key={h} href={h} className={`#/${section}` === h ? 'active' : ''}>{label}</a>
          ))}
        </nav>
        <select className="theme" aria-label="Theme" value={pref} onChange={(e) => { setPref(e.target.value); setThemePref(e.target.value); }}>
          <option value="system">System theme</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
      </header>
      <main>{page}</main>
    </div>
  );
}
