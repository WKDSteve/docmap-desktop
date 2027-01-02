// scripts/e2e/tests-switch.mjs -- the switch for everything of testing.nvim, in a real browser.
//
//   node scripts/e2e/tests-switch.mjs
//
// The window with a made-up project, an export of testing.nvim and module states: the overview, the line beside the
// project and the rows of Files show them. Cleared in the settings, they are gone at once and after a new start, an
// answer that was under way is not drawn, and the folder is not read again; without an export there is no switch.
// Same harness as web-rules.mjs.
//
// Needs Playwright with a Chromium. Exit 0 = passed, 1 = failed, 77 = a prerequisite is missing.
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const src = join(root, 'src');
const SKIP = 77;
const fail = (why) => {
  console.error(`FAIL: ${why}`);
  process.exit(1);
};

let chromium;
for (const from of [import.meta.url, join(root, 'web', 'package.json')]) {
  for (const name of ['playwright', 'playwright-core', '@playwright/test']) {
    try {
      chromium ??= createRequire(from)(name).chromium;
    } catch {
      /* next */
    }
  }
}
if (!chromium) {
  console.log('SKIP: no Playwright');
  process.exit(SKIP);
}

const csp = JSON.parse(readFileSync(join(root, 'src-tauri', 'tauri.conf.json'), 'utf8')).app.security.csp;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.woff2': 'font/woff2' };

