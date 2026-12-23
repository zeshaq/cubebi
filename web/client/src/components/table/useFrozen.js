import { useLayoutEffect, useState } from 'react';

// A narrow tile must still leave enough room to scroll non-frozen values.
export default function useFrozen(frame, wanted, model) {
  const [offsets, setOffsets] = useState([]);
  useLayoutEffect(() => {
    if (!wanted) return;
    const box = frame.current;
    const headers = [...box.querySelectorAll('thead tr:last-child th')].slice(0, wanted);
    function measure() {
      let width = 0;
      const positions = headers.map(th => {
        const left = width;
        width += th.getBoundingClientRect().width;
        return left;
      });
      const next = width > box.clientWidth * 0.6 ? [] : positions;
      setOffsets(previous => previous.length === next.length && previous.every((x, i) => x === next[i]) ? previous : next);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    for (const th of headers) observer.observe(th);
    measure();
    return () => observer.disconnect();
  }, [frame, wanted, model]);
  return wanted ? offsets : [];
}
