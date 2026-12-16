import { useRef, useState } from 'react';
import { restartSignIn, retrySessionRequests, signOutSession } from './api.js';
import Button from './ui/Button.jsx';
import Dialog from './ui/Dialog.jsx';
import Menu from './ui/Menu.jsx';

// The account menu's texts (rule R4 of plan 2.0: kept together, never inline in markup).
const USER_MENU = {
  menu: 'Account',
  signOut: 'Sign out',
  signingOut: 'Signing out…',
  everywhere: 'Sign out everywhere',
  confirmTitle: 'Sign out everywhere',
  confirmText: 'End every CubeBI session for this user, including sessions in other browsers?',
  confirm: 'Yes, sign out everywhere',
  confirming: 'Signing out everywhere…',
  cancel: 'Cancel',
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
// which shows its own progress and failure. Both call the same signOutSession as before.
//
// The modal dialog makes the page behind it inert, the sign-in service banner and its "Try again" included. So when the
// confirmed sign-out waits for the sign-in service (a 503 the platform answers before acting), the dialog itself is the
// way out: it says so, its confirm button becomes "Try again" (sends that request again now) and Cancel and Escape drop
// the waiting request (it is never sent) and close the dialog, still signed in. While the request is being sent, the
// dialog is busy as before.
export function UserMenu({ user, onSignedOut }) {
  const [busy, setBusy] = useState(false);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [error, setError] = useState('');
  const [confirmError, setConfirmError] = useState('');
  const [retryWaiting, setRetryWaiting] = useState(null);
  const abort = useRef(null);
  // The trigger shows the person's name, or the fixed "Account" as its visible text when there is no name at all (an
  // empty, icon-like trigger is what Menu refuses without a fixed label, menuTriggerName).
  const name = String(user.displayName || '').trim() || String(user.username || '').trim();
  const signOut = async (everywhere) => {
    setBusy(everywhere ? 'everywhere' : 'one');
    setError('');
    setConfirmError('');
    const controller = new AbortController();
    abort.current = controller;
    // A function passed to a state setter is called as an updater: wrap it.
    const onWait = everywhere ? (run) => setRetryWaiting(() => run) : undefined;
    try {
      // false: this browser had no session left (see signOutSession), so the plain signed-out view, never "everywhere".
      const done = await signOutSession(everywhere, { signal: controller.signal, onWait });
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
      setRetryWaiting(null);
    }
  };
  const waiting = busy === 'everywhere' && Boolean(retryWaiting);
  const cancelEverywhere = () => {
    if (waiting) {
      abort.current?.abort();
      return;
    }
    setConfirmError('');
    setConfirmEverywhere(false);
  };
  const items = [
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
    <>
      <Menu
        className="user-menu"
        label={USER_MENU.menu}
        trigger={name || USER_MENU.menu}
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
        error={waiting ? USER_MENU.waiting : confirmError}
        confirmLabel={waiting ? USER_MENU.retry : USER_MENU.confirm}
        busyLabel={USER_MENU.confirming}
        cancelLabel={USER_MENU.cancel}
        onConfirm={() => (waiting ? retryWaiting() : signOut(true))}
        onCancel={cancelEverywhere}
      >
        <p>{USER_MENU.confirmText}</p>
      </Dialog>
    </>
  );
}
