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
