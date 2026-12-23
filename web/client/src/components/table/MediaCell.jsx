import { safeImage } from './cellLinks.js';

// href must already be canonical and approved by readOutsideLink.
export default function MediaCell({ kind, value, text, label, alt, href }) {
  if (kind === 'image') {
    const safe = safeImage(value);
    if (safe) return <img src={safe} alt={alt} height={24} style={{ height: 24, maxWidth: 96 }} />;
    if (!href) return text.slice(0, 60);
  }
  if (!href) return text;
  const display = kind === 'image' ? 'Open image' : label || text;
  const host = href.split('/')[2];
  return (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow"
      aria-label={`${display} opens ${host} in a new tab`} title={`${host} ${href}`}>
      {display}
    </a>
  );
}
