// The tabs, tables and the file list of the window by keyboard, in a real Chrome: one check per view, each with the
// key sequence a person without a mouse uses. The page is the app's own markup and script with the stubbed bridge of
// tools/preview, as in tools/page-check.mjs (which looks at names and contrast); this file presses keys and looks where
// the focus is and what the roles say. The map is a page of its own (docmap.nvim), not looked at here.
//
//   pnpm --dir tools/page-check install --frozen-lockfile
//   node tools/keys-check.mjs tools/page-check/node_modules

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const modules = process.argv[2];
if (!modules) {
  console.error('usage: node tools/keys-check.mjs <node_modules>');
  process.exit(2);
}
const require = createRequire(join(resolve(modules), 'x.js'));
const { chromium } = require('@playwright/test');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const python = process.platform === 'win32' ? 'python' : 'python3';
const reachable = () =>
  new Promise((done) => {
    const probe = connect(8731, 'localhost', () => {
      probe.destroy();
      done(true);
    });
    probe.on('error', () => done(false));
  });
// A preview of another session on this port would be checked in place of this one, and green.
if (await reachable()) {
  console.error('keys-check: port 8731 is in use, by another preview: stop it first');
  process.exit(2);
}
const server = spawn(python, ['tools/preview/preview.py'], { cwd: root, stdio: 'ignore' });
const URL = 'http://localhost:8731/tools/preview/preview.html';

