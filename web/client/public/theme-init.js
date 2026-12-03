// Applies a saved theme before first paint, so the page does not flash in the other theme. Loaded by index.html as a
// blocking classic script in <head> (not a module, not deferred): it runs before the body is parsed. It is a file
// rather than an inline script so that the Content-Security-Policy needs no inline-script exception (ADR 0021). Its
// name has no hash, so cubebi-proxy serves it with Cache-Control: no-cache.
try {
  const t = localStorage.getItem('cubebi-theme');
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
} catch {}
