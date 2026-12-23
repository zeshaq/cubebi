function isSafeUrl(url) {
  if (!url) return false;
  for (let i = 0; i < url.length; i++) {
    if (url.charCodeAt(i) <= 0x20) return false;
  }
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function isAlphanumeric(ch) {
  return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9');
}

function parseInline(text, allowLinks = true) {
  if (text.length > 4096) return text;
  const nodes = [];
  let key = 0;
  let i = 0;
  let plainStart = 0;

  const flushPlain = (end) => {
    if (end > plainStart) nodes.push(text.slice(plainStart, end));
  };

  while (i < text.length) {
    const ch = text[i];

    if (ch === '`') {
      const close = text.indexOf('`', i + 1);
      if (close > i + 1) {
        flushPlain(i);
        nodes.push(<code key={key++}>{text.slice(i + 1, close)}</code>);
        i = close + 1;
        plainStart = i;
        continue;
      }
    } else if (ch === '[' && allowLinks) {
      const labelEnd = text.indexOf(']', i + 1);
      if (labelEnd > i + 1 && text[labelEnd + 1] === '(') {
        const urlEnd = text.indexOf(')', labelEnd + 2);
        if (urlEnd > labelEnd + 2) {
          const url = text.slice(labelEnd + 2, urlEnd);
          if (isSafeUrl(url)) {
            flushPlain(i);
            nodes.push(
              <a key={key++} href={url} target="_blank" rel="noopener noreferrer">
                {parseInline(text.slice(i + 1, labelEnd), false)}
              </a>,
            );
            i = urlEnd + 1;
            plainStart = i;
            continue;
          }
        }
      }
    } else if (ch === '*' && text[i + 1] === '*') {
      const close = text.indexOf('**', i + 2);
      if (close > i + 2) {
        flushPlain(i);
        nodes.push(<strong key={key++}>{parseInline(text.slice(i + 2, close), allowLinks)}</strong>);
        i = close + 2;
        plainStart = i;
        continue;
      }
    } else if (ch === '*' || ch === '_') {
      const boundaryOk = ch !== '_' || (i === 0 || !isAlphanumeric(text[i - 1]));
      if (boundaryOk) {
        const close = text.indexOf(ch, i + 1);
        if (close > i + 1 && (ch !== '_' || close + 1 >= text.length || !isAlphanumeric(text[close + 1]))) {
          flushPlain(i);
          nodes.push(<em key={key++}>{parseInline(text.slice(i + 1, close), allowLinks)}</em>);
          i = close + 1;
          plainStart = i;
          continue;
        }
      }
    }

    i++;
  }
  flushPlain(text.length);
  return nodes;
}

function headingLevel(line) {
  let level = 0;
  while (level < 3 && line[level] === '#') level++;
  if (level > 0 && (line[level] === ' ' || line[level] === '\t') && line.slice(level).trim()) return level;
  return 0;
}

function bulletText(line) {
  if ((line[0] === '-' || line[0] === '*' || line[0] === '+') && (line[1] === ' ' || line[1] === '\t')) {
    const text = line.slice(2).trim();
    return text ? text : null;
  }
  return undefined;
}

export default function TextWidget({ markdown }) {
  if (typeof markdown !== 'string' || !markdown.trim()) {
    return <div className="dashboard-markdown" />;
  }

  const blocks = [];
  let paragraph = [];
  let list = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(<p key={blocks.length}>{parseInline(paragraph.join(' '))}</p>);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      blocks.push(
        <ul key={blocks.length}>
          {list.map((item, index) => (
            <li key={index}>{parseInline(item)}</li>
          ))}
        </ul>,
      );
      list = [];
    }
  };

  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    const level = headingLevel(line);
    const bullet = bulletText(line);

    if (!line.trim()) {
      flushParagraph();
      flushList();
    } else if (level) {
      flushParagraph();
      flushList();
      const content = parseInline(line.slice(level).trim());
      if (level === 1) blocks.push(<h1 key={blocks.length}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={blocks.length}>{content}</h2>);
      else blocks.push(<h3 key={blocks.length}>{content}</h3>);
    } else if (bullet) {
      flushParagraph();
      list.push(bullet);
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();

  return <div className="dashboard-markdown">{blocks}</div>;
}
