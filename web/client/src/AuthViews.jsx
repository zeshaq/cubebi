import { useEffect, useRef, useState } from 'react';
import { restartSignIn, retrySessionRequests, signOutSession } from './api.js';
import Button from './ui/Button.jsx';
import Dialog from './ui/Dialog.jsx';
import Menu from './ui/Menu.jsx';
import Icon from './ui/icons.jsx';
import ViewAsPanel from './ui/ViewAsPanel.jsx';

// The account menu's texts (rule R4 of plan 2.0: kept together, never inline in markup).
const USER_MENU = {
  menu: 'Account',
  viewAs: 'View as…',
  signOut: 'Sign out',
  signingOut: 'Signing out…',
  everywhere: 'Sign out everywhere',
  confirmTitle: 'Sign out everywhere',
  confirmText: 'End every CubeBI session for this user, including sessions in other browsers?',
  confirm: 'Yes, sign out everywhere',
  confirming: 'Signing out everywhere…',
  cancel: 'Cancel',
  // While the request waits for the sign-in service: the first wait ends with one automatic retry (api.js), so it says
  // so; a later wait has none left.
  waitingAutomatic: 'The sign-in service is not answering, so nothing has been signed out yet. CubeBI will try again by itself in a few seconds, which signs you out everywhere if the service answers. Try again now, or cancel to stay signed in.',
  waiting: 'The sign-in service is not answering, so nothing has been signed out yet. Try again, or cancel to stay signed in.',
  retry: 'Try again',
};

const SIGN_IN_ERRORS = {
  state: 'The sign-in response did not match a sign-in started in this browser. Start again.',
  expired: 'The sign-in took too long. Start again.',
  denied: 'Sign-in was denied or cancelled.',
  failed: 'CubeBI could not complete sign-in. Start again, or contact an administrator if it keeps failing.',
};

export function SignInView({ hash }) {
  const code = new URLSearchParams(hash.split('?')[1] || '').get('error') || 'failed';
  // Only the four codes' own keys: a value such as __proto__ or constructor must not select an inherited property.
  const message = Object.hasOwn(SIGN_IN_ERRORS, code) ? SIGN_IN_ERRORS[code] : SIGN_IN_ERRORS.failed;
  return (
    <main className="auth-page">
      <section className="card auth-card">
        <h1>Sign in to CubeBI</h1>
        <p className="error">{message}</p>
        <p className="muted">If sign-in keeps returning here, delete the site data or cookies for 127.0.0.1 in your browser, then try again. A cookie planted with another path can otherwise keep the session cookie from being read.</p>
        <Button variant="primary" onClick={restartSignIn}>Sign in</Button>
      </section>
    </main>
  );
}

export function SignedOutView({ everywhere = false }) {
  return (
    <main className="auth-page">
      <section className="card auth-card">
        <h1>{everywhere ? 'You are signed out everywhere' : 'You are signed out'}</h1>
        <p className="muted">{everywhere ? 'Every CubeBI session for this user has ended.' : 'This CubeBI session has ended.'} Keycloak does not need to be opened.</p>
        <Button variant="primary" onClick={restartSignIn}>Sign in</Button>
      </section>
    </main>
  );
}

export function UnsupportedView() {
  return (
    <main className="auth-page">
      <section className="card auth-card">
        <h1>Sign-in could not keep a session</h1>
        <p>The browser was sent to sign-in twice without a CubeBI session appearing. Until CubeBI has HTTPS, use Chrome at <code>http://127.0.0.1:18450</code>. Safari does not keep the required Secure cookie on plain HTTP.</p>
        <p className="muted">If this happens in Chrome, delete the site data or cookies for 127.0.0.1 before trying again.</p>
      </section>
    </main>
  );
}

