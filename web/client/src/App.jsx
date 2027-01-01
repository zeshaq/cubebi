import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import AiBanner from './components/AiBanner.jsx';
import { printRoute } from './components/printRoute.js';
import './print.css';
import { api, can, keepCsrfToken, lastLoadAgain, loadAgain, onSessionChanged, redirectToSignIn, sentToSignIn, setSession } from './api.js';
import { SessionServiceBanner, SignedOutView, SignInView, UnsupportedView, UserMenu } from './AuthViews.jsx';
import { asksAgain, contextSentence, offersViewAs, pageStep } from './components/viewAs.js';
import NoAccess from './ui/NoAccess.jsx';
import ErrorState from './ui/ErrorState.jsx';
import Shell from './ui/Shell.jsx';
import ViewAsBanner, { ViewChangedNotice } from './ui/ViewAsBanner.jsx';
import Skeleton from './ui/Skeleton.jsx';
import { sessionMarker } from './api.js';

// A tab open through a deployment may request an old hashed file. Leave the
// navigation and session controls available if that page cannot be loaded.
function PageUnavailable() {
  return <div className="page">
    <ErrorState message="Could not load this page. Save any work first, then reload."
      retryLabel="Reload" onRetry={() => window.location.reload()} />
  </div>;
}

const route = load => lazy(() => load().catch(() => ({ default: PageUnavailable })));

const ApproveContent = route(() => import('./pages/ApproveContent.jsx'));
const Explore = route(() => import('./pages/Explore.jsx'));
const Chat = route(() => import('./pages/Chat.jsx'));
const Inbox = route(() => import('./pages/Inbox.jsx'));
const Home = route(() => import('./pages/Home.jsx'));
const Dashboards = route(() => import('./pages/Dashboards.jsx'));
const Dashboard = route(() => import('./pages/Dashboard.jsx'));
const Model = route(() => import('./pages/Model.jsx'));
const ModelEditor = route(() => import('./pages/ModelEditor.jsx'));
const Queries = route(() => import('./pages/Queries.jsx'));
const Performance = route(() => import('./pages/Performance.jsx'));
const Jobs = route(() => import('./pages/Jobs.jsx'));
const Usage = route(() => import('./pages/Usage.jsx'));
const AiUsage = route(() => import('./pages/AiUsage.jsx'));
const AuditLog = route(() => import('./pages/AuditLog.jsx'));
const People = route(() => import('./pages/People.jsx'));
const Groups = route(() => import('./pages/Groups.jsx'));
const Reports = route(() => import('./pages/Reports.jsx'));
const ReportView = route(() => import('./pages/ReportView.jsx'));

