// A request belongs to the session it started in, including any later polls
// or retries. A CSRF refresh within that session does not change its marker.
export function sessionRedirects(redirect) {
  let current = Symbol();
  let signingOut = 0;
  let deferred = null;

  function expired(origin) {
    if (!origin || origin !== current) return;
    // A private read can fail after the server has ended the session but
    // before the browser receives the successful sign-out response.
    if (signingOut) deferred = origin;
    else redirect();
  }

  return {
    marker: () => current,
    start() { current = Symbol(); },
    clear() { current = null; },
    expired,
    async duringSignOut(send) {
      signingOut++;
      try {
        return await send();
      } finally {
        signingOut--;
        if (!signingOut && deferred) {
          const origin = deferred;
          deferred = null;
          // A failed or cancelled sign-out may still need the ordinary
          // redirect. A cleared or replaced session never does.
          expired(origin);
        }
      }
    },
  };
}