export function SessionServiceBanner({ count }) {
  if (!count) return null;
  return (
    <div className="session-service" role="alert">
      <span>The sign-in service is not answering. Your page and its changes are still here. CubeBI will try again automatically.</span>
      <Button onClick={retrySessionRequests}>Try again</Button>
    </div>
  );
}

// The account menu (Menu): the person's name and e-mail, "Sign out" and "Sign out everywhere". Plain sign-out runs from the
// menu, which stays open to show its progress or failure; "Sign out everywhere" asks first, in a Dialog (a confirmation),
// which shows its own progress and failure. Both call the same signOutSession as before. It sits at the foot of the
// navigation rail (Shell); `compact` (the collapsed rail) shows an icon as the trigger, named by the fixed "Account".
//
// The modal dialog makes the page behind it inert, the sign-in service banner and its "Try again" included. So when the
// confirmed sign-out waits for the sign-in service (a 503 the platform answers before acting), the dialog itself is the
// way out: it says so (and whether CubeBI will send the request again by itself), its confirm button becomes "Try again"
// (sends that request again now) and Cancel and Escape drop the waiting request (it is never sent) and close the dialog,
// still signed in. While the request is being sent, the dialog is busy as before, and Cancel does nothing: a request that
// has been sent cannot be called back. Whether it waits or is being sent is read from refs set at the moment it starts
// or stops (api.js calls onWait synchronously), not from the last render, so a Cancel in the render between a retry
// starting and the dialog turning busy neither aborts a signal no wait listens to any more nor closes the dialog (G1
// pass 3 of plan 2.0 package 1, note 4). When the menu is unmounted (the app leaves the shell) a waiting "Sign out
// everywhere" is dropped and no further request of it is started (note 6): nothing would show it any more. A plain
// "Sign out" is not dropped (G1 of package 2, note 2): it ends only this browser's session, which the person asked for,
// so it goes on as it did before package 2 (its automatic retry included), and a signed-out view opened by hand in the
// meantime is not left showing while the session lives once the service answers.
// On a narrow screen a plain "Sign out" that starts waiting closes the navigation overlay (Shell), so the banner's notice
// and "Try again" are in reach; the dialog's wait keeps the overlay, as the dialog is the way out then.
//
// `viewAs` ({ offered, csrf, closeNavigation }) is the admin's entry "View as…" above "Sign out" (plan 1.4 package 9): it is
// offered by the latest GET /api/me (offersViewAs), never by `user`, the answer the page was drawn with. It opens
// ui/ViewAsPanel.jsx. On a narrow screen the open navigation, which makes the page inert and holds focus, is closed first.
// When the panel closes, focus goes to this menu's button, or, where the closed navigation hides it, to the bar's "Open
// navigation".
export function UserMenu({ user, onSignedOut, compact = false, viewAs = {} }) {
  const [busy, setBusy] = useState(false);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [error, setError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [retryWaiting, setRetryWaiting] = useState(null);
  const abort = useRef(null);
  const waitingNow = useRef(false);
  const sending = useRef(false);
  useEffect(() => () => abort.current?.abort(), []);
  const [panelWanted, setPanelWanted] = useState(false);
  const panel = panelWanted && Boolean(viewAs.offered);
  const root = useRef(null);
  const panelWas = useRef(false);
  useEffect(() => {
    if (!viewAs.offered) setPanelWanted(false);
    // The panel's own clean-up (SidePanel) runs before this, so this focus is the one that stays.
    if (panelWas.current && !panel) {
      const button = root.current?.querySelector('button');
      const shown = button && button.getClientRects().length > 0;
      (shown ? button : document.querySelector('.shell-bar button'))?.focus();
    }
    panelWas.current = panel;
  }, [panel, viewAs.offered]);
  // The trigger shows the person's name, or the fixed "Account" as its visible text when there is no name at all (an
  // empty, icon-like trigger is what Menu refuses without a fixed label, menuTriggerName).
  const name = String(user.displayName || '').trim() || String(user.username || '').trim();
  const signOut = async (everywhere) => {
    setBusy(everywhere ? 'everywhere' : 'one');
    setError('');
    setConfirmError('');
    // Only "Sign out everywhere" can be dropped (its Cancel, or the menu unmounted); a plain sign-out has no signal.
    const controller = everywhere ? new AbortController() : null;
    abort.current = controller;
    sending.current = true;
    // Called by api.js synchronously when the request starts waiting (run, { automatic }) and stops (null).
    const onWait = everywhere
      ? (run, info) => {
        waitingNow.current = Boolean(run);
        setRetryWaiting(run ? { run, automatic: Boolean(info?.automatic) } : null);
      }
      : undefined;
    try {
      // false: this browser had no session left (see signOutSession), so the plain signed-out view, never "everywhere".
      const done = await signOutSession(everywhere, { signal: controller?.signal, onWait });
      onSignedOut(everywhere && done);
    } catch (e) {
      setBusy(false);
      if (e?.name === 'AbortError') {
        // Cancelled while it waited: nothing was sent that the platform acted on. Close the dialog, still signed in.
        setConfirmEverywhere(false);
        return;
      }
      if (everywhere) setConfirmError(e.message);
      else setError(e.message);
    } finally {
      if (abort.current === controller) abort.current = null;
      sending.current = false;
      waitingNow.current = false;
      setRetryWaiting(null);
    }
  };
  const waiting = busy === 'everywhere' && Boolean(retryWaiting);
  const cancelEverywhere = () => {
    if (waitingNow.current) {
      abort.current?.abort();
      return;
    }
    if (sending.current) return; // Being sent: the dialog shows it busy (or is about to), and the outcome follows.
    setConfirmError('');
    setConfirmEverywhere(false);
  };
  const items = [
    ...(viewAs.offered ? [{
      id: 'view-as',
      label: USER_MENU.viewAs,
      disabled: Boolean(busy),
      onSelect: () => {
        viewAs.closeNavigation?.();
        setPanelWanted(true);
      },
    }] : []),
    {
      id: 'sign-out',
      label: busy === 'one' ? USER_MENU.signingOut : USER_MENU.signOut,
      danger: true,
      disabled: Boolean(busy),
      keepOpen: true,
      onSelect: () => signOut(false),
    },
    {
      id: 'sign-out-everywhere',
      label: USER_MENU.everywhere,
      danger: true,
      disabled: Boolean(busy),
      onSelect: () => { setError(''); setConfirmError(''); setConfirmEverywhere(true); },
    },
  ];
  return (
    <div ref={root}>
      <Menu
        className="user-menu"
        popoverClassName="menu-popover-rail"
        label={USER_MENU.menu}
        trigger={compact ? <Icon name="account" /> : (name || USER_MENU.menu)}
        triggerLabel={compact ? USER_MENU.menu : undefined}
        items={items}
        header={(
          <div className="menu-header">
            {name && <strong>{name}</strong>}
            {user.email && <span className="muted small">{user.email}</span>}
          </div>
        )}
        status={error && <span className="error small" role="alert">{error}</span>}
      />
      <Dialog
        open={confirmEverywhere}
        title={USER_MENU.confirmTitle}
        danger
        busy={busy === 'everywhere' && !waiting}
        error={waiting ? (retryWaiting.automatic ? USER_MENU.waitingAutomatic : USER_MENU.waiting) : confirmError}
        confirmLabel={waiting ? USER_MENU.retry : USER_MENU.confirm}
        busyLabel={USER_MENU.confirming}
        cancelLabel={USER_MENU.cancel}
        onConfirm={() => (waiting ? retryWaiting.run() : signOut(true))}
        onCancel={cancelEverywhere}
      >
        <p>{USER_MENU.confirmText}</p>
      </Dialog>
      {panel && <ViewAsPanel csrf={viewAs.csrf} onClose={() => setPanelWanted(false)} />}
    </div>
  );
}
