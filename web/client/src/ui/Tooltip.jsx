import { cloneElement, useId, useState } from 'react';

// A short description shown beside a control on hover or keyboard focus (plan 2.0 package 1). The text is tied to the
// control with aria-describedby, so it adds to the control's name and never replaces it: an icon-only control still
// needs its own label (IconButton, requireLabel). Escape hides it. The child must be one element that accepts focus.

export default function Tooltip({ text, children, placement = 'below' }) {
  const [shown, setShown] = useState(false);
  const id = useId();
  const show = () => setShown(true);
  const hide = () => setShown(false);
  const child = cloneElement(children, {
    'aria-describedby': [children.props['aria-describedby'], `${id}-tip`].filter(Boolean).join(' '),
    onMouseEnter: (e) => { show(); children.props.onMouseEnter?.(e); },
    onMouseLeave: (e) => { hide(); children.props.onMouseLeave?.(e); },
    onFocus: (e) => { show(); children.props.onFocus?.(e); },
    onBlur: (e) => { hide(); children.props.onBlur?.(e); },
    onKeyDown: (e) => { if (e.key === 'Escape') hide(); children.props.onKeyDown?.(e); },
  });
  return (
    <span className="tooltip-anchor">
      {child}
      <span role="tooltip" id={`${id}-tip`} className={`tooltip tooltip-${placement}`} hidden={!shown}>
        {text}
      </span>
    </span>
  );
}
