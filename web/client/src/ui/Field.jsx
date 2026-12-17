// A labelled control (plan 2.0 package 1): the label above the control, or beside it with `inline`. The label wraps the
// control, so a click on the label focuses it and the control takes the label as its accessible name.

export default function Field({ label, inline = false, className = '', children }) {
  return (
    <label className={['field', inline ? 'inline' : '', className].filter(Boolean).join(' ')}>
      <span>{label}</span>
      {children}
    </label>
  );
}
