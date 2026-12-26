import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { can } from '../api.js';
import { setThemePref } from '../theme.js';
import IconButton from './IconButton.jsx';
import Icon from './icons.jsx';
import Tooltip from './Tooltip.jsx';
import { ContextBarLine, ContextIcon, ContextLine } from './ViewAsBanner.jsx';
import { useUnread } from '../components/inbox/useUnread.js';

// The app shell (pattern 1 of plan 2.0, task 2.0.2): one left navigation rail, grouped by task, with the account menu and
// the theme at its foot, and the page beside it. Only a signed-in person sees it: the sign-in, signed-out, unsupported and
// session-retry views stay outside it (App.jsx).
//
// Wide screens: the rail is a column beside the page. It collapses to icons and back (its button at the foot); collapsed,
// every item keeps its accessible name (the label stays in the markup, visually hidden) and shows it as a Tooltip on hover
// or focus (describes={false}: the tooltip repeats the name, so it is not read a second time as a description). The
// choice is kept in localStorage ('cubebi-rail').
//
// Narrow screens (below 768 px): the rail is an overlay, opened by the menu button of a bar across the top. Focus moves to
// its first item and is held in it (Tab and Shift+Tab wrap, and everything else is inert); Escape, its close button, a
// click beside it, or choosing an item closes it and returns focus to the menu button. The rail stays mounted while it is
// closed (hidden), so the account menu and anything it waits for are never dropped by opening or closing it. While a
// modal dialog is open (the account menu's confirmation), every key is the dialog's, wherever focus is. A request that
// starts waiting for the sign-in service while the overlay is open closes it, so that the banner beside the page (its
// notice and "Try again") is not left inert behind the overlay; not while a modal dialog is open, which then offers its
// own way out (G1 of plan 2.0 package 2, S1 and S2).
//
// `context` is the sentence of an active "view as" context ('' for none; plan 1.4 package 9). Its banner is the first thing
// of `banner`, in the page column: it scrolls away with the page, and the open overlay covers it and makes it inert. The
// rail and the bar stay, so each shows the sentence in the form it has room for: the open rail (the overlay too) a line
// under its head, the collapsed rail an icon, the bar one cut line. `account(collapsed, closeNavigation)` draws the account menu; closeNavigation closes an open
// overlay without moving focus, for an item that opens something beside the page ("View as…"), which takes focus itself.

const strings = {
  brand: 'CubeBI',
  navigation: 'Main',
  groups: { look: 'Look', build: 'Build', monitor: 'Monitor', manage: 'Manage' },
  collapse: 'Collapse navigation',
  expand: 'Expand navigation',
  open: 'Open navigation',
  close: 'Close navigation',
  theme: 'Theme',
  themes: { system: 'System theme', light: 'Light', dark: 'Dark' },
  // The collapsed rail's theme button: it names the current theme and moves to the next.
  themeButton: { system: 'Theme: system', light: 'Theme: light', dark: 'Theme: dark' },
  inboxUnread: (count) => (count === 1 ? 'Inbox, 1 unread item' : `Inbox, ${count} unread items`),
};