function useHash(draftGuard) {
  const [hash, setHash] = useState(window.location.hash || '#/dashboards');
  useEffect(() => {
    let ticket = 0;
    const f = async () => {
      const turn = ++ticket;
      const next = window.location.hash || '#/dashboards';
      const path = next.split('?')[0];
      const guard = draftGuard.current;
      if (guard && path !== guard.source.split('?')[0] && path !== '#/sign-in' && path !== '#/signed-out') {
        const saved = await guard.check();
        if (turn !== ticket || next !== (window.location.hash || '#/dashboards')) return;
        if (!saved && draftGuard.current === guard) {
          // The browser has already moved. Return to the editor's actual
          // entry so Back still reaches the previous page after recovery.
          const navigation = window.navigation;
          const source = navigation?.entries().find(item => item.key === guard.entry);
          if (source && source.index !== navigation.currentEntry.index) {
            window.history.go(source.index - navigation.currentEntry.index);
          } else {
            // Older browsers and replaced entries have no traversable key.
            window.history.replaceState(window.history.state, '', guard.source);
          }
          return;
        }
      }
      if (guard && path === guard.source.split('?')[0]) {
        guard.source = next;
        guard.entry = window.navigation?.currentEntry?.key;
      }
      setHash(next);
    };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, [draftGuard]);
  return hash;
}

// The navigation and its permission rules are in the rail (ui/Shell.jsx, NAV; plan 2.0 package 2), unchanged. Reports
// were charts until plan 1.6 package 1: #/reports and #/reports/<id> replace #/charts and #/chart/<id>, with no alias, so an
// old link of those two opens the dashboards.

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

/**
 * Keeps the page in step with what the session is decided with (plan 1.4 package 9, D-1.4-ag and D-1.4-ah). `drawn` is the
 * answer of GET /api/me the page was drawn with (null while nobody is signed in). It gives the latest answer, which the
 * banner, the entry and the rail's line always follow, and whether the page is held back with the notice.
 *
 * - GET /api/me is asked again when the tab becomes visible or the window gets focus, when the address changes, after a 403
 *   with the role refusal, after a start or stop of this tab that failed (its answer may have been lost), and when another
 *   tab of this browser started or stopped a context; for an admin, and for anyone while a context is shown (asksAgain). Nothing is asked by a timer: a request every so often would keep a session that is
 *   left alone from ending. One request at a time; whatever comes while one runs makes one more.
 * - When the answer differs from the drawn one in the subject, a role or the context, the page loads again. It is held back
 *   when this tab loaded again a few seconds ago, or holds unsaved changes: then the page keeps the user and the permissions
 *   it was drawn with, so that an open report is not swapped for NoAccess, and the notice says so. The one timer here waits
 *   for that time's end; it asks nothing and only looks at the latest answer (pageStep).
 * - A 401 and a 503 go the way every request's do; any other failure changes nothing, and the next occasion asks again.
 *   Once a 401, of this or of another request, has sent the browser to sign-in, nothing is asked while it leaves: a second
 *   401 would show the view of a browser that keeps no session.
 */
function useSessionInStep(drawn, unsaved) {
  const [latest, setLatest] = useState(drawn);
  const [held, setHeld] = useState(false);
  const [tick, setTick] = useState(0);
  const now = useRef({ drawn: null, latest: null });
  const asking = useRef(null); // { again } while a request runs
  const missed = useRef(false); // another tab's message before the first answer was here

  const ask = useCallback(async (event) => {
    const { drawn: d, latest: l } = now.current;
    if (!d) {
      if (event?.type === 'message') missed.current = true;
      return;
    }
    // The API session can change before React updates the drawn user.
    const session = sessionMarker();
    if (!session || (!asksAgain(l) && !asksAgain(d)) || sentToSignIn()) return;
    if (asking.current) {
      asking.current.again = true;
      return;
    }
    const run = { again: false };
    asking.current = run;
    const stillHere = () => now.current.drawn === d && sessionMarker() === session;
    try {
      const me = await api.get('/api/me', { redirect401: false });
      if (stillHere()) {
        // A newer token of the same person is the one their next save needs. Another person's is never handed to this page.
        if (me.sub === d.sub) keepCsrfToken(me);
        now.current.latest = me;
        setLatest(me);
      }
    } catch (e) {
      // After a sign-out of this tab its own view is shown, so a 401 that arrives then sends nobody to the sign-in.
      if (e.status === 401 && stillHere() && !sentToSignIn()) redirectToSignIn();
    } finally {
      asking.current = null;
      if (run.again && stillHere()) ask();
    }
  }, []);

  useEffect(() => {
    now.current = { drawn, latest: drawn };
    setLatest(drawn);
    if (drawn && missed.current) ask();
    missed.current = false;
  }, [drawn, ask]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') ask(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', ask);
    window.addEventListener('hashchange', ask);
    window.addEventListener('cubebi-role-refused', ask);
    window.addEventListener('cubebi-view-as-failed', ask);
    const noMessages = onSessionChanged(ask);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', ask);
      window.removeEventListener('hashchange', ask);
      window.removeEventListener('cubebi-role-refused', ask);
      window.removeEventListener('cubebi-view-as-failed', ask);
      noMessages();
    };
  }, [ask]);

  useEffect(() => {
    if (!drawn || !latest) {
      setHeld(false);
      return undefined;
    }
    const { step, wait } = pageStep({ drawn, latest, now: Date.now(), last: lastLoadAgain(), unsaved });
    setHeld(step === 'hold');
    if (step === 'load') loadAgain();
    if (step !== 'hold' || !wait) return undefined;
    const timer = setTimeout(() => setTick((n) => n + 1), wait);
    return () => clearTimeout(timer);
  }, [drawn, latest, unsaved, tick]);

  return { latest: latest || drawn, held };
}

/**
 * Whether an open page holds unsaved changes, told by the pages themselves: Explore and the dashboard call the function it
 * gives with a key of their own and true or false.
 */
function useUnsaved() {
  const keys = useRef(new Set());
  const [unsaved, setUnsaved] = useState(false);
  const tell = useCallback((key, value) => {
    if (value) keys.current.add(key);
    else keys.current.delete(key);
    setUnsaved(keys.current.size > 0);
  }, []);
  return [unsaved, tell];
}

