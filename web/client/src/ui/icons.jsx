// CubeBI's own icons: inline SVG drawn for this project (rule R3 of plan 2.0: no icon package, font or fetched file).
// Each is a 16 by 16 outline in the current text colour, hidden from assistive technology: the control that holds an
// icon carries the name (see IconButton and requireLabel).

const PATHS = {
  chat: <path d="M2 2h12v9H8l-4 3v-3H2zM5 5h6M5 8h3" />,
  history: <path d="M2 3v3h3M2.2 6A6 6 0 1 1 2.7 11M8 4.5V8l2.5 1.5" />,
  performance: <path d="M1 8h3l2-5 3.5 10 2-5H15" />,
  jobs: <><rect x="2" y="3.5" width="12" height="10.5" rx="1.5" /><path d="M5 2v3m6-3v3M2 7h12m-9 3h2m2 0h2" /></>,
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
  // The rail (plan 2.0 package 2): the brand mark, its pages, its controls.
  logo: (
    <>
      <path d="M8 1.75l5.5 3v6.5L8 14.25l-5.5-3v-6.5z" />
      <path d="M2.5 4.75L8 7.75l5.5-3M8 7.75v6.5" />
    </>
  ),
  home: <path d="M2.5 7.25L8 2.5l5.5 4.75M4 6.25v7.25h8V6.25M6.5 13.5V9.75h3v3.75" />,
  folder: <path d="M2 12.25v-8.5c0-.55.45-1 1-1h3l1.5 1.75H13c.55 0 1 .45 1 1v6.75c0 .55-.45 1-1 1H3c-.55 0-1-.45-1-1z" />,
  dashboards: (
    <>
      <rect x="2" y="2" width="5" height="6" rx="1" />
      <rect x="9" y="2" width="5" height="3.5" rx="1" />
      <rect x="2" y="10" width="5" height="4" rx="1" />
      <rect x="9" y="7.5" width="5" height="6.5" rx="1" />
    </>
  ),
  reports: <path d="M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6" />,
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
  // People and groups (directory): a person, and a person with others behind.
  people: (
    <>
      <circle cx="6" cy="5.5" r="2.5" />
      <path d="M1.75 13.75c.5-2.4 2.2-3.75 4.25-3.75s3.75 1.35 4.25 3.75M11.5 3.5a2.25 2.25 0 0 1 0 4.25M12.5 10.25c1.25.35 2.1 1.4 2.4 3" />
    </>
  ),
  groups: (
    <>
      <circle cx="5.5" cy="5.25" r="2.25" />
      <circle cx="11.25" cy="5.5" r="1.9" />
      <path d="M1.75 13.5c.45-2.2 2-3.5 3.75-3.5s3.3 1.3 3.75 3.5M10.5 10.15c1.5-.1 3 .9 3.5 3.35" />
    </>
  ),
  // The audit log: a list of records on a sheet.
  audit: (
    <>
      <rect x="3" y="2" width="10" height="12" rx="1.5" />
      <path d="M5.5 5.5h5M5.5 8h5M5.5 10.5h3" />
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
  // The sign of an active "view as" context in the collapsed rail: an eye.
  viewAs: (
    <>
      <path d="M1.5 8C3 5.1 5.3 3.75 8 3.75S13 5.1 14.5 8C13 10.9 10.7 12.25 8 12.25S3 10.9 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  theme: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 2.25v11.5a5.75 5.75 0 0 0 0-11.5z" fill="currentColor" stroke="none" />
    </>
  ),
  // Explore (plan 2.0 package 4): the kinds of a field (number, text, time, yes or no) and the design panel's toggle. A
  // field's icon is hidden like every icon; its kind is said in words beside it (visually hidden).
  kindNumber: <path d="M6.25 2.5L5 13.5M11 2.5L9.75 13.5M3 6h10.5M2.5 10h10.5" />,
  kindText: (
    <>
      <path d="M2.5 13l3-9.5 3 9.5M3.6 10h3.8" />
      <path d="M13.5 13V9.75a1.75 1.75 0 0 0-3.25-.9M13.5 11.25c-.4-.5-1-.75-1.75-.75-1 0-1.75.6-1.75 1.3s.75 1.2 1.75 1.2c.7 0 1.35-.3 1.75-.9" />
    </>
  ),
  kindTime: (
    <>
      <circle cx="8" cy="8" r="5.75" />
      <path d="M8 4.75V8l2.25 1.5" />
    </>
  ),
  kindBoolean: (
    <>
      <rect x="1.75" y="4.5" width="12.5" height="7" rx="3.5" />
      <circle cx="10.75" cy="8" r="1.75" fill="currentColor" stroke="none" />
    </>
  ),
  panelRight: (
    <>
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
      <path d="M10 2.5v11" />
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