// Each item: its group, the address, the label, its icon, the permission it needs and the sections that mark it as the
// current page. The permissions are the top bar's, unchanged (plan 1.5 package 1): Explore needs content.write; the Model
// page needs cube.sql, as D-1.5-b gives it to Developers. Hidden for display only: the page reads plain meta, which every
// role needs for its reports, and the server refuses meta's internals (meta with a query string) below Developer. "Reports"
// was "Charts" until task 1.6.1 (R6). Home, the folders (task 1.6.2), needs content.read, which every role holds. "Manage" holds the admin pages: the audit log needs admin
// (plan 1.7 package 2), so an admin under a lower role's "view as" context does not see it, as the server decides.
export const NAV = [
  { group: 'look', href: '#/inbox', label: 'Inbox', icon: 'empty', needs: null, sections: ['inbox'] },
  { group: 'look', href: '#/home', label: 'Home', icon: 'home', needs: 'content.read', sections: ['home'] },
  { group: 'look', href: '#/dashboards', label: 'Dashboards', icon: 'dashboards', needs: null, sections: ['dashboards'] },
  { group: 'look', href: '#/reports', label: 'Reports', icon: 'reports', needs: null, sections: ['reports'] },
  { group: 'build', href: '#/explore', label: 'Explore', icon: 'explore', needs: 'content.write', sections: ['explore'] },
  { group: 'build', href: '#/model', label: 'Data model', icon: 'model', needs: 'cube.sql', sections: ['model'] },
  { group: 'monitor', href: '#/queries', label: 'Query history', icon: 'history', needs: 'query-log.read', sections: ['queries'] },
  { group: 'monitor', href: '#/performance', label: 'Performance', icon: 'performance', needs: 'query-log.read', sections: ['performance'] },
  { group: 'monitor', href: '#/jobs', label: 'Jobs', icon: 'jobs', needs: 'admin', sections: ['jobs'] },
  { group: 'monitor', href: '#/usage', label: 'Usage', icon: 'performance', needs: 'admin', sections: ['usage'] },
  { group: 'monitor', href: '#/ai-usage', label: 'AI usage', icon: 'jobs', needs: 'admin', sections: ['ai-usage'] },
  { group: 'manage', href: '#/audit-log', label: 'Audit log', icon: 'audit', needs: 'admin', sections: ['audit-log'] },
  { group: 'manage', href: '#/people', label: 'People', icon: 'people', needs: 'admin', sections: ['people'] },
  { group: 'manage', href: '#/groups', label: 'Groups', icon: 'groups', needs: 'admin', sections: ['groups'] },
];
const GROUPS = ['look', 'build', 'monitor', 'manage'];
const THEMES = ['system', 'light', 'dark'];
const NARROW = '(max-width: 767px)';
const RAIL_KEY = 'cubebi-rail';
const FOCUSABLE = 'a[href], button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

function readTheme() {
  try {
    return localStorage.getItem('cubebi-theme') || 'system';
  } catch {
    return 'system'; // Storage may be unavailable: the system theme, as theme-init.js leaves it.
  }
}

// Whether a modal dialog is open. Where the browser cannot answer ':modal', any open <dialog> counts (every <dialog> of
// this app is shown modal, ui/Dialog.jsx), so an unsure answer leaves the keys to the dialog.
function modalOpen() {
  try {
    return Boolean(document.querySelector('dialog:modal'));
  } catch {
    return Boolean(document.querySelector('dialog[open]'));
  }
}

function readCollapsed() {
  try {
    return localStorage.getItem(RAIL_KEY) === 'collapsed';
  } catch {
    return false; // Storage may be unavailable: the rail opens.
  }
}

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const m = window.matchMedia(NARROW);
    const update = () => setNarrow(m.matches);
    m.addEventListener('change', update);
    return () => m.removeEventListener('change', update);
  }, []);
  return narrow;
}

/** The items a role sees, in the rail's order, grouped: [[group, items], …], empty groups left out. */
export function visibleGroups(allowed = can) {
  return GROUPS
    .map((group) => [group, NAV.filter((item) => item.group === group && (!item.needs || allowed(item.needs)))])
    .filter(([, items]) => items.length > 0);
}

