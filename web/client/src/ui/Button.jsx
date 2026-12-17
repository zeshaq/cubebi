// The button of every page (plan 2.0 package 1). The variants map to the classes styles.css already had, so a page that
// switches from a plain <button> to Button looks the same. With `href` it is a link that looks like a button (a
// navigation, never an action). A Button is type="button" unless told otherwise, so it never submits a form by accident.

const VARIANTS = {
  default: '',
  primary: 'primary',
  danger: 'danger',
  link: 'link',
  'link-danger': 'link danger',
};

export default function Button({ variant = 'default', href, type = 'button', className = '', children, ...rest }) {
  const classes = [VARIANTS[variant] ?? '', className].filter(Boolean);
  if (href !== undefined) {
    return (
      <a className={['button', ...classes].join(' ')} href={href} {...rest}>
        {children}
      </a>
    );
  }
  return (
    <button type={type} className={classes.join(' ') || undefined} {...rest}>
      {children}
    </button>
  );
}
