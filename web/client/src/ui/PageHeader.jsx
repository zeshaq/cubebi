import Icon from './icons.jsx';
import Menu from './Menu.jsx';

// The one page-header shape (pattern 2 of plan 2.0, task 2.0.2): a breadcrumb, then the title, then the page's actions on
// the right in a fixed order: the primary action (Edit or Save), Share (when it exists), then a "more" menu.
//
// - `crumbs`: the pages above this one, [{ label, href }], each a link; the page itself is the title, not repeated.
// - `title`: a string (the page's h1), or `heading`, an element in its place (an editable name).
// - `controls`: what changes the view rather than acting on it (a date range, "Show table"); it stands before the
//   actions, so that their order stays fixed.
// - `primary`, `share`: one element each. `more`: the items of the "more" menu (Menu's items), behind an icon button
//   named by the fixed "More actions".

const strings = {
  breadcrumb: 'Breadcrumb',
  separator: '/',
  more: 'More actions',
};

export default function PageHeader({ crumbs = [], title, heading, controls, primary, share, more = [] }) {
  const actions = Boolean(controls || primary || share || more.length);
  return (
    <div className="page-header">
      {crumbs.length > 0 && (
        <nav className="breadcrumb" aria-label={strings.breadcrumb}>
          <ol>
            {crumbs.map((crumb) => (
              <li key={crumb.href}>
                <a href={crumb.href}>{crumb.label}</a>
                <span className="breadcrumb-sep" aria-hidden="true">{strings.separator}</span>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="page-header-row">
        <div className="page-title">{heading || <h1>{title}</h1>}</div>
        {actions && (
          <div className="page-actions">
            {controls}
            {primary}
            {share}
            {more.length > 0 && (
              <Menu
                className="more-menu"
                trigger={<Icon name="more" />}
                triggerLabel={strings.more}
                label={strings.more}
                items={more}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
