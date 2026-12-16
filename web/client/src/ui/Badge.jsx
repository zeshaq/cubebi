// A small label on the wash colour (plan 2.0 package 1). The contrast test checks text on wash over every fill.

export default function Badge({ children, title }) {
  return (
    <span className="badge" title={title}>
      {children}
    </span>
  );
}
