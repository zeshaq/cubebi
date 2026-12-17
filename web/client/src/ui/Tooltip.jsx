import { cloneElement, useId, useState } from 'react';

// A short description shown beside a control on hover or keyboard focus (plan 2.0 package 1). The text is tied to the
// control with aria-describedby, so it adds to the control's name and never replaces it: an icon-only control still
// needs its own label (IconButton, requireLabel). Escape hides it. The child must be one element that accepts focus.
//
// `describes={false}` is for a tooltip that only shows the control's own name, already in the markup (the collapsed
// navigation rail's items, plan 2.0 package 2): it is then hidden from assistive technology and not tied to the control,
// so that a screen reader does not read the name twice (once as the name, once as the description).

export default function Tooltip({ text, children, placement = 'below', describes = true }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  const show = () => setShown(true);
  const hide = () => setShown(false);
  const child = cloneElement(children, {
    'aria-describedby': [children.props['aria-describedby'], describes ? `${id}-tip` : null].filter(Boolean).join(' ') || undefined,
    onMouseEnter: (e) => { show(); children.props.onMouseEnter?.(e); },
    onMouseLeave: (e) => { hide(); children.props.onMouseLeave?.(e); },
    onFocus: (e) => { show(); children.props.onFocus?.(e); },
    onBlur: (e) => { hide(); children.props.onBlur?.(e); },
    onKeyDown: (e) => { if (e.key === 'Escape') hide(); children.props.onKeyDown?.(e); },
  });
  return (
    <span className="tooltip-anchor">
      {child}
      <span
        role={describes ? 'tooltip' : undefined}
        aria-hidden={describes ? undefined : 'true'}
        id={`${id}-tip`}
        className={`tooltip tooltip-${placement}`}
        hidden={!shown}
      >
        {text}
      </span>
    </span>
  );
}
