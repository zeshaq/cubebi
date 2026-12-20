import { useEffect, useId, useRef, useState } from 'react';
import { menuTriggerName } from './a11y.js';

// A menu button and its menu (plan 2.0 package 1). The trigger is a plain button with aria-haspopup and aria-expanded;
// the menu holds only menu items (role="menuitem"), and anything else (a heading, a status line) sits beside it in the
// popover, outside role="menu".
//
// Keyboard: Enter, Space or ArrowDown on the trigger opens the menu on its first item, ArrowUp on its last; ArrowUp,
// ArrowDown, Home and End move between items; Escape closes the menu and returns focus to the trigger; Tab closes it and
// lets focus move on. A click outside closes it.
//
// The trigger shows `trigger`. A trigger that is not plain text (an icon) is icon-only and needs `triggerLabel`, a fixed
// string from the calling module's strings object: menuTriggerName (a11y.js) throws, in every build, when it is missing
// (no build-mode condition here).
//
// The popover opens towards the side of the window with more room, measured from the button as it opens, and is never wider
// than that room, so that no item of it lies outside the window at any width (plan 1.4 package 9). The account menu in the
// rail always opens to the right: the rail stands at the window's left (styles.css, menu-popover-rail).
//
// An item is { id, label, onSelect, danger, disabled, keepOpen }. Choosing an item closes the menu first and returns focus
// to the trigger, then calls onSelect, so a dialog the item opens takes the trigger as the place to return to. An item
// with keepOpen leaves the menu open (for an action whose progress or failure is shown in the menu's `status`).

const strings = {
  menu: 'Menu',
};
const EDGE = 8; // kept free between the popover and the window's edge

/** Which of the button's sides the popover starts from, and the room it has there. */
function placeOf(el) {
  const { left, right } = el.getBoundingClientRect();
  const toTheRight = document.documentElement.clientWidth - left;
  return toTheRight > right ? { side: 'start', room: toTheRight - EDGE } : { side: 'end', room: right - EDGE };
}

export default function Menu({ trigger, triggerLabel, label = strings.menu, items, header, status, className = '', popoverClassName = '' }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState({ side: 'end', room: 0 });
  const wrap = useRef(null);
  const button = useRef(null);
  const itemRefs = useRef([]);
  const focusOnOpen = useRef(null);
  const id = useId();
  const menuId = `${id}-menu`;
  const triggerId = `${id}-trigger`;
  const triggerName = menuTriggerName(trigger, triggerLabel);

  const openMenu = () => {
    setPlace(placeOf(button.current));
    setOpen(true);
  };
  const enabled = () => items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0);
  const focusItem = (index) => itemRefs.current[index]?.focus();
  const close = (returnFocus = true) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const list = enabled();
    if (focusOnOpen.current === 'last') focusItem(list[list.length - 1]);
    else if (focusOnOpen.current === 'first') focusItem(list[0]);
    focusOnOpen.current = null;
    const outside = (event) => {
      if (wrap.current && !wrap.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);

  const onTriggerKey = (event) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      focusOnOpen.current = event.key === 'ArrowDown' ? 'first' : 'last';
      if (open) {
        const list = enabled();
        focusItem(event.key === 'ArrowDown' ? list[0] : list[list.length - 1]);
        focusOnOpen.current = null;
      } else openMenu();
    }
  };
  const onTriggerClick = () => {
    if (open) setOpen(false);
    else {
      focusOnOpen.current = 'first';
      openMenu();
    }
  };
  const onMenuKey = (event) => {
    const list = enabled();
    const at = list.indexOf(itemRefs.current.indexOf(document.activeElement));
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      if (!list.length) return;
      let next;
      if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = list.length - 1;
      else if (event.key === 'ArrowDown') next = at < 0 ? 0 : (at + 1) % list.length;
      else next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
      focusItem(list[next]);
    }
  };
  const choose = (item) => {
    if (item.disabled) return;
    if (!item.keepOpen) close(true);
    item.onSelect?.();
  };

  return (
    <div className={['menu', className].filter(Boolean).join(' ')} ref={wrap}>
      <button
        type="button"
        id={triggerId}
        ref={button}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={triggerName}
        onClick={onTriggerClick}
        onKeyDown={onTriggerKey}
      >
        {trigger}
      </button>
      {open && (
        <div
          className={['menu-popover', `menu-popover-${place.side}`, popoverClassName].filter(Boolean).join(' ')}
          style={{ '--menu-room': `${place.room}px` }}
          onKeyDown={onMenuKey}
        >
          {header}
          <div role="menu" id={menuId} aria-label={label} className="menu-items">
            {items.map((item, i) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                tabIndex={-1}
                ref={(el) => { itemRefs.current[i] = el; }}
                className={item.danger ? 'danger' : undefined}
                aria-disabled={item.disabled || undefined}
                onClick={() => choose(item)}
              >
                {item.label}
              </button>
            ))}
          </div>
          {status}
        </div>
      )}
    </div>
  );
}
