// scripts/e2e/serve-src.mjs -- the window's page (src/) on 127.0.0.1, for a browser sheet (TESTS/sheets/web-touch).
//
//   node scripts/e2e/serve-src.mjs
//
// The same harness as web-rules.mjs: src/ under the CSP of tauri.conf.json, `window.__TAURI__` a stub that answers
// every command with an empty list. The stub is a file of its own (script-src is 'self'), put in front of main.js.
// Prints the address of the page as its first line (the `ready` line of `sheets.apps`), then serves until it is ended.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const src = join(root, 'src');
const csp = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')).app.security.csp;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };

const STUB = `
(() => {
  const none = async () => (Math.random() < 2 ? [] : null);
  class Channel {
    set onmessage(_) {}
  }
  window.__TAURI__ = {
    core: { invoke: none, convertFileSrc: (p) => p, Channel },
    dialog: { open: none, save: none },
    event: { listen: async () => () => {} },
  };
})();
`;

const server = createServer((req, res) => {
  const name = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
  const headers = (type) => ({ 'content-type': type, 'content-security-policy': csp });
  if (name === '__stub.js') {
    res.writeHead(200, headers('text/javascript')).end(STUB);
    return;
  }
  const path = join(src, name);
  if (!path.startsWith(src) || path === src || !existsSync(path)) {
    res.writeHead(404).end();
    return;
  }
  let body = readFileSync(path);
  if (name === 'index.html') {
    body = Buffer.from(body.toString('utf8').replace('<script type="module" src="main.js">', '<script src="/__stub.js"></script>\n    <script type="module" src="main.js">'));
  }
  res.writeHead(200, headers(TYPES[extname(path)] ?? 'application/octet-stream')).end(body);
});
server.listen(0, '127.0.0.1', () => console.log(`http://127.0.0.1:${server.address().port}/index.html`));
