import { useEffect, useRef, useState } from 'react';
import { begin, byKey, byPointer, drop } from './gridMove.js';

// Capture begins on the button itself. Document listeners also see Escape when
// a touch pointer did not focus the button, and are removed at every exit.
export default function useGridMove(grid, widgets, enabled, save) {
  const session = useRef(null);
  const [preview, setPreview] = useState(null);
  const [message, setMessage] = useState('');

  function end(keep) {
    const active = session.current;
    if (!active) return;
    session.current = null;
    active.dispose?.();
    setPreview(null);
    const change = keep && drop(active.move);
    if (change) {
      const { button } = active;
      save(change).then(() => {
        if (button.isConnected && document.activeElement === document.body) button.focus();
      });
    }
    setMessage(keep ? '' : 'Change cancelled.');
  }

  useEffect(() => () => {
    session.current?.dispose?.();
    session.current = null;
  }, []);
  useEffect(() => {
    if (!enabled || !widgets.some((widget) => widget.id === session.current?.move.id)) end(false);
  }, [enabled, widgets]);

  function start(widget, mode, event) {
    if (!enabled || session.current) return;
    const pointer = event?.pointerId != null;
    if (pointer && (event.button !== 0 || !event.isPrimary)) return;
    const button = event?.currentTarget ?? document.activeElement;
    const active = { move: begin(widgets, widget, mode), pointer, button };
    session.current = active;
    setMessage('');
    if (!pointer) {
      setPreview(active.move);
      return;
    }
    const { pointerId, clientX, clientY } = event;
    const origin = grid.current.getBoundingClientRect();
    button.setPointerCapture(pointerId);
    let started = false;
    let frame = null;
    let x = clientX;
    let y = clientY;
    const draw = () => {
      const now = grid.current.getBoundingClientRect();
      active.move = byPointer(active.move, origin.width, x - clientX + origin.left - now.left, y - clientY + origin.top - now.top);
      setPreview(active.move);
    };
    const scroll = () => {
      frame = null;
      const delta = y < 48 ? -12 : y > window.innerHeight - 48 ? 12 : 0;
      if (!delta) return;
      const before = window.scrollY;
      window.scrollBy(0, delta);
      if (before === window.scrollY) return;
      draw();
      frame = requestAnimationFrame(scroll);
    };
    const point = (e) => {
      if (e.pointerId !== pointerId) return;
      x = e.clientX;
      y = e.clientY;
      if (!started && Math.hypot(x - clientX, y - clientY) < 4) return;
      started = true;
      draw();
      if (!frame) frame = requestAnimationFrame(scroll);
    };
    const finish = (e) => {
      if (e.pointerId !== pointerId) return;
      if (e.type === 'pointerup') point(e);
      end(e.type === 'pointerup');
    };
    const escape = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        end(false);
      }
    };
    const listeners = { pointermove: point, pointerup: finish, pointercancel: finish, lostpointercapture: finish, keydown: escape };
    for (const [name, fn] of Object.entries(listeners)) document.addEventListener(name, fn, true);
    active.dispose = () => {
      if (frame) cancelAnimationFrame(frame);
      for (const [name, fn] of Object.entries(listeners)) document.removeEventListener(name, fn, true);
      if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    };
  }

  function handles(widget, mode) {
    const current = () => {
      const active = session.current;
      return active && active.move.id === widget.id && active.move.mode === mode ? active : null;
    };
    return {
      mode,
      active: preview?.id === widget.id && preview.mode === mode,
      onStart: (event) => start(widget, mode, event),
      onStep: (dx, dy) => {
        const active = current();
        if (!active || active.pointer) return;
        const key = dx ? (dx < 0 ? 'ArrowLeft' : 'ArrowRight') : (dy < 0 ? 'ArrowUp' : 'ArrowDown');
        active.move = byKey(active.move, key);
        setPreview(active.move);
      },
      onEnd: (keep) => {
        if (current() && !current().pointer) end(keep === true);
      },
    };
  }
  return { preview, handles, message };
}
