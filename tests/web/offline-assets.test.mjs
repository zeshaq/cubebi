// Source check for literal dependencies. The browser suite additionally fails
// a check on any request outside the stack, including dynamic requests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

function hasRemoteAsset(text) {
  return [
    /\b(?:src|poster)\s*=\s*\{?\s*["'`]\s*(?:(?:https?|wss?):)?\/\//i,
    /\bsrcset\s*=\s*\{?\s*["'`][^"'`]*(?:(?:https?|wss?):)?\/\//i,
    /<(?:link|use|image|base)\b[^>]*?\bhref\s*=\s*\{?\s*["'`]\s*(?:(?:https?|wss?):)?\/\//i,
    /(?:@import\s+|url\(\s*)["']?\s*(?:(?:https?|wss?):)?\/\//i,
    /(?:\b(?:import|fetch|Worker|require|WebSocket|EventSource)\s*\(?\s*|\bfrom\s+)["'`]\s*(?:(?:https?|wss?):)?\/\//i,
  ].some(pattern => pattern.test(text));
}

test('browser assets stay on the stack', () => {
  const root = new URL('../../web/client/', import.meta.url);
  const files = ['index.html'];
  for (const dir of ['public/', 'src/']) {
    for (const name of readdirSync(new URL(dir, root), { recursive: true })) {
      if (/\.(?:[cm]?jsx?|css|svg|html)$/i.test(name)) files.push(dir + name);
    }
  }
  assert.deepEqual(files.filter(name => hasRemoteAsset(readFileSync(new URL(name, root), 'utf8'))), []);
});

test('font, icon, stylesheet and script assets differ from user-followed links', () => {
  for (const example of [
    '<link rel="preconnect" href="//cdn.example.com"/>',
    '<script type="module" src="https://remote.example.com/x"></script>',
    '<use href="http://icons.example.com/ui.svg#plus" />',
    '<img src={"//cdn.example.com/img"} />',
    '@font-face { src: url(https://font.example.com/font.woff2) }',
    '@import "https://styles.example.com/style.css"',
    'import("https://example.com/chunk.js")',
    'import "https://example.com/remote.js"',
    'new WebSocket("wss://socket.example.com/live")',
    'new EventSource("https://stream.example.com/events")',
    'el.src = "https://icons.example.com/logo.png"',
    'fetch("//api.example.com/data")',
    '<img srcset="local.png 1x, //remote.example.com/logo.png 2x">',
  ]) assert.equal(hasRemoteAsset(example), true, example);
  for (const example of [
    '<a href="https://example.com/">Open</a>', '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'url(data:image/png;base64,DEMO)', 'import("./local.js")', '<script src="/theme-init.js"></script>',
  ]) assert.equal(hasRemoteAsset(example), false, example);
});
