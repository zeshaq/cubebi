// Visible text contrast (WCAG AA: 4.5:1, 3:1 for large text) on the main app pages. Read-only: each check only opens a
// fixture page and reads computed styles. CI covers desktop light and narrow dark. The probe walks
// each text element's ancestors, compositing translucent solid backgrounds over the nearest opaque one, and skips what it
// cannot judge exactly: translucent text, backgrounds with an image, faded or hidden text, disabled controls, form
// controls (whose text is a value, not prose), charts and other drawings, and icon-only controls (they have no text).
const collect = () => {
  const parse = (v) => {
    const m = v.match(/[\d.]+/g);
    return v.startsWith('rgb') && m ? [Number(m[0]), Number(m[1]), Number(m[2]), m.length > 3 ? Number(m[3]) : 1] : null;
  };
  const lum = ([r, g, b]) => [r, g, b].map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const css = ([r, g, b]) => `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
  // The background behind `el`: solid layers only, translucent ones composited over the first opaque ancestor.
  const background = (el) => {
    const layers = [];
    for (let n = el; n && n !== document; n = n.parentElement) {
      const s = getComputedStyle(n);
      if (s.opacity < 0.999 || s.backgroundImage !== 'none') return null;
      const c = parse(s.backgroundColor);
      if (!c) return null;
      if (c[3] === 0) continue;
      if (c[3] < 0.999) { layers.push(c); continue; }
      let base = c.slice(0, 3);
      for (let i = layers.length - 1; i >= 0; i -= 1) {
        const [r, g, b, a] = layers[i];
        base = [a * r + (1 - a) * base[0], a * g + (1 - a) * base[1], a * b + (1 - a) * base[2]];
      }
      return base;
    }
    return null;
  };
  const seen = new Set();
  const failures = [];
  let checked = 0;
  for (const el of document.querySelectorAll('body *')) {
    if (el.closest('svg, canvas, script, style, template, [aria-hidden="true"], [hidden]')) continue;
    if (/^(INPUT|TEXTAREA|SELECT|OPTION)$/.test(el.tagName) || el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const texts = [...el.childNodes].filter((n) => n.nodeType === 3)
      .map((n) => n.textContent.replace(/\s+/g, ' ').trim())
      .filter((x) => x && !/^[·•\-–—|/]+$/.test(x));
    if (!texts.length) continue;
    const s = getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || s.visibility === 'collapse' || !el.getClientRects().length) continue;
    const fg = parse(s.color);
    if (!fg || fg[3] < 0.999) continue;
    const bg = background(el);
    if (!bg) continue;
    const size = parseFloat(s.fontSize);
    const weight = Number(s.fontWeight) || (s.fontWeight === 'bold' ? 700 : 400);
    const need = size >= 24 || (size >= 18.66 && weight >= 700) ? 3 : 4.5;
    const ratio = (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05);
    for (const text of texts) {
      checked += 1;
      if (ratio >= need) continue;
      const key = `${text}|${fg.slice(0, 3)}|${bg.map(Math.round)}|${ratio.toFixed(2)}`;
      if (!seen.has(key) && failures.length < 12) {
        seen.add(key);
        failures.push(`"${text.slice(0, 40)}" ${ratio.toFixed(2)}:1 (needs ${need}:1, ${css(fg)} on ${css(bg)})`);
      }
    }
  }
  return { checked, failures };
};

export async function checkContrast(page, label) {
  const { checked, failures } = await page.eval(collect);
  if (checked < 3) throw new Error(label + ': too few samples');
  if (failures.length) throw new Error(label + ': ' + failures.join(' | '));
}