const server = createServer((req, res) => {
  const path = join(src, decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+$/, 'index.html'));
  if (!path.startsWith(src) || !existsSync(path) || path === src) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[extname(path)] ?? 'application/octet-stream', 'content-security-policy': csp });
  res.end(readFileSync(path));
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/index.html`;

const STUB = (exported) => {
  const project = { id: 'p1', name: 'alpha.nvim', root: '/repos/alpha.nvim', map_dir: 'docs/map', exclude: [], languages: null };
  const result = JSON.stringify({
    schema: 'testing-export/1', kind: 'repo', local_read: true, cases_red: 1,
    repo: { local: { verdict: 'red', partial: false, stale: 0, ts: '2026-12-20T10:00:00Z', commit: null } },
    cases: [{ id: 'a', file: 'a_spec.lua', line: 3, status: 'fail', message: 'expected 1, got 2', name: 'a case', duration_ms: 12 }],
  });
  const modules = JSON.stringify({
    version: 1, available: true, notes: [],
    result: { ts: '2026-12-20T10:00:00Z', verdict: 'red', partial: false, stale: 0, commit: null, local_read: true, per_spec: true },
    totals: { modules: 1, with_specs: 1, indirect_only: 0, without_specs: 0 },
    nodes: { 'init.lua': { source: 'init.lua', state: 'red', spec_count: 1, indirect_count: 0, specs: [{ file: 'a_spec.lua', state: 'red' }] } },
  });
  const file = (name) => ({ name, path: name, is_dir: false, size: 10, modified: 1766000000, skipped: false });
  const answers = {
    list_projects: [project],
    file_tree: { path: '', entries: [file('a_spec.lua'), file('init.lua')] },
    test_states: exported ? [{ id: 'p1', status: 'ok', source: result }] : [],
    module_states: { status: 'ok', source: modules },
  };
  window.__calls = [];
  window.__wait = {};
  window.__heard = {};
  class Channel {
    set onmessage(_) {}
  }
  window.__TAURI__ = {
    core: {
      invoke: async (cmd) => {
        window.__calls.push(cmd);
        await window.__wait[cmd];
        return structuredClone(answers[cmd] ?? []);
      },
      convertFileSrc: (p) => p,
      Channel,
    },
    dialog: { open: async () => null, save: async () => null },
    event: {
      // The native menu sends `menu` with the id of the item.
      listen: async (name, fn) => {
        window.__heard[name] = fn;
        return () => {};
      },
    },
  };
};

const browser = await chromium.launch(process.env.E2E_BROWSER_CHANNEL ? { channel: process.env.E2E_BROWSER_CHANNEL } : {});
const problems = [];
const check = (ok, what) => {
  if (!ok) problems.push(what);
};
const SHOWN = ['#ov-list .ov-tests', '#proj-tests', '#files-tests', '#files-modules', '#files-list .files-mark', '#files-list .files-module'];
const seen = (page) => page.evaluate((list) => list.filter((s) => {
  const el = document.querySelector(s);
  return el && !el.hidden && el.textContent.trim() !== '';
}), SHOWN);
const until = (page, want) => page.waitForFunction(({ list, n }) => list.filter((s) => {
  const el = document.querySelector(s);
  return el && !el.hidden && el.textContent.trim() !== '';
}).length === n, { list: SHOWN, n: want }, { timeout: 10000 }).then(() => true, () => false);
const openSettings = (page) => page.evaluate(() => window.__heard.menu({ payload: 'menu.file.settings' }));
const start = async (context, exported) => {
  const page = await context.newPage();
  await page.addInitScript(STUB, exported);
  await page.goto(url);
  await page.locator('#ov-list .ov-open').waitFor();
  return page;
};

try {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  let page = await start(context, true);
  check(await page.locator('#ov-list .ov-tests').waitFor({ timeout: 10000 }).then(() => true, () => false), 'the overview does not show the result');
  await page.locator('#ov-list .ov-open').click();
  await page.locator('#tab-files').click();
  check(await until(page, SHOWN.length), `on: not every place shows its part, only ${await seen(page)}`);

  await openSettings(page);
  const box = page.locator('#tests-show');
  check(await box.waitFor({ timeout: 5000 }).then(() => true, () => false), 'with an export the settings have no switch');
  if (process.env.E2E_SHOT) await page.locator('#prefs-tests').screenshot({ path: process.env.E2E_SHOT });
  check(await box.isChecked(), 'the switch is not on before anyone touched it');
  await box.uncheck();
  check(await until(page, 0), `off: still shown: ${await seen(page)}`);
  await box.check();
  check(await until(page, SHOWN.length), `on again: only ${await seen(page)}`);

  // An answer that is under way when the switch goes off.
  await page.evaluate(() => {
    window.__wait.test_states = new Promise((go) => (window.__go = go));
    window.__now = Date.now;
    Date.now = () => window.__now() + 3600_000;
  });
  await box.uncheck();
  await box.check();
  await box.uncheck();
  await page.evaluate(() => window.__go());
  await page.waitForTimeout(300);
  check((await seen(page)).length === 0, `an answer under way was drawn after the switch: ${await seen(page)}`);
  await page.close();

  // The next start remembers it, and asks for nothing of testing.nvim.
  page = await start(context, true);
  await page.locator('#ov-list .ov-open').click();
  await page.locator('#tab-files').click();
  await page.locator('#files-list .files-row').first().waitFor();
  await page.waitForTimeout(300);
  check((await seen(page)).length === 0, `after a new start: still shown: ${await seen(page)}`);
  const asked = await page.evaluate(() => window.__calls.filter((c) => c === 'test_states' || c === 'module_states'));
  check(asked.length === 0, `switched off, the window still asked: ${asked}`);
  await openSettings(page);
  check(!(await page.locator('#tests-show').isChecked()), 'after a new start the switch is on again');
  check(await page.locator('#tests-show').waitFor({ timeout: 5000 }).then(() => true, () => false), 'switched off, there is no way to switch it on again');
  await page.close();

  page = await start(await browser.newContext(), false);
  await openSettings(page);
  await page.locator('#theme').waitFor();
  await page.waitForTimeout(300);
  check(!(await page.locator('#prefs-tests').isVisible()), 'without an export the settings offer the switch');

  if (problems.length) console.error(problems.map((p) => `  - ${p}`).join('\n'));
  else console.log('ok: the switch hides everything of testing.nvim, is remembered, and is there only with an export');
} finally {
  await browser.close();
  server.close();
}
process.exit(problems.length ? 1 : 0);
