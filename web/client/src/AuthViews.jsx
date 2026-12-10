import { useState } from 'react';
import { restartSignIn, retrySessionRequests, signOutSession } from './api.js';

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
        <button className="primary" onClick={restartSignIn}>Sign in</button>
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
        <button className="primary" onClick={restartSignIn}>Sign in</button>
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
      <button onClick={retrySessionRequests}>Try again</button>
    </div>
  );
}

export function UserMenu({ user, onSignedOut }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmEverywhere, setConfirmEverywhere] = useState(false);
  const [error, setError] = useState('');
  const signOut = async (everywhere) => {
    setBusy(true);
    setError('');
    try {
      // false: this browser had no session left (see signOutSession), so the plain signed-out view, never "everywhere".
      const done = await signOutSession(everywhere);
      onSignedOut(everywhere && done);
    } catch (e) {
      setError(e.message);
      setBusy(false);
    }
  };
  return (
    <div className="user-menu">
      <button aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {user.displayName || user.username}
      </button>
      {open && (
        <div className="user-popover card">
          <strong>{user.displayName || user.username}</strong>
          {user.email && <span className="muted small">{user.email}</span>}
          <button className="danger" disabled={busy} onClick={() => signOut(false)}>{busy && !confirmEverywhere ? 'Signing out…' : 'Sign out'}</button>
          {!confirmEverywhere && <button className="danger" disabled={busy} onClick={() => { setError(''); setConfirmEverywhere(true); }}>Sign out everywhere</button>}
          {confirmEverywhere && (
            <div className="signout-confirm" role="alert">
              <p>End every CubeBI session for this user, including sessions in other browsers?</p>
              <button className="danger" disabled={busy} onClick={() => signOut(true)}>{busy ? 'Signing out everywhere…' : 'Yes, sign out everywhere'}</button>
              <button disabled={busy} onClick={() => setConfirmEverywhere(false)}>Cancel</button>
            </div>
          )}
          {error && <span className="error small">{error}</span>}
        </div>
      )}
    </div>
  );
}
