import { useEffect, useState } from 'react';
import Explore from './pages/Explore.jsx';
import Charts from './pages/Charts.jsx';
import Dashboards from './pages/Dashboards.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Model from './pages/Model.jsx';
import ChartView from './pages/ChartView.jsx';
import { api, can, redirectToSignIn, setSession } from './api.js';
import { SessionServiceBanner, SignedOutView, SignInView, UnsupportedView, UserMenu } from './AuthViews.jsx';
import { setThemePref } from './theme.js';
import NoAccess from './ui/NoAccess.jsx';
import ErrorState from './ui/ErrorState.jsx';

function useHash() {
  const [hash, setHash] = useState(window.location.hash || '#/dashboards');
  useEffect(() => {
    const f = () => setHash(window.location.hash || '#/dashboards');
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return hash;
}

// Each entry: the address, the label, and the permission it needs (plan 1.5 package 1): Explore needs content.write; the
// Model page needs cube.sql, as D-1.5-b gives it to Developers. Hidden for display only: the page reads plain meta, which
// every role needs for its charts, and the server refuses meta's internals (meta with a query string) below Developer.
const NAV = [
  ['#/dashboards', 'Dashboards', null],
  ['#/explore', 'Explore', 'content.write'],
  ['#/charts', 'Charts', null],
  ['#/model', 'Data model', 'cube.sql'],
];

/**
 * The page for an address the role cannot use (typed into the address bar): NoAccess with the role message, not a broken
 * page. These two client-side gates are, with the server's body "Not allowed for your role", the only causes of NoAccess
 * (rule R5 of plan 2.0).
 */
function NotForRole() {
  return (
    <div className="page">
      <NoAccess />
    </div>
  );
}

export default function App() {
  const hash = useHash();
  const path = hash.split('?')[0];
  const [, section, id] = path.split('/');
  const navigate = (h) => { window.location.hash = h; };
  const [pref, setPref] = useState(() => localStorage.getItem('cubebi-theme') || 'system');
  const [user, setUser] = useState(null);
  const [startupError, setStartupError] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [startupAttempt, setStartupAttempt] = useState(0);

  useEffect(() => {
    const retry = (event) => setRetryCount(event.detail.count);
    const stopped = () => setUnsupported(true);
    window.addEventListener('cubebi-session-retry', retry);
    window.addEventListener('cubebi-sign-in-unsupported', stopped);
    return () => {
      window.removeEventListener('cubebi-session-retry', retry);
      window.removeEventListener('cubebi-sign-in-unsupported', stopped);
    };
  }, []);

  useEffect(() => {
    if (user || signedOut || unsupported || path === '#/sign-in' || path === '#/signed-out') return;
    let live = true;
    setStartupError('');
    api.get('/api/me', { redirect401: false }).then((me) => {
      if (!live) return;
      setSession(me);
      setUser(me);
    }).catch((e) => {
      if (!live) return;
      if (e.message === 'Not signed in') redirectToSignIn();
      else setStartupError(e.message);
    });
    return () => { live = false; };
  }, [hash, path, signedOut, unsupported, user, startupAttempt]);

  useEffect(() => {
    if (path !== '#/signed-out') setSignedOut(false);
  }, [path]);

  if (unsupported) return <UnsupportedView />;
  if (signedOut || path === '#/signed-out') return <SignedOutView everywhere={signedOut === 'everywhere'} />;
  if (path === '#/sign-in') return <SignInView hash={hash} />;
  if (!user) {
    return (
      <main className="auth-page">
        <SessionServiceBanner count={retryCount} />
        {startupError
          ? (
            <section className="card auth-card">
              <h1>CubeBI could not open</h1>
              <ErrorState message={startupError} onRetry={() => setStartupAttempt((n) => n + 1)} />
            </section>
          )
          : <p className="muted">Loading CubeBI…</p>}
      </main>
    );
  }

  let page;
  if (section === 'explore') page = can('content.write') ? <Explore key={id || 'new'} chartId={id} navigate={navigate} /> : <NotForRole />;
  else if (section === 'chart' && id) page = <ChartView key={id} id={id} />;
  else if (section === 'charts') page = <Charts />;
  else if (section === 'model') page = can('cube.sql') ? <Model /> : <NotForRole />;
  else if (section === 'dashboards' && id) page = <Dashboard key={id} id={id} navigate={navigate} />;
  else page = <Dashboards navigate={navigate} />;

  const onSignedOut = (everywhere = false) => {
    setSignedOut(everywhere ? 'everywhere' : 'one');
    setUser(null);
    window.location.hash = '#/signed-out';
  };

  return (
    <div className="app">
      <header className="topbar">
        <a href="#/dashboards" className="brand">CubeBI</a>
        <nav>
          {NAV.filter(([, , needs]) => !needs || can(needs)).map(([h, label]) => (
            <a key={h} href={h} className={`#/${section}` === h || (section === 'chart' && h === '#/charts') ? 'active' : ''}>{label}</a>
          ))}
        </nav>
        <select className="theme" aria-label="Theme" value={pref} onChange={(e) => { setPref(e.target.value); setThemePref(e.target.value); }}>
          <option value="system">System theme</option>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </select>
        <UserMenu user={user} onSignedOut={onSignedOut} />
      </header>
      <SessionServiceBanner count={retryCount} />
      <main>{page}</main>
    </div>
  );
}
