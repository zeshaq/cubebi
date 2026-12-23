import { useLayoutEffect, useState } from 'react';
import { virtualWindow } from './virtualWindow.js';

// Regular cells stay on one line. Use a measured height so zoom and fonts
// change the spacers along with the rows. Media may have different heights.
export default function useWindowedRows(frame, count, enabled) {
  const [focus, setFocus] = useState(false);
  const [range, setRange] = useState(() => virtualWindow({ count, viewportHeight: 480 }));
  const active = enabled && count > 60;

  useLayoutEffect(() => {
    if (!active) return;
    const box = frame.current;
    let height = 32;
    const update = () => {
      const measured = box.querySelector('tbody tr[data-line]')?.getBoundingClientRect().height;
      if (measured) height = measured;
      const next = virtualWindow({ count, rowHeight: height, scrollTop: box.scrollTop, viewportHeight: box.clientHeight });
      setRange(old => old.start === next.start && old.end === next.end
        && old.before === next.before && old.after === next.after ? old : next);
    };
    const observer = new ResizeObserver(update);
    observer.observe(box);
    observer.observe(box.querySelector('thead'));
    box.addEventListener('scroll', update, { passive: true });
    update();
    return () => {
      observer.disconnect();
      box.removeEventListener('scroll', update);
    };
  }, [frame, active, count]);

  useLayoutEffect(() => {
    if (focus && (!active || !frame.current?.querySelector("tbody")?.contains(document.activeElement))) setFocus(false);
  });

  // Keep the full page mounted during cell navigation. This preserves focus
  // and allows arrow keys to pass gaps and non-actionable subtotal rows.
  const focusEvents = active && {
    onFocusCapture: () => setFocus(true),
    onBlurCapture: e => {
      if (!e.currentTarget.contains(e.relatedTarget)) setFocus(false);
    },
  };
  const visible = active && !focus ? range : { start: 0, end: count, before: 0, after: 0 };
  return { ...visible, focusEvents, active };
}
