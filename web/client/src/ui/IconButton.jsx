import Icon from './icons.jsx';
import { requireLabel } from './a11y.js';

// A button that shows only an icon. Its accessible name is required: requireLabel throws, in every build, when there is
// none (no build-mode condition here). The name is also the native tooltip (`title`).

export default function IconButton({ icon, label, variant = '', className = '', 'aria-label': ariaLabel, ...rest }) {
  const name = requireLabel({ label, 'aria-label': ariaLabel });
  const classes = ['icon-button', variant === 'link' ? 'link' : '', variant === 'danger' ? 'danger' : '', className].filter(Boolean);
  return (
    <button type="button" className={classes.join(' ')} aria-label={name} title={name} {...rest}>
      <Icon name={icon} />
    </button>
  );
}