const failed = [];
const expectThat = (what, ok, detail = '') => {
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}${ok || !detail ? '' : `: ${detail}`}`);
  if (!ok) failed.push(what);
};

let browser;
try {
  for (let i = 0; !(await reachable()); i += 1) {
    if (i > 50) throw new Error('the preview server did not start');
    await new Promise((r) => setTimeout(r, 100));
  }
  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  await page.goto(URL);
  await page.waitForSelector('#sidebar');
  await page.waitForFunction(
    () => [...document.querySelectorAll('#projects option')].some((o) => o.value && o.value !== 'p2' && !o.disabled),
    null,
    { timeout: 30000 },
  );
  await page.evaluate(() => {
    document.querySelectorAll('dialog[open]').forEach((d) => d.close());
    const s = document.querySelector('#projects');
    s.value = [...s.options].find((o) => o.value && o.value !== 'p2' && !o.disabled).value;
    s.dispatchEvent(new Event('change'));
  });
  await page.waitForSelector('#projbar:not([hidden])', { timeout: 15000 });

  const key = async (name) => {
    await page.keyboard.press(name);
    await page.waitForTimeout(60);
  };
  /** What has the focus: its tab name (`data-pane`) when it is a tab, and where it sits. */
  const focus = () =>
    page.evaluate(() => {
      const a = document.activeElement;
      return {
        tab: a?.getAttribute('role') === 'tab' ? a.dataset.pane : null,
        selected: a?.getAttribute('aria-selected') ?? null,
        text: (a?.textContent ?? '').trim().slice(0, 40),
        inFiles: Boolean(a?.closest('#files')),
        inList: Boolean(a?.closest('#files-list')),
        panel: a?.closest('[role="tabpanel"]')?.id ?? (a?.tagName === 'IFRAME' ? a.parentElement?.id : null) ?? null,
      };
    });
  const selectedOf = (list) =>
    page.evaluate((sel) => document.querySelector(`${sel} [role="tab"][aria-selected="true"]`)?.dataset.pane ?? null, list);

  /** What the roles of a tab list say that the rule does not allow; empty when all is as it should be. */
  const tabRoles = (list) =>
    page.evaluate((sel) => {
      const out = [];
      const box = document.querySelector(sel);
      if (!box.getAttribute('aria-label') && !box.getAttribute('aria-labelledby')) out.push('the list has no name');
      const tabs = [...box.querySelectorAll('[role="tab"]')];
      const on = tabs.filter((t) => t.getAttribute('aria-selected') === 'true');
      if (on.length !== 1) out.push(`${on.length} tabs say they are selected`);
      for (const t of tabs) {
        const name = t.dataset.pane;
        if (!['true', 'false'].includes(t.getAttribute('aria-selected'))) out.push(`${name}: no aria-selected`);
        const stop = t.getAttribute('aria-selected') === 'true' ? 0 : -1;
        if (t.tabIndex !== stop) out.push(`${name}: tabindex ${t.tabIndex}, not ${stop}`);
        const panel = document.getElementById(t.getAttribute('aria-controls') ?? '');
        if (!panel) out.push(`${name}: aria-controls names no element`);
        else if (panel.getAttribute('role') !== 'tabpanel') out.push(`${name}: its panel is no tabpanel`);
        else if (panel.getAttribute('aria-labelledby') !== t.id || !t.id) out.push(`${name}: its panel is not named by it`);
      }
      return out;
    }, list);

  // ---- The views of a project (Map, Files, Statistics, Rules) ---------------------------------------------------
  // Arrows move the focus only and Enter opens: opening Rules reads the rules of the project, which the person asks for.
  {
    const found = await tabRoles('.viewtabs');
    expectThat('view tabs: roles, one tab stop, each tab names its panel', found.length === 0, found.join('; '));
    await page.locator('.viewtabs [data-pane="map"]').focus();
    await key('Shift+Tab');
    await key('Tab');
    expectThat('view tabs: Tab comes to the selected tab', (await focus()).tab === 'map');
    await key('ArrowRight');
    expectThat('view tabs: ArrowRight moves the focus to the next tab', (await focus()).tab === 'files');
    expectThat('view tabs: an arrow alone opens nothing', (await selectedOf('.viewtabs')) === 'map');
    await key('End');
    expectThat('view tabs: End moves to the last tab', (await focus()).tab === 'rules');
    expectThat(
      'view tabs: the rules are not read by passing their tab',
      await page.evaluate(() => document.getElementById('rules').hidden),
    );
    await key('ArrowRight');
    expectThat('view tabs: ArrowRight on the last tab goes round to the first', (await focus()).tab === 'map');
    await key('ArrowLeft');
    expectThat('view tabs: ArrowLeft on the first tab goes round to the last', (await focus()).tab === 'rules');
    await key('Home');
    expectThat('view tabs: Home moves to the first tab', (await focus()).tab === 'map');
    await key('ArrowRight');
    await key('Enter');
    await page.waitForTimeout(300);
    const now = await focus();
    expectThat(
      'view tabs: Enter opens the tab with the focus, which stays',
      now.tab === 'files' && now.selected === 'true' && !(await page.evaluate(() => document.getElementById('files').hidden)),
    );
    // Between the tabs and the panel lies the search box of the project bar, in the order the window shows them.
    let stops = 0;
    let passedTab = false;
    let at = now;
    while (stops < 12 && at.panel !== 'files') {
      await key('Tab');
      at = await focus();
      stops += 1;
      passedTab ||= at.tab !== null;
    }
    expectThat('view tabs: Tab leaves the list (no second tab) and reaches the panel', at.panel === 'files' && !passedTab,
      `${stops} stops, panel ${at.panel}`);
  }

  // ---- The panel of the map: a box around the frame that shows and hides with it and gives it the whole column -----
  {
    const box = () =>
      page.evaluate(() => {
        const pane = document.getElementById('pane-map');
        const frame = document.getElementById('map');
        const view = document.getElementById('view').getBoundingClientRect();
        const bar = document.getElementById('projbar').getBoundingClientRect();
        const f = frame.getBoundingClientRect();
        return { paneHidden: pane.hidden, frameHidden: frame.hidden, fills: Math.abs(f.height - (view.height - bar.height)) < 2 && Math.abs(f.width - view.width) < 2 };
      });
    const over = await box();
    expectThat('map: its panel is hidden while another view is open', over.paneHidden && over.frameHidden);
    await page.locator('.viewtabs [data-pane="map"]').click();
    await page.waitForTimeout(200);
    const back = await box();
    expectThat('map: the panel shows with the frame, which fills the column below the bar',
      back.paneHidden === back.frameHidden && (back.frameHidden || back.fills), JSON.stringify(back));
    expectThat('map: the stub shows a map, so the size was looked at', !back.frameHidden);
  }

  // ---- The file list: a folder is opened and left without losing the place ---------------------------------------
  {
    await page.locator('.viewtabs [data-pane="files"]').click();
    await page.waitForSelector('#files-list .files-row.dir');
    await page.locator('#files-list .files-row.dir').first().focus();
    const folder = (await focus()).text;
    await key('Enter');
    await page.waitForTimeout(300);
    const inside = await focus();
    // Not on "..": a second Enter there would leave the folder that was just opened.
    expectThat('files: after opening a folder the focus is on its first entry', inside.inList && inside.text.startsWith('docmap'),
      `on "${inside.text}"`);
    await page.locator('#files-list .files-row.up').focus();
    await key('Enter');
    await page.waitForTimeout(300);
    const back = await focus();
    expectThat('files: after leaving a folder the focus is on that folder', back.inList && back.text.startsWith(folder),
      `on "${back.text}"`);
  }

  // ---- The tabs of "Add project" (Folder, Neovim config, URL): the pane follows the focus -------------------------
  {
    await page.locator('#add').click();
    await page.waitForSelector('#addbox[open]');
    const found = await tabRoles('#addbox [role="tablist"]');
    expectThat('add project: roles, one tab stop, each tab names its panel', found.length === 0, found.join('; '));
    const paneOn = () => page.evaluate(() => document.querySelector('#addbox .addbox-pane.on')?.id ?? null);
    await page.locator('#addbox [role="tab"]').first().focus();
    await key('ArrowRight');
    let at = await focus();
    expectThat('add project: ArrowRight selects the next tab and shows its pane',
      at.tab === 'pane-nvim' && at.selected === 'true' && (await paneOn()) === 'pane-nvim');
    await key('End');
    at = await focus();
    expectThat('add project: End selects the last tab', at.tab === 'pane-url' && (await paneOn()) === 'pane-url');
    await key('ArrowRight');
    at = await focus();
    expectThat('add project: ArrowRight on the last tab goes round', at.tab === 'pane-folder' && (await paneOn()) === 'pane-folder');
    await key('Tab');
    at = await focus();
    expectThat('add project: Tab goes into the pane', at.panel === 'pane-folder', `panel ${at.panel}`);
    await page.evaluate(() => document.getElementById('addbox').close());
  }

  // ---- Tables: a name, heads that say what they head, the sorted column says so -----------------------------------
  const tableFindings = (sel) =>
    page.evaluate((s) => {
      const out = [];
      const table = document.querySelector(s);
      const named = (el) =>
        Boolean(el.getAttribute('aria-label')) ||
        (el.getAttribute('aria-labelledby') ?? '')
          .split(/\s+/)
          .some((id) => id && (document.getElementById(id)?.textContent ?? '').trim());
      if (!table.caption && !named(table)) out.push('no name');
      const heads = [...(table.tHead?.rows[0]?.cells ?? [])];
      if (heads.length === 0) out.push('no column heads');
      for (const [i, th] of heads.entries()) {
        if (th.tagName === 'TH' && !th.textContent.trim()) out.push(`column ${i + 1}: an empty head`);
        if (th.tagName === 'TH' && th.scope !== 'col') out.push(`column ${i + 1}: no scope="col"`);
      }
      for (const th of table.querySelectorAll('tbody th')) {
        if (th.scope !== 'row') {
          out.push('a row head without scope="row"');
          break;
        }
      }
      return out;
    }, sel);
  const scrollBox = (sel) =>
    page.evaluate((s) => {
      const el = document.querySelector(s);
      return el.tabIndex === 0 && el.getAttribute('role') === 'region' && Boolean(el.getAttribute('aria-labelledby') || el.getAttribute('aria-label'));
    }, sel);
  {
    await page.locator('.viewtabs [data-pane="stats"]').click();
    await page.waitForSelector('#stats-rows tr');
    let found = await tableFindings('.stats-table');
    expectThat('statistics: the table of languages has a name and column heads', found.length === 0, found.join('; '));

    found = await tableFindings('#run-batches');
    expectThat('agent run: the table of requests has a name and column heads', found.length === 0, found.join('; '));

    await page.evaluate(() => document.getElementById('ov-deps-matrix').click());
    await page.waitForSelector('#matrixbox[open]');
    found = await tableFindings('#matrix-table');
    expectThat('matrix: the table has a name, column and row heads', found.length === 0, found.join('; '));
    expectThat('matrix: the box that scrolls is reached by keyboard', await scrollBox('#matrix-wrap'));
    await page.evaluate(() => document.getElementById('matrixbox').close());

    await page.evaluate(() => document.getElementById('ov-traffic-open').click());
    await page.waitForSelector('#traffic-all-table tbody tr', { timeout: 10000 });
    found = await tableFindings('#traffic-all-table');
    expectThat('traffic: the table has a name, column and row heads', found.length === 0, found.join('; '));
    expectThat('traffic: the box that scrolls is reached by keyboard', await scrollBox('#traffic-all-wrap'));
    const sorts = () =>
      page.evaluate(() => [...document.querySelectorAll('#traffic-all-table thead th')].map((th) => th.getAttribute('aria-sort')));
    await page.locator('#traffic-all-table thead th button').first().focus();
    await key('Enter');
    const first = await sorts();
    await key('Enter');
    const second = await sorts();
    expectThat('traffic: Enter on a head sorts by it, again turns the order',
      first[0] === 'ascending' && second[0] === 'descending', `${first[0]}, then ${second[0]}`);
    expectThat('traffic: every other column says that it is not the sorted one',
      second.slice(1).every((v) => v === 'none'), second.join(' '));
    await page.evaluate(() => document.getElementById('trafficallbox').close());
  }

  if (problems.length > 0) {
    console.log(`FAILED errors of the page: ${problems.join('; ')}`);
    failed.push(...problems);
  }
} finally {
  await browser?.close();
  server.kill();
}
if (failed.length > 0) {
  console.error(`${failed.length} finding(s)`);
  process.exit(1);
}
console.log('no finding');
