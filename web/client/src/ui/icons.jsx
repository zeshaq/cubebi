// CubeBI's own icons: inline SVG drawn for this project (rule R3 of plan 2.0: no icon package, font or fetched file).
// Each is a 16 by 16 outline in the current text colour, hidden from assistive technology: the control that holds an
// icon carries the name (see IconButton and requireLabel).

const PATHS = {
  more: (
    <>
      <circle cx="3.5" cy="8" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1.25" fill="currentColor" stroke="none" />
    </>
  ),
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  chevronDown: <path d="M4 6l4 4 4-4" />,
  arrowUp: <path d="M8 13V3M4 7l4-4 4 4" />,
  arrowDown: <path d="M8 3v10M4 9l4 4 4-4" />,
  lock: (
    <>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
      <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  alert: (
    <>
      <circle cx="8" cy="8" r="6" />
      <path d="M8 4.75v4M8 11.25v.01" />
    </>
  ),
  empty: (
    <>
      <path d="M2.5 9.5l1.75-5.5h7.5l1.75 5.5v3h-11z" />
      <path d="M2.5 9.5h3.25l.75 1.5h3l.75-1.5h3.25" />
    </>
  ),
  retry: (
    <>
      <path d="M12.5 8a4.5 4.5 0 1 1-1.32-3.18" />
      <path d="M12.5 2.75v2.5H10" />
    </>
  ),
  // The rail (plan 2.0 package 2): the brand mark, its four pages, its controls.
  logo: (
    <>
      <path d="M8 1.75l5.5 3v6.5L8 14.25l-5.5-3v-6.5z" />
      <path d="M2.5 4.75L8 7.75l5.5-3M8 7.75v6.5" />
    </>
  ),
  dashboards: (
    <>
      <rect x="2" y="2" width="5" height="6" rx="1" />
      <rect x="9" y="2" width="5" height="3.5" rx="1" />
      <rect x="2" y="10" width="5" height="4" rx="1" />
      <rect x="9" y="7.5" width="5" height="6.5" rx="1" />
    </>
  ),
  charts: <path d="M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6" />,
  explore: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="M10.25 10.25l3.25 3.25" />
    </>
  ),
  model: (
    <>
      <ellipse cx="8" cy="3.75" rx="5" ry="1.75" />
      <path d="M3 3.75v8.5c0 .97 2.24 1.75 5 1.75s5-.78 5-1.75v-8.5M3 8c0 .97 2.24 1.75 5 1.75S13 8.97 13 8" />
    </>
  ),
  menu: <path d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  collapse: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11M10.5 6.25L8.75 8l1.75 1.75" />
    </>
  ),
  expand: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M6 2.5v11M9 6.25L10.75 8 9 9.75" />
    </>
  ),
  account: (
    <>
      <circle cx="8" cy="5.5" r="2.75" />
      <path d="M2.75 14c.6-2.6 2.75-4.25 5.25-4.25s4.65 1.65 5.25 4.25" />
    </>
  ),
  theme: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25v11.5a5.75 5.75 0 0 0 0-11.5z" fill="currentColor" stroke="none" />
    </>
  ),
};

export default function Icon({ name, size = 16 }) {
  return (
    <svg
      className="icon"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}
