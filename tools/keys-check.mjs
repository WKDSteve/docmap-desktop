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
  // The texts are compared in English, whatever the language of the machine.
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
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

  // ---- The views (Workspace, and of a project Map, Files, Statistics, Rules) ---------------------------------------------------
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
    expectThat('view tabs: ArrowRight on the last tab goes round to the first', (await focus()).tab === 'workspace');
    await key('ArrowLeft');
    expectThat('view tabs: ArrowLeft on the first tab goes round to the last', (await focus()).tab === 'rules');
    await key('Home');
    expectThat('view tabs: Home moves to the first tab', (await focus()).tab === 'workspace');
    await key('ArrowRight');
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
        const f = frame.getBoundingClientRect();
        return { paneHidden: pane.hidden, frameHidden: frame.hidden, fills: Math.abs(f.height - view.height) < 2 && Math.abs(f.width - view.width) < 2 };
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

  // ---- One view at a time: another project, and the workspace over a project ---------------------------------------
  {
    const shown = () =>
      page.evaluate(() =>
        ['overview', 'pane-map', 'files', 'stats', 'rules', 'placeholder'].filter((id) => document.getElementById(id).getBoundingClientRect().height > 0));
    const choose = async (value) => {
      await page.evaluate((v) => {
        const s = document.querySelector('#projects');
        s.value = v;
        s.dispatchEvent(new Event('change'));
      }, value);
      await page.waitForTimeout(700);
    };
    const projects = await page.evaluate(() => [...document.querySelectorAll('#projects option')].map((o) => o.value).filter(Boolean));
    const start = await page.evaluate(() => document.querySelector('#projects').value);
    await page.locator('#tab-files').click();
    const both = [];
    // A project with a map, and one without, whose message used to share the height with the files.
    for (const id of projects) {
      await choose(id);
      const now = await shown();
      if (now.join() !== 'files') both.push(`${id}: ${now.join(' ')}`);
    }
    expectThat('views: another project keeps Files, and nothing stands beside it', projects.length > 3 && both.length === 0, both.join('; '));
    await page.locator('#tab-map').click();
    const under = [];
    for (const id of projects) {
      await choose(id);
      const now = await shown();
      if (now.length !== 1 || !['pane-map', 'placeholder'].includes(now[0])) under.push(`${id}: ${now.join(' ')}`);
    }
    expectThat('views: under Map stands the map or the message why there is none', under.length === 0, under.join('; '));
    await choose(start);
    await page.locator('#tab-workspace').click();
    expectThat('workspace: its tab shows the overview and keeps the project',
      (await shown()).join() === 'overview' && (await page.evaluate(() => document.querySelector('#projects').value)) === start, (await shown()).join(' '));
    await page.locator('#tab-map').click();
    expectThat('workspace: the map is there again', (await shown()).join() === 'pane-map', (await shown()).join(' '));
    await page.locator('#tab-workspace').click();
    await choose(projects.find((id) => id !== start && id !== 'p2'));
    expectThat('workspace: a project chosen there opens it', !(await shown()).includes('overview') && (await shown()).length === 1, (await shown()).join(' '));
    await choose('');
    expectThat('workspace: without a project it is the only tab',
      (await shown()).join() === 'overview' &&
        (await page.evaluate(() => [...document.querySelectorAll('.viewtabs [role="tab"]')].filter((t) => t.checkVisibility()).map((t) => t.id).join())) === 'tab-workspace');
    await choose(start);
  }

  // ---- The frame: F6 from surface to surface, and the sidebar as a drawer in a narrow window -----------------------
  {
    const surface = () => page.evaluate(() => document.activeElement?.closest('[data-surface]')?.dataset.surface ?? null);
    const side = () =>
      page.evaluate(() => ({
        open: !document.getElementById('sidebar').hidden,
        covers: document.getElementById('view').inert && document.querySelector('.kit-shell-tabs').inert && !document.getElementById('shade').hidden,
        focus: document.activeElement?.id ?? '',
      }));
    await page.locator('#brand').focus();
    const round = [];
    for (let i = 0; i < 5; i += 1) {
      round.push(await surface());
      await key('F6');
    }
    expectThat('frame: F6 goes through the five surfaces and round', round.join() === 'bar,side,tabs,main,status' && (await surface()) === 'bar', round.join());

    // The page follows a new width when its layout has run, not when the window has it.
    const resize = async (width, height, form) => {
      await page.setViewportSize({ width, height });
      await page.waitForFunction(
        (want) => getComputedStyle(document.getElementById('frame')).getPropertyValue('--shell-form').trim() === want,
        form,
      );
      // The stylesheet has the new form at once, the window learns it from its ResizeObserver, which runs with the next
      // frame drawn: on a busy machine that is later than any fixed wait. Two frames later it has run.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
      await page.waitForTimeout(150);
    };
    await resize(900, 700, 'medium');
    let now = await side();
    expectThat('drawer: a narrow window starts with its content', !now.open && !now.covers, JSON.stringify(now));
    await page.locator('#side-open').focus();
    await key('Enter');
    now = await side();
    expectThat('drawer: it takes the focus and what it covers is out of reach', now.open && now.covers && now.focus === 'side-close', JSON.stringify(now));
    await key('Escape');
    now = await side();
    expectThat('drawer: Escape closes it and the focus is on its button', !now.open && !now.covers && now.focus === 'side-open', JSON.stringify(now));
    await page.locator('#side-open').click();
    await page.locator('#shade').click({ position: { x: 700, y: 300 } });
    expectThat('drawer: a press beside it closes it', !(await side()).open);
    // "Show in Files" stands in the drawer and shows another view, which the drawer would cover.
    await page.evaluate(() => {
      const s = document.querySelector('#projects');
      s.value = 'p3';
      s.dispatchEvent(new Event('change'));
    });
    await page.waitForTimeout(700);
    await page.locator('#side-open').click();
    await page.locator('#proj-tests .tests-show').click();
    await page.waitForTimeout(400);
    now = await side();
    expectThat('drawer: a view shown from inside it closes it', !now.open && (await page.evaluate(() => !document.getElementById('files').hidden)), JSON.stringify(now));
    // So does the full run, whose progress takes the place of the map.
    await page.locator('#side-open').click();
    await page.locator('#gen-full').click();
    await page.waitForTimeout(300);
    now = await side();
    expectThat('drawer: a run started from inside it closes it', !now.open, JSON.stringify(now));
    await page.waitForTimeout(1500);
    for (const width of [900, 390, 320]) {
      await resize(width, 700, width < 640 ? 'narrow' : 'medium');
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expectThat(`frame: nothing reaches past a window of ${width} px`, over <= 0, String(over));
    }
    await resize(1280, 800, 'wide');
    now = await side();
    const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('docmap.sections') ?? '{}').engine);
    await page.locator('#engine > summary').focus();
    await key('Enter');
    const opened = [await kept(), await page.evaluate(() => document.getElementById('engine').open)];
    await key('Enter');
    await page.evaluate(() => { document.getElementById('engine').open = true; });
    await page.waitForTimeout(100);
    expectThat('sidebar: a section is remembered as the reader left it, not as the window opened it',
      opened.join() === 'true,true' && (await kept()) === false, `${opened.join()} ${await kept()}`);
    expectThat('frame: the wide window has its sidebar again', now.open && !now.covers, JSON.stringify(now));
    await page.locator('#tab-map').click();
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

  // ---- Tests on the rows of the file list: marks, the cases of a file, and the keys of the list --------------------
  {
    const choose = async (id) => {
      await page.evaluate((value) => {
        document.querySelectorAll('dialog[open]').forEach((d) => d.close());
        const s = document.querySelector('#projects');
        s.value = value;
        s.dispatchEvent(new Event('change'));
      }, id);
      await page.waitForSelector('#projbar:not([hidden])');
      await page.locator('.viewtabs [data-pane="files"]').click();
      await page.waitForSelector('#files-list .files-row[data-path]');
      await page.waitForTimeout(300);
    };
    const marks = () =>
      page.evaluate(() =>
        Object.fromEntries(
          [...document.querySelectorAll('#files-list li')]
            .filter((li) => li.querySelector('.files-mark'))
            .map((li) => [li.querySelector('.files-row').dataset.path, li.querySelector('.files-mark').textContent]),
        ),
      );
    const line = () => page.evaluate(() => { const l = document.getElementById('files-tests'); return l.hidden ? null : l.textContent; });
    const at = () =>
      page.evaluate(() => {
        const a = document.activeElement;
        return { row: a?.classList.contains('files-row') ? (a.dataset.path ?? '..') : null, inCases: Boolean(a?.closest('.files-cases')) };
      });
    const open = (path) =>
      page.evaluate((p) => {
        const li = document.querySelector(`#files-list .files-row[data-path="${p}"]`).parentElement;
        return { shown: !li.querySelector('.files-cases').hidden, says: li.querySelector('button.files-mark').getAttribute('aria-expanded') };
      }, path);

    // The clock of the page is ours from here: the list reads the export again every 30 s.
    await page.clock.install();
    await choose('p3');
    let found = await marks();
    expectThat('tests: a folder says how many red cases lie below it, a file how many it has',
      found.tests === '✕ 4 red' && found.lua === '✕ 1 red' && Object.keys(found).length === 2, JSON.stringify(found));
    expectThat('tests: the line above the list gives the result and its day', /^Tests: 5 red · /.test((await line()) ?? ''), String(await line()));
    expectThat('tests: the list is one stop for Tab',
      (await page.evaluate(() => [...document.querySelectorAll('#files-list button')].filter((b) => b.tabIndex === 0 && b.checkVisibility()).length)) === 1);
    await page.locator('#files-list .files-row').first().focus();
    await key('ArrowDown');
    expectThat('tests: ArrowDown goes to the next row', (await at()).row === 'tests', JSON.stringify(await at()));
    await key('End');
    expectThat('tests: End goes to the last row', (await at()).row === 'README.md');
    await key('Home');
    expectThat('tests: Home goes to the first row', (await at()).row === 'lua');
    // `lua` is a module (its init.lua): it unfolds its specs. `tests` is none and has nothing to unfold.
    await key('ArrowRight');
    expectThat('modules: Right on a folder that is a module goes into its specs', (await at()).inCases, JSON.stringify(await at()));
    await key('ArrowLeft');
    expectThat('modules: Left goes back to the folder', (await at()).row === 'lua', JSON.stringify(await at()));
    await key('ArrowDown');
    await key('ArrowRight');
    expectThat('tests: Right on a folder with nothing to unfold opens nothing', (await at()).row === 'tests');
    await key('ArrowUp');
    await key('ArrowDown');
    await key('Enter');
    await page.waitForSelector('#files-list .files-row[data-path="tests/a_spec.lua"]');
    await page.waitForTimeout(300);
    found = await marks();
    expectThat('tests: a path of the export matches its row in another case and with the other slash',
      found['tests/a_spec.lua'] === '✕ 2 red' && found['tests/b_spec.lua'] === '✕ 1 red' && !('tests/c_spec.lua' in found), JSON.stringify(found));
    expectThat('tests: a red case in a file the list does not show is counted in the line',
      ((await line()) ?? '').includes('1 red case is in a file that is not listed here.'), String(await line()));
    expectThat('tests: after Enter the focus is on the first entry', (await at()).row === 'tests/a_spec.lua');
    await key('ArrowRight');
    let state = await open('tests/a_spec.lua');
    expectThat('tests: Right unfolds the cases of the file and goes into them',
      state.shown && state.says === 'true' && (await at()).inCases, JSON.stringify([state, await at()]));
    const shown = await page.evaluate(() => {
      const box = document.querySelector('#files-list .files-cases:not([hidden])');
      return { text: box.textContent, whole: [...box.querySelectorAll('details')].map((d) => d.open), names: [...box.querySelectorAll('.files-case-name')].map((n) => n.textContent) };
    });
    expectThat('tests: a message is shown without the escape sequences of a terminal, the whole one only when asked for',
      !shown.text.includes(String.fromCharCode(27)) && shown.text.includes('FAIL scan: reads a folder once') && shown.whole.length === 1 && shown.whole[0] === false &&
        shown.names.length === 2, JSON.stringify(shown.names));
    // The unfolded cases stay inside the list, in a wide and in a narrow window.
    for (const width of [1280, 640]) {
      await page.setViewportSize({ width, height: 800 });
      const over = await page.evaluate(() => {
        const list = document.getElementById('files-list');
        const box = list.querySelector('.files-cases:not([hidden])');
        return { list: list.scrollWidth - list.clientWidth, box: Math.round(box.getBoundingClientRect().right - list.getBoundingClientRect().right) };
      });
      expectThat(`tests: the cases of a file do not reach past the list at ${width} px`, over.list <= 0 && over.box <= 0, JSON.stringify(over));
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    // 31 s later the export is read again: what is unfolded stays, and the focus with it.
    await page.evaluate(() => document.querySelector('#files-list .files-cases:not([hidden])').setAttribute('data-same', '1'));
    await page.clock.fastForward(31000);
    await page.waitForTimeout(300);
    state = await open('tests/a_spec.lua');
    expectThat('tests: reading the export again keeps the cases unfolded and the focus in them',
      state.shown && (await at()).inCases && (await page.evaluate(() => document.querySelector('#files-list .files-cases:not([hidden])')?.dataset.same)) === '1');
    await key('Escape');
    state = await open('tests/a_spec.lua');
    expectThat('tests: Escape folds the cases and goes back to the row',
      !state.shown && state.says === 'false' && (await at()).row === 'tests/a_spec.lua', JSON.stringify([state, await at()]));
    await key('ArrowRight');
    await key('ArrowLeft');
    expectThat('tests: Left does the same', !(await open('tests/a_spec.lua')).shown && (await at()).row === 'tests/a_spec.lua');
    await page.locator('#files-list .files-row[data-path="tests/a_spec.lua"] + button.files-mark').click();
    expectThat('tests: a click on the mark unfolds the cases', (await open('tests/a_spec.lua')).shown);

    // The modules of a folder: their specs unfold like the cases of a file, and by the same keys.
    await page.locator('.viewtabs [data-pane="map"]').click();
    await choose('p3');
    await page.locator('#files-list .files-row[data-path="lua"]').click();
    await page.waitForSelector('#files-list .files-row[data-path="lua/init.lua"] + button');
    await page.waitForSelector('#files-list button.files-module');
    const modules = await page.evaluate(() =>
      [...document.querySelectorAll('#files-list .files-module')].map((m) => m.textContent));
    expectThat('modules: a row says how its specs went, with a sign and words',
      modules.length === 2 && modules.includes('\u2715 red 1 of 2') && modules.includes('\u2713 green'), JSON.stringify(modules));
    await page.locator('#files-list .files-row[data-path="lua/init.lua"]').focus();
    await key('ArrowRight');
    const boxes = () =>
      page.evaluate(() => {
        const li = document.querySelector('#files-list .files-row[data-path="lua/init.lua"]').parentElement;
        return {
          open: [...li.querySelectorAll('.files-cases')].filter((b) => !b.hidden).length,
          specs: li.querySelector('.files-specs')?.textContent ?? '',
        };
      });
    let both = await boxes();
    expectThat('modules: Right unfolds what the row has, its specs with their red cases, and goes into it',
      both.open === 2 && (await at()).inCases && both.specs.includes('tests/a_spec.lua') && both.specs.includes('skips a nested repository')
        && both.specs.includes('outdated') && both.specs.includes('failed'), JSON.stringify(both));
    await page.locator('#files-list .files-row[data-path="lua/init.lua"]').focus();
    await key('ArrowLeft');
    both = await boxes();
    expectThat('modules: Left on the row folds them and stays there', both.open === 0 && (await at()).row === 'lua/init.lua', JSON.stringify(both));
    await page.locator('#files-list .files-row[data-path="lua/init.lua"] ~ button.files-module').click();
    expectThat('modules: a click on the mark unfolds the specs', (await boxes()).open === 1);

    // From the line of the project to the first folder with a red case.
    await page.locator('.viewtabs [data-pane="map"]').click();
    await page.locator('#proj-tests .tests-show').click();
    await page.waitForTimeout(400);
    expectThat('tests: "Show in Files" opens the first folder that has a red case',
      (await page.evaluate(() => !document.getElementById('files').hidden && document.querySelector('#files-crumb .here')?.textContent)) === 'lua',
      String(await page.evaluate(() => document.querySelector('#files-crumb')?.textContent)));
    // The way to that folder, as a screen reader gets it: a counted list, the folder it stands in marked, and the
    // strokes between the steps kept to the eye.
    const trail = await page.evaluate(() => {
      const nav = document.getElementById('files-crumb');
      const steps = [...nav.querySelectorAll(':scope > ol > li')];
      const current = [...nav.querySelectorAll('[aria-current="page"]')];
      return {
        steps: steps.length,
        current: current.map((el) => el.textContent),
        strokes: [...nav.querySelectorAll('li')].map((li) => [...li.childNodes]
          .filter((n) => n.textContent.trim() === '/')
          .every((n) => n.nodeType === 1 && n.getAttribute('aria-hidden') === 'true')),
        label: nav.getAttribute('aria-label'),
      };
    });
    expectThat('files: the breadcrumb is a list of two steps, the project and the folder',
      trail.steps === 2, JSON.stringify(trail));
    expectThat('files: the breadcrumb marks the folder the list shows, and only that one',
      trail.current.length === 1 && trail.current[0] === 'lua', JSON.stringify(trail));
    expectThat('files: the strokes between the steps are hidden from a screen reader',
      trail.strokes.length === 2 && trail.strokes.every(Boolean), JSON.stringify(trail));

    // A result older than the test files: red stays, and reads as the last known state.
    await choose('p2');
    found = await marks();
    expectThat('tests: red of an outdated result reads "last red"', found.tests === '◷ last red: 4' && found.lua === '◷ last red: 1', JSON.stringify(found));
    expectThat('tests: the line says that the result is outdated',
      ((await line()) ?? '').includes('51 test files changed since that run'), String(await line()));
    // No result that can be assigned: the list is the one it was.
    await choose('p4');
    expectThat('tests: without a result the list has no mark and no line',
      Object.keys(await marks()).length === 0 && (await line()) === null);
  }

  // ---- Recorded sends per endpoint, below the statistics: the table, its order, and what it never shows -----------
  {
    const open = async (id) => {
      await page.evaluate((value) => {
        document.querySelectorAll('dialog[open]').forEach((d) => d.close());
        const s = document.querySelector('#projects');
        s.value = value;
        s.dispatchEvent(new Event('change'));
      }, id);
      await page.waitForSelector('#projbar:not([hidden])');
      await page.locator('.viewtabs [data-pane="stats"]').click();
      await page.waitForTimeout(500);
    };
    const first = () => page.evaluate(() => document.querySelector('#sends-table tbody tr th')?.textContent);
    const sortOf = (key) => page.evaluate((k) => document.querySelector(`#sends-table thead th[data-key="${k}"]`)?.getAttribute('aria-sort'), key);
    const stateText = () => page.evaluate(() => { const s = document.getElementById('sends-state'); return s.hidden ? null : s.textContent; });

    await open('p3');
    await page.waitForSelector('#sends-table tbody tr');
    const seen = await page.evaluate(() => ({
      rows: document.querySelectorAll('#sends-table tbody tr').length,
      more: document.getElementById('sends-more').textContent,
      all: document.getElementById('stats').outerHTML,
      scopes: [...document.querySelectorAll('#sends-table thead th')].every((th) => th.scope === 'col'),
      buttons: document.querySelectorAll('#sends-table thead th button').length,
    }));
    expectThat('sends: a limited number of endpoints is listed and the rest is counted',
      seen.rows === 100 && seen.more === '17 more endpoints are not listed.', `${seen.rows} rows, "${seen.more}"`);
    expectThat('sends: no query and no login of an address is anywhere in the pane, shown or not',
      !/QUERYSECRET|PASSWORD|token=|user:/.test(seen.all));
    expectThat('sends: every column head is one, and the sortable ones hold a button', seen.scopes && seen.buttons === 8,
      `${seen.scopes} ${seen.buttons}`);
    expectThat('sends: the table starts with the most sends first',
      (await first()) === 'https://api.example.test/v1/users' && (await sortOf('sends')) === 'descending' && (await sortOf('endpoint')) === 'none',
      `${await first()} ${await sortOf('sends')}`);
    await page.locator('#sends-table thead th[data-key="endpoint"] button').focus();
    await key('Enter');
    expectThat('sends: Enter on a column head sorts by it, and the focus stays on the head',
      (await sortOf('endpoint')) === 'ascending' && (await sortOf('sends')) === 'none' && (await first()) === '/v1/items/0' &&
        (await page.evaluate(() => document.activeElement?.closest('th')?.dataset.key)) === 'endpoint',
      `${await sortOf('endpoint')} ${await first()}`);
    await key('Enter');
    expectThat('sends: a second Enter turns the order',
      (await sortOf('endpoint')) === 'descending' && (await first()) === 'https://api.example.test/v1/users', String(await first()));
    for (const width of [1280, 640]) {
      await page.setViewportSize({ width, height: 800 });
      const over = await page.evaluate(() => {
        const pane = document.getElementById('stats');
        const wrap = document.getElementById('sends-wrap');
        const languages = document.querySelector('.stats-table-wrap');
        return {
          pane: pane.scrollWidth - pane.clientWidth,
          focusable: wrap.tabIndex === 0,
          languages: languages?.tabIndex === 0 && languages.getAttribute('role') === 'region',
        };
      });
      expectThat(`statistics: at ${width} px both tables scroll in regions of their own and nothing reaches past the pane`,
        over.pane <= 0 && over.focusable && over.languages, JSON.stringify(over));
    }
    await page.setViewportSize({ width: 1280, height: 800 });

    const stats = await page.evaluate(() => ({
      entries: document.querySelectorAll('#stats-largest > li').length,
      buttons: document.querySelectorAll('#stats-largest > li > button[type="button"]').length,
      roles: document.querySelectorAll('#stats-largest [role]').length,
      bar: document.getElementById('stats-bar').getAttribute('aria-label') ?? '',
    }));
    expectThat('statistics: every longest file is an entry with a button in it',
      stats.entries > 0 && stats.buttons === stats.entries && stats.roles === 0, JSON.stringify(stats));
    expectThat('statistics: the bar of the lines by kind has a name that says its parts',
      /^Lines by kind: .+ %/.test(stats.bar), stats.bar);

    await open('p2');
    expectThat('sends: without the recording plugin the pane says so and shows no table',
      ((await stateText()) ?? '').startsWith('No recorded sends: the engine found no runtime-analysis.nvim') &&
        (await page.evaluate(() => document.getElementById('sends-wrap').hidden)), String(await stateText()));
    await open('p4');
    expectThat('sends: a project without sends says that', ((await stateText()) ?? '').startsWith('No sends were recorded'), String(await stateText()));
  }

  // ---- The project's context menu: the keys of a menu ----------------------------------------------------------
  {
    await page.evaluate(() => {
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      const s = document.querySelector('#projects');
      s.value = 'p3';
      s.dispatchEvent(new Event('change'));
    });
    await page.waitForSelector('#proj-detail:not([hidden])');
    const at = () => page.evaluate(() => {
      const items = [...document.querySelectorAll('#projmenu button[role="menuitem"]')];
      return { index: items.indexOf(document.activeElement), stops: items.filter((b) => b.tabIndex === 0).length, count: items.length };
    });
    const hidden = () => page.evaluate(() => document.getElementById('projmenu').hidden);
    const opener = page.locator('#proj-traffic-detail');
    const open = async () => {
      await opener.focus();
      await opener.dispatchEvent('contextmenu', { clientX: 60, clientY: 300, bubbles: true, cancelable: true });
    };

    await open();
    const first = await at();
    expectThat('menu: it opens with the focus on its first command, and has one tab stop',
      !(await hidden()) && first.index === 0 && first.stops === 1 && first.count === 6, JSON.stringify(first));
    await key('ArrowDown');
    expectThat('menu: Down moves to the next command', (await at()).index === 1, JSON.stringify(await at()));
    await key('ArrowUp');
    await key('ArrowUp');
    expectThat('menu: Up from the first command wraps to the last', (await at()).index === 5, JSON.stringify(await at()));
    await key('Home');
    expectThat('menu: Home goes to the first command', (await at()).index === 0 && (await at()).stops === 1, JSON.stringify(await at()));
    await key('End');
    expectThat('menu: End goes to the last command', (await at()).index === 5, JSON.stringify(await at()));
    await key('c');
    expectThat('menu: a letter goes to the command that starts with it',
      (await page.evaluate(() => document.activeElement?.textContent ?? '')).toLowerCase().startsWith('c'),
      await page.evaluate(() => document.activeElement?.textContent ?? ''));
    await key('Escape');
    expectThat('menu: Escape closes it and gives the focus back to where it was opened',
      (await hidden()) && (await page.evaluate(() => document.activeElement?.id)) === 'proj-traffic-detail',
      String(await page.evaluate(() => document.activeElement?.id)));
    await open();
    await key('Tab');
    expectThat('menu: Tab closes it and the focus is not left in it',
      (await hidden()) && !(await page.evaluate(() => document.getElementById('projmenu').contains(document.activeElement))),
      String(await page.evaluate(() => document.activeElement?.id)));
  }

  // ---- An agent run beside the rules it was started from ----------------------------------------------------------
  const focused = () => page.evaluate(() => document.activeElement?.dataset?.fk ?? document.activeElement?.id ?? '');
  const resizeTo = async (width, form) => {
    await page.setViewportSize({ width, height: 800 });
    await page.waitForFunction(
      (want) => getComputedStyle(document.getElementById('frame')).getPropertyValue('--shell-form').trim() === want,
      form,
    );
    // As above: the window follows with the next frame.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.waitForTimeout(150);
  };
  const pick = async (project) => {
    await page.evaluate((id) => {
      const s = document.querySelector('#projects');
      s.value = id;
      s.dispatchEvent(new Event('change'));
    }, project);
    await page.waitForFunction((id) => document.querySelector('#projects').value === id, project);
    await page.waitForTimeout(400);
  };
  {
    const run = () =>
      page.evaluate(() => {
        const on = (id) => document.getElementById(id).checkVisibility();
        return { run: on('rules-run'), list: on('rules-list'), covers: document.getElementById('view').inert };
      });
    await resizeTo(1280, 'wide');
    await pick('p1');
    await page.locator('.viewtabs [data-pane="rules"]').click();
    await page.locator('[data-fk="run:run-0"]').focus();
    await key('Enter');
    await page.waitForSelector('[data-fk="runrow:D-02"]');
    let now = await run();
    expectThat('run: it stands beside the list, which stays usable', now.run && now.list && !now.covers, JSON.stringify(now));
    for (const width of [1160, 1280]) {
      await resizeTo(width, 'wide');
      const [search, go] = await page.evaluate(() => ['finder', 'gen'].map((id) => document.getElementById(id)?.getBoundingClientRect().toJSON() ?? null));
      expectThat(`run: beside it the search and Generate do not cover each other, ${width} px`,
        search && go && (search.right <= go.left || search.bottom <= go.top) && search.width > 80, JSON.stringify([search, go]));
    }
    expectThat('run: the list says which one is open',
      (await page.locator('#rules-runs [aria-current="true"]').getAttribute('data-fk')) === 'run:run-0');
    await page.locator('#rules-by-family').click();
    now = await run();
    expectThat('run: the list is grouped anew beside it', now.run && now.list, JSON.stringify(now));

    // What was typed stays with the proposal it is about, also when the run is closed in between.
    await page.locator('[data-fk="runrow:D-02"]').click();
    await page.locator('[data-fk="decide:note"]').fill('half a note');
    await page.locator('#rules-run-chat').click();
    await page.locator('#rules-chat-text').fill('half a question');
    await page.locator('#rules-run-back').focus();
    await key('Enter');
    now = await run();
    expectThat('run: closed, the focus is on the button that opened it', !now.run && (await focused()) === 'run:run-0', `${JSON.stringify(now)} ${await focused()}`);
    await key('Enter');
    await page.waitForSelector('[data-fk="decide:note"]');
    expectThat('run: opened again it is where it was left',
      (await page.locator('[data-fk="runrow:D-02"]').getAttribute('aria-current')) === 'true' &&
        (await page.locator('[data-fk="decide:note"]').inputValue()) === 'half a note');
    await page.locator('#rules-run-chat').click();
    expectThat('run: the question that was not sent is there again', (await page.locator('#rules-chat-text').inputValue()) === 'half a question');

    await page.locator('.viewtabs [data-pane="map"]').click();
    expectThat('run: another view is without it', !(await run()).run);
    await page.locator('.viewtabs [data-pane="rules"]').click();
    await page.waitForTimeout(300);
    expectThat('run: back at the rules it is there again', (await run()).run);
    await pick('p3');
    expectThat('run: another project is without it', !(await run()).run);
    await pick('p1');
    await page.locator('.viewtabs [data-pane="rules"]').click();
    await page.waitForTimeout(300);

    for (const [width, form] of [[900, 'medium'], [390, 'narrow']]) {
      await resizeTo(width, form);
      if (!(await run()).run) {
        await page.locator('[data-fk="run:run-0"]').click();
        await page.waitForSelector('[data-fk="runrow:D-02"]');
      }
      // A drawer that still slides in reaches past the edge.
      await page.waitForFunction(() => document.getElementById('rules-run').getAnimations().length === 0);
      now = await run();
      expectThat(`run, ${form}: it lies over the list and has the focus`,
        now.run && now.covers && (await page.evaluate(() => document.getElementById('rules-run').contains(document.activeElement))), JSON.stringify(now));
      const over = await page.evaluate(() => {
        const box = document.querySelector('#rules-run .kit-shell-panel-body');
        return [document.documentElement.scrollWidth - document.documentElement.clientWidth, box.scrollWidth - box.clientWidth];
      });
      expectThat(`run, ${form}: nothing reaches past it`, over.every((n) => n <= 0), over.join());
      await key('Escape');
      now = await run();
      expectThat(`run, ${form}: Escape closes it and the focus is on its button`, !now.run && !now.covers && (await focused()) === 'run:run-0', `${JSON.stringify(now)} ${await focused()}`);
    }
    await resizeTo(1280, 'wide');
  }

  // ---- The settings: one dialog, a group for the app and one for the project ---------------------------------------
  {
    const choose = (id) => page.evaluate((item) => window.__stubListeners.menu.forEach((cb) => cb({ payload: item })), id);
    const asked = [];
    let answer = false;
    page.on('dialog', async (d) => {
      asked.push(d.message());
      await (answer ? d.accept() : d.dismiss());
    });
    const state = () =>
      page.evaluate(() => ({
        open: document.getElementById('prefsbox').open,
        group: [...document.querySelectorAll('#prefsbox [role="tabpanel"]')].filter((p) => p.checkVisibility()).map((p) => p.id).join(),
        form: document.getElementById('scope-form').checkVisibility(),
      }));
    await choose('menu.file.settings');
    await page.waitForFunction(() => document.getElementById('prefsbox').open);
    let now = await state();
    expectThat('settings: they open at the group of the app', now.group === 'prefs-app', JSON.stringify(now));
    await page.locator('#tab-prefs-app').focus();
    await key('ArrowRight');
    now = await state();
    expectThat('settings: an arrow leads to the group of the project', now.group === 'prefs-project' && now.form && (await focused()) === 'tab-prefs-project', JSON.stringify(now));
    await key('Escape');
    expectThat('settings: nothing typed, nothing asked', !(await state()).open && asked.length === 0);

    await choose('menu.project.scope');
    await page.waitForFunction(() => document.getElementById('prefsbox').open);
    now = await state();
    expectThat('settings: Project settings opens at the group of the project', now.group === 'prefs-project', JSON.stringify(now));
    await page.locator('#scope-source').fill('src');
    await choose('menu.file.settings');
    await page.locator('#lang').selectOption('de');
    await page.locator('#tab-prefs-project').click();
    expectThat('settings: another group and another language keep what is typed, and the words follow',
      (await page.locator('#scope-source').inputValue()) === 'src' && (await page.locator('#scope-lead').textContent()).startsWith('Diese Einstellungen'),
      await page.locator('#scope-lead').textContent());
    await page.locator('#tab-prefs-app').click();
    await page.locator('#lang').selectOption('en');
    await key('Escape');
    expectThat('settings: what is not saved is asked about, from the other group too', (await state()).open && asked.length === 1, String(asked.length));
    answer = true;
    await key('Escape');
    expectThat('settings: yes drops it', !(await state()).open && asked.length === 2, String(asked.length));

    await choose('menu.file.settings');
    await page.waitForFunction(() => document.getElementById('prefsbox').open);
    await page.locator('#theme').selectOption('dark');
    await key('Escape');
    expectThat('settings: what is stored at once is not asked about', !(await state()).open && asked.length === 2, String(asked.length));
    await pick('');
    await choose('menu.file.settings');
    await page.waitForFunction(() => document.getElementById('prefsbox').open);
    await page.locator('#tab-prefs-project').click();
    now = await state();
    expectThat('settings: without a project the group says so', !now.form && (await page.locator('#scope-lead').textContent()).includes('Pick a project'), JSON.stringify(now));
    await key('Escape');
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