export default function App() {
  const draftGuard = useRef(null);
  const hash = useHash(draftGuard);
  const path = hash.split('?')[0];
  const [, section, id] = path.split('/');
  const navigate = (h) => { window.location.hash = h; };
  const [user, setUser] = useState(null);
  const [startupError, setStartupError] = useState('');
  const [signedOut, setSignedOut] = useState(false);
  const [unsupported, setUnsupported] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [startupAttempt, setStartupAttempt] = useState(0);
  const [unsaved, tellUnsaved] = useUnsaved();
  const { latest, held } = useSessionInStep(user, unsaved);
  const [status, setStatus] = useState(null);
  // The renderer may only read the printed object, current identity and tile data.
  const paper = printRoute(hash);
  const eligible = user && !paper && !held && !user.viewAs && !latest?.viewAs && can('content.read');
  const chat = eligible && status?.user === user && status.enabled ? status : null;
  useEffect(() => {
    if (!eligible) return;
    let live = true;
    api.get('/api/chat/status').then(result => {
      if (live) setStatus({ ...result, user });
    }).catch(() => { if (live) setStatus({ user, enabled: false }); });
    return () => { live = false; };
  }, [user, eligible]);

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
    const session = sessionMarker();
    setStartupError('');
    api.get('/api/me', { redirect401: false }).then((me) => {
      if (!live || sessionMarker() !== session) return;
      setSession(me);
      setUser(me);
    }).catch((e) => {
      if (!live || sessionMarker() !== session) return;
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
  if (section === 'explore') page = can('content.write') ? <Explore key={id || 'new'} reportId={id} navigate={navigate} tellUnsaved={tellUnsaved} /> : <NotForRole />;
  else if (section === 'apply') page = can('content.write') ? <ApproveContent key={id} challenge={id} /> : <NotForRole />;
  else if (section === 'chat') page = chat ? <Chat canScheduleQuestion={chat.canScheduleQuestion} aiProvider={chat.aiProvider} rowLimit={chat.rowLimit} retentionDays={chat.retentionDays} />
    : <div className="page">{eligible && status?.user !== user ? 'Checking chat availability…' : 'Chat is unavailable.'}</div>;
  else if (section === 'inbox') page = <Inbox />;
  else if (section === 'reports' && id) page = <ReportView key={id} id={id} />;
  else if (section === 'reports') page = <Reports />;
  else if (section === 'home') page = <Home key={id || 'home'} id={id || undefined} navigate={navigate} />;
  else if (section === 'model') page = can('cube.sql') ? <Model admin={can('admin') && !contextSentence(latest)} /> : <NotForRole />;
  else if (section === 'model-editor') page = can('admin') ? <ModelEditor draftGuard={draftGuard} tellUnsaved={tellUnsaved} /> : <NotForRole />;
  else if (section === 'queries') page = can('query-log.read') ? <Queries key={id || 'list'} id={id} /> : <NotForRole />;
  else if (section === 'performance') page = can('query-log.read') ? <Performance /> : <NotForRole />;
  else if (section === 'jobs') page = can('admin') ? <Jobs /> : <NotForRole />;
  else if (section === 'usage') page = can('admin') ? <Usage /> : <NotForRole />;
  else if (section === 'ai-usage') page = can('admin') ? <AiUsage /> : <NotForRole />;
  else if (section === 'audit-log') page = can('admin') ? <AuditLog /> : <NotForRole />;
  else if (section === 'people') page = can('admin') ? <People key={id || 'list'} id={id} /> : <NotForRole />;
  else if (section === 'groups') page = can('admin') ? <Groups key={id || 'list'} id={id} /> : <NotForRole />;
  else if (section === 'dashboards' && id) page = <Dashboard chat={chat} draftGuard={draftGuard} key={id} id={id} navigate={navigate} tellUnsaved={tellUnsaved} />;
  else page = <Dashboards navigate={navigate} />;

  const onSignedOut = (everywhere = false) => {
    setSignedOut(everywhere ? 'everywhere' : 'one');
    setUser(null);
    window.location.hash = '#/signed-out';
  };

  const context = contextSentence(latest);
  if (paper) {
    return (
      <main className="paper">
        {context && <p role="status">{context}</p>}
        <ViewChangedNotice shown={held} unsaved={unsaved} onLoadAgain={loadAgain} />
        <SessionServiceBanner count={retryCount} />
        <nav className="paper-toolbar">
          <a href={paper.back}>Back to {paper.kind === 'reports' ? 'report' : 'dashboard'}</a>
          <button type="button" onClick={() => window.print()}>Print</button>
        </nav>
        <Suspense fallback={<Skeleton block />}>
          {paper.kind === 'reports'
            ? <ReportView key={paper.id} id={paper.id} paper />
            : <Dashboard key={paper.id} id={paper.id} paper navigate={navigate} tellUnsaved={tellUnsaved} />}
        </Suspense>
      </main>
    );
  }
  return (
    <Shell
      section={section}
      chat={!!chat}
      banner={(
        <>
          {context && <ViewAsBanner text={context} csrf={latest.csrfToken} unsaved={unsaved} />}
          <ViewChangedNotice shown={held} unsaved={unsaved} onLoadAgain={loadAgain} />
          <SessionServiceBanner count={retryCount} />
          {chat && <AiBanner aiProvider={chat.aiProvider} rowLimit={chat.rowLimit} />}
        </>
      )}
      context={context}
      waits={retryCount}
      account={(compact, closeNavigation) => (
        <UserMenu
          user={user}
          onSignedOut={onSignedOut}
          compact={compact}
          viewAs={{ offered: offersViewAs(latest), csrf: latest.csrfToken, closeNavigation }}
        />
      )}
    >
      <Suspense fallback={<Skeleton block />}>{page}</Suspense>
    </Shell>
  );
}
