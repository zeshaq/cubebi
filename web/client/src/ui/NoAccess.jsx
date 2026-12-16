import { ROLE_MESSAGE } from '../api.js';
import Icon from './icons.jsx';

// The no-access state (pattern 5 of plan 2.0, rule R5): today's role sentence, for exactly two causes, the response body
// "Not allowed for your role" (the client shows it as ROLE_MESSAGE, api.js) and the two client-side gates of App.jsx
// (Explore without content.write, the data model without cube.sql). Every other refusal, a CSRF refusal (also a 403)
// included, is an ErrorState.

const strings = {
  title: 'Not available',
};

/** Whether an error text is the refusal by role, as the client shows it (api.js maps the server's body to ROLE_MESSAGE). */
export function isRoleRefusal(text) {
  return text === ROLE_MESSAGE;
}

/** The page form (a card with a heading) by default; `compact` for a place inside a card, such as a dashboard tile. */
export default function NoAccess({ compact = false }) {
  if (compact) {
    return (
      <div className="no-access compact">
        <p className="error">
          <span className="no-access-icon"><Icon name="lock" /></span>
          {ROLE_MESSAGE}
        </p>
      </div>
    );
  }
  return (
    <section className="card no-access">
      <h1>
        <span className="no-access-icon"><Icon name="lock" size={18} /></span>
        {strings.title}
      </h1>
      <p className="error">{ROLE_MESSAGE}</p>
    </section>
  );
}
