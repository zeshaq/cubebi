import Button from './Button.jsx';
import Icon from './icons.jsx';

// The error state (pattern 5 of plan 2.0): says what failed and offers a retry. `what` is the caller's sentence for what
// failed ("The dashboard could not be loaded"), `message` the error's own text.
//
// A reference is shown only for a failed Cube call (rule R5): the id the client created for that call and passed to the
// Cube client as baseRequestId (useCubeQuery.js). The platform appends it to the id it mints, so it is the end of at most
// one query_log.request_id: none when the call never reached Cube (a network failure, the proxy's own refusal) or its log
// batch was dropped. No reference is ever shown for an /api error. A refusal by role is never an ErrorState but
// NoAccess; a CSRF refusal (also a 403) is an ErrorState.
//
// `retrying` marks a retry that is under way (the dashboard's save errors): the button says so and is aria-disabled
// (focus stays on it), and the caller ignores further clicks. `onDismiss` adds a "Dismiss" button, for an error that
// otherwise stays until its retry succeeds (the dashboard's save errors).

const strings = {
  retry: 'Try again',
  retrying: 'Trying again…',
  dismiss: 'Dismiss',
  reference: 'Reference',
};

export default function ErrorState({
  what, message, onRetry, retryLabel = strings.retry, reference, retrying = false, onDismiss, dismissLabel = strings.dismiss,
}) {
  const retryButton = onRetry && (
    <Button aria-disabled={retrying || undefined} onClick={() => { if (!retrying) onRetry(); }}>
      {retrying ? strings.retrying : retryLabel}
    </Button>
  );
  return (
    <div className="error-state" role="alert">
      <p className="error">
        <span className="error-icon"><Icon name="alert" /></span>
        {what ? <><strong>{what}</strong>{message ? `: ${message}` : ''}</> : message}
      </p>
      {reference && (
        <p className="muted small">
          {strings.reference}: <code className="reference">{reference}</code>
        </p>
      )}
      {onDismiss ? (
        <div className="row">
          {retryButton}
          <Button variant="link" onClick={onDismiss}>{dismissLabel}</Button>
        </div>
      ) : retryButton}
    </div>
  );
}