export default function Shell({ chat, section, account, banner, context = '', waits = 0, children }) {
  const { count, viewAs } = useUnread();
  const unread = context || viewAs ? 0 : count;
  const narrow = useNarrow();
  const [collapsedPref, setCollapsedPref] = useState(readCollapsed);
  const [overlay, setOverlay] = useState(false);
  const [pref, setPref] = useState(readTheme);
  const rail = useRef(null);
  const main = useRef(null);
  // After following a rail link, continue from the new content. The narrow
  // overlay has its own focus return to the menu button.
  useEffect(() => {
    if (!narrow && rail.current?.contains(document.activeElement) && document.activeElement.matches('a')) {
      main.current?.focus();
    }
  }, [section]);
  const menuButton = useRef(null);
  const id = useId();
  const railId = `${id}-rail`;
  const collapsed = !narrow && collapsedPref;
  const open = narrow && overlay;

  const chooseTheme = (value) => {
    setPref(value);
    setThemePref(value);
  };
  const toggleCollapsed = () => {
    const next = !collapsedPref;
    setCollapsedPref(next);
    try {
      if (next) localStorage.setItem(RAIL_KEY, 'collapsed');
      else localStorage.removeItem(RAIL_KEY);
    } catch { /* The choice then lasts for this page only. */ }
  };
  // Closing returns focus to the menu button once the bar is no longer inert (after the render that closes it).
  const returnFocus = useRef(false);
  const closeOverlay = useCallback(() => {
    returnFocus.current = true;
    setOverlay(false);
  }, []);

  // A wide screen has no overlay: one left open on a narrow screen is closed when the screen widens (focus stays where
  // it is, in the rail, which is then a column).
  useEffect(() => {
    if (!narrow) setOverlay(false);
  }, [narrow]);

  // Opening the overlay moves focus to its first item; closing it, to the menu button.
  useEffect(() => {
    if (open) {
      const first = rail.current?.querySelector('.rail-items a[href]');
      (first || rail.current?.querySelector(FOCUSABLE))?.focus();
    } else if (returnFocus.current) {
      returnFocus.current = false;
      menuButton.current?.focus();
    }
  }, [open]);

  // A request that starts waiting for the sign-in service (waits, the number waiting, rises) while the overlay is open
  // closes it: the banner with its notice and "Try again" is in the page column, which the open overlay makes inert (G1
  // S2). A layout effect, so the overlay closes in the same task as the banner appears and the banner is never shown
  // inert first. Not while a modal dialog is open: the dialog (the account menu's "Sign out everywhere") then offers its
  // own way out, and the overlay stays as the place its Cancel returns focus to.
  const lastWaits = useRef(waits);
  useLayoutEffect(() => {
    const rose = waits > lastWaits.current;
    lastWaits.current = waits;
    if (rose && open && !modalOpen()) closeOverlay();
  }, [waits, open, closeOverlay]);

  // While the overlay is open, keys are read on the document, so that focus on no element (after a click on the rail's
  // empty space) still gets Escape and Tab.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      // While a modal dialog is open (the account menu's confirmation), every key is the dialog's, also when focus is on
      // no element (Chrome drops it to the body when the dialog's buttons are disabled while busy): the browser keeps Tab
      // to the dialog (and its own controls) and sends Escape to the dialog (G1 S1). A key inside a dialog is the
      // dialog's, and one a part has handled (the open account menu's Escape) is that part's.
      if (event.defaultPrevented || modalOpen() || (event.target instanceof Element && event.target.closest('dialog'))) return;
      const box = rail.current;
      if (!box) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeOverlay();
      } else if (event.key === 'Tab') {
        const list = [...box.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
        if (!list.length) return;
        const first = list[0];
        const last = list[list.length - 1];
        const at = document.activeElement;
        // Wrap when nothing of the rail's Tab order lies beyond the focused element in that direction (also from an
        // element outside that order, such as an item of the open account menu, which Tab closes).
        const beyond = (el) => at.compareDocumentPosition(el)
          & (event.shiftKey ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING);
        if (!at || !box.contains(at) || !list.some((el) => el !== at && beyond(el))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, closeOverlay]);
  const onItem = () => {
    if (open) closeOverlay();
  };
  const closeNavigation = () => setOverlay(false);

  const groups = visibleGroups();
  if (chat) groups.find(([name]) => name === 'look')?.[1].push({
    href: '#/chat', label: 'Chat', icon: 'chat', sections: ['chat'],
  });
  const current = (item) => item.sections.includes(section);
  const link = (item) => {
    const isInbox = item.href === '#/inbox';
    const name = isInbox && unread > 0 ? strings.inboxUnread(unread) : item.label;
    const a = (
      <a href={item.href} className={current(item) ? 'active' : undefined} aria-current={current(item) ? 'page' : undefined} aria-label={isInbox && unread > 0 ? name : undefined} onClick={onItem}>
        <Icon name={item.icon} />
        <span className={collapsed ? 'rail-label visually-hidden' : 'rail-label'}>{item.label}</span>
        {isInbox && unread > 0 && !collapsed && <span className="inbox-count">{unread}</span>}
      </a>
    );
    return collapsed ? <Tooltip text={name} placement="right" describes={false}>{a}</Tooltip> : a;
  };
  const nextTheme = THEMES[(THEMES.indexOf(pref) + 1) % THEMES.length] || 'system';

  return (
    <div className="app" data-rail={collapsed ? 'collapsed' : 'open'} data-overlay={open ? 'open' : undefined}>
      {narrow && (
        <header className="shell-bar" inert={open || undefined}>
          <IconButton
            ref={menuButton}
            icon="menu"
            label={strings.open}
            aria-expanded={open}
            aria-controls={railId}
            onClick={() => setOverlay(true)}
          />
          <a href="#/dashboards" className="brand">{strings.brand}</a>
          {unread > 0 && (
            <a href="#/inbox" className="shell-inbox" aria-label={strings.inboxUnread(unread)}>
              <Icon name="empty" />
              <span className="inbox-count">{unread}</span>
            </a>
          )}
          {context && <ContextBarLine text={context} />}
        </header>
      )}
      {open && <div className="rail-scrim" aria-hidden="true" onClick={closeOverlay} />}
      <nav id={railId} className="rail" aria-label={strings.navigation} ref={rail} hidden={narrow && !open ? true : undefined}>
        <div className="rail-head">
          <a href="#/dashboards" className="brand" onClick={onItem}>
            <Icon name="logo" />
            <span className={collapsed ? 'visually-hidden' : undefined}>{strings.brand}</span>
          </a>
          {narrow && <IconButton icon="close" label={strings.close} onClick={closeOverlay} />}
        </div>
        {context && collapsed && <ContextIcon text={context} />}
        {context && !collapsed && (open || !narrow) && <ContextLine text={context} className="rail-context" repeats={!narrow} />}
        <div className="rail-items">
          {groups.map(([group, items]) => (
            <div key={group} className="rail-group">
              <div id={`${id}-${group}`} className={collapsed ? 'rail-group-title visually-hidden' : 'rail-group-title'}>{strings.groups[group]}</div>
              <ul aria-labelledby={`${id}-${group}`}>
                {items.map((item) => <li key={item.href}>{link(item)}</li>)}
              </ul>
            </div>
          ))}
        </div>
        <div className="rail-foot">
          {collapsed
            ? <IconButton icon="theme" label={strings.themeButton[pref] || strings.themeButton.system} onClick={() => chooseTheme(nextTheme)} />
            : (
              <select className="theme" aria-label={strings.theme} value={pref} onChange={(e) => chooseTheme(e.target.value)}>
                {THEMES.map((t) => <option key={t} value={t}>{strings.themes[t]}</option>)}
              </select>
            )}
          {account(collapsed, closeNavigation)}
          {!narrow && (
            <IconButton
              className="rail-toggle"
              icon={collapsed ? 'expand' : 'collapse'}
              label={collapsed ? strings.expand : strings.collapse}
              aria-expanded={!collapsed}
              aria-controls={railId}
              onClick={toggleCollapsed}
            />
          )}
        </div>
      </nav>
      <div className="shell-main" inert={open || undefined}>
        {banner}
        <main tabIndex={-1} ref={main}>{children}</main>
      </div>
    </div>
  );
}
