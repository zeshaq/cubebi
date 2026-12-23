import MediaCell from './MediaCell.jsx';

const signs = { good: ['✓', 'Good'], bad: ['✕', 'Bad'], warn: ['!', 'Warning'], note: ['•', 'Note'] };

export default function CellValue({ appearance, kind, text, value, label, alt, href }) {
  const { bar, tone } = appearance;
  const sign = signs[tone];
  return <>
    {bar && <span className="cell-meter" aria-hidden="true">
      <span className={Number(value) < 0 ? 'negative' : 'positive'} style={{ left: bar.start + '%', width: bar.width + '%' }} />
      <span className="zero" style={{ left: bar.zero + '%' }} />
    </span>}
    {sign && <><span aria-hidden="true">{sign[0]} </span><span className="visually-hidden">{sign[1]} </span></>}
    {kind === 'text' && !href ? text
      : <MediaCell kind={href && kind === 'text' ? 'link' : kind} value={value} text={text} label={label} alt={alt} href={href} />}
  </>;
}
