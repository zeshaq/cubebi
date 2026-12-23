import { useEffect, useRef, useState } from 'react';

// Present the whole document to retain the active identity and session notices.
// If native fullscreen is unavailable, the same control hides the navigation in this tab.
export default function usePresentation(enabled) {
  const [presenting, setPresenting] = useState(false);
  const button = useRef(null);
  const requested = useRef(false);
  useEffect(() => {
    if (!presenting) return;
    if (!enabled) {
      setPresenting(false);
      return;
    }
    const leave = () => {
      setPresenting(false);
      button.current?.focus();
    };
    const fullscreen = () => {
      if (!document.fullscreenElement) leave();
    };
    const escape = (event) => {
      if (event.key === 'Escape' && !event.defaultPrevented) leave();
    };
    document.addEventListener('fullscreenchange', fullscreen);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('fullscreenchange', fullscreen);
      document.removeEventListener('keydown', escape);
      if (requested.current && document.fullscreenElement === document.documentElement) {
        document.exitFullscreen().catch(() => {});
      }
      requested.current = false;
    };
  }, [presenting, enabled]);

  function toggle() {
    setPresenting(!presenting);
    if (!presenting && document.fullscreenEnabled && document.documentElement.requestFullscreen && !document.fullscreenElement) {
      requested.current = true;
      document.documentElement.requestFullscreen().then(() => {
        // A navigation or a fast second click may have unmounted the presentation already.
        if (!requested.current && document.fullscreenElement === document.documentElement) {
          return document.exitFullscreen();
        }
      }).catch(() => {});
    }
  }
  return { presenting, button, toggle };
}
