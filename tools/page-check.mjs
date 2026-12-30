// axe on the window of the app in a real Chrome, in light and dark, also with a hover, a focus and the dialogs open. The
// page is the app's own markup and CSS with the stubbed bridge of tools/preview, so this proves structure, names and
// contrast, not what the commands do. The app itself stays without a package manager: Playwright and axe come at fixed
// versions from the folder tools/page-check, which nothing else reads.
//
//   pnpm --dir tools/page-check install --frozen-lockfile
//   node tools/page-check.mjs tools/page-check/node_modules

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const modules = process.argv[2];
if (!modules) {
  console.error('usage: node tools/page-check.mjs <node_modules>');
  process.exit(2);
}
const require = createRequire(join(resolve(modules), 'x.js'));
const { chromium } = require('@playwright/test');
const { AxeBuilder } = require('@axe-core/playwright');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const python = process.platform === 'win32' ? 'python' : 'python3';
// A preview of another session on this port would be checked in place of this one, and green.
const taken = await new Promise((resolve) => {
  const probe = connect(8731, 'localhost', () => {
    probe.destroy();
    resolve(true);
  });
  probe.on('error', () => resolve(false));
});
if (taken) {
  console.error('page-check: port 8731 is in use, by another preview: stop it first');
  process.exit(2);
}
const server = spawn(python, ['tools/preview/preview.py'], { cwd: root, stdio: 'ignore' });
const URL = 'http://localhost:8731/tools/preview/preview.html';

const failed = [];
let browser;
try {
  for (let i = 0; ; i += 1) {
    try {
      await new Promise((ok, no) => {
        const socket = connect(8731, 'localhost', () => {
          socket.destroy();
          ok();
        });
        socket.on('error', no);
      });
      break;
    } catch (e) {
      if (i > 50) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  browser = await chromium.launch({ channel: 'chrome' });
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(String(e)));
  // A file of the page the preview server did not deliver (a module of main.js) leaves the window half started. A
  // request the page itself dropped (a frame that loads another page, net::ERR_ABORTED) is not such a file.
  const unloaded = [];
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? '';
    if (!why.includes('ERR_ABORTED')) unloaded.push(`${r.url()} ${why}`.trim());
  });
  await page.goto(URL);
  await page.waitForSelector('#sidebar');
  await page.waitForTimeout(800);

  // `only`: the parts of the page that are looked at, for a state whose surroundings are not this check's subject.
  const check = async (what, only = []) => {
    // The map is a page of its own, with its own checks in docmap.nvim.
    let builder = new AxeBuilder({ page }).exclude('iframe');
    for (const part of only) builder = builder.include(part);
    // An open drawer makes the content inert, as a modal dialog does, and axe then misses the main landmark.
    if (await page.evaluate(() => document.getElementById('view').inert)) builder = builder.disableRules('landmark-one-main');
    const result = await builder.analyze();
    const found = result.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`));
    console.log(`${found.length === 0 ? 'ok    ' : 'FAILED'} ${what}`);
    for (const line of found) console.log(`       ${line}`);
    failed.push(...found.map((line) => `${what}: ${line}`));
  };

  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await check(`${theme}: the window`);
    // The app may have opened one by itself (a first start): the window is looked at without it, each dialog below.
    await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
    const button = page.locator('#sidebar button:visible').first();
    await button.hover();
    await check(`${theme}: a button under the pointer`);
    await button.focus();
    await check(`${theme}: a button with the focus`);
    await page.mouse.move(0, 0);
    for (const id of await page.locator('dialog').evaluateAll((all) => all.map((d) => d.id).filter(Boolean))) {
      const opened = await page.evaluate((name) => {
        const dialog = document.getElementById(name);
        try {
          dialog.showModal();
          return true;
        } catch {
          return false;
        }
      }, id);
      if (!opened) continue;
      await check(`${theme}: the dialog ${id}`);
      if (id === 'prefsbox') {
        await page.locator('#tab-prefs-project').click();
        await check(`${theme}: the settings of a project`);
      }
      await page.evaluate((name) => document.getElementById(name).close(), id);
    }
  }
  // The file list of a project with red tests, the cases of one file unfolded: marks, the line above the list, a
  // message and its whole text.
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => {
      document.documentElement.setAttribute('data-theme', t);
      document.querySelectorAll('dialog[open]').forEach((d) => d.close());
      const s = document.querySelector('#projects');
      s.value = 'p3';
      s.dispatchEvent(new Event('change'));
    }, theme);
    await page.waitForSelector('#projbar:not([hidden])');
    await page.locator('.viewtabs [data-pane="files"]').click();
    await page.locator('#files-list .files-row[data-path="tests"]').click();
    const mark = page.locator('#files-list button.files-mark').first();
    await mark.click();
    await page.locator('#files-list .files-cases:not([hidden]) summary').first().click();
    // Without the unfolded cases the check below would pass over nothing.
    if ((await page.locator('#files-list .files-cases:not([hidden]) pre').count()) === 0) {
      console.log(`FAILED ${theme}: the cases of a file with red tests are unfolded`);
      failed.push(`${theme}: the cases of a file are not unfolded`);
    }
    await check(`${theme}: the file list with the red cases of a file`);
    await mark.hover();
    await check(`${theme}: the mark of a file under the pointer`);
    await page.mouse.move(0, 0);
    // The recorded sends per endpoint below the statistics, with the head of a column under the focus.
    await page.locator('.viewtabs [data-pane="stats"]').click();
    await page.waitForSelector('#sends-table tbody tr');
    await check(`${theme}: the statistics with the recorded sends`);
    await page.locator('#sends-table thead button').first().focus();
    await check(`${theme}: a column head of the sends with the focus`);
    await page.locator('.viewtabs [data-pane="map"]').click();
  }
  // The other two forms of the frame, with the sidebar as a drawer and without it.
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    for (const [form, width] of [['medium', 900], ['narrow', 390]]) {
      await page.setViewportSize({ width, height: 760 });
      await page.waitForFunction(
        (want) => getComputedStyle(document.getElementById('frame')).getPropertyValue('--shell-form').trim() === want,
        form,
      );
      await page.waitForSelector('#side-open:visible');
      await check(`${theme}, ${form}: the window`);
      await page.locator('#side-open').click();
      // The colours of a drawer that is still sliding in are half transparent.
      await page.waitForFunction(() => document.getElementById('sidebar').getAnimations().length === 0);
      await check(`${theme}, ${form}: the open sidebar`);
      await page.locator('#side-close').click();
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator('#tab-workspace').click();
    await check(`${theme}: the workspace over a project`);
    await page.locator('#tab-map').click();
  }
  // The run view of an agent run, with the decision of one proposal open: its fields, its buttons, the waiver form,
  // an outdated proposal and a decided one (the stub's run-0: D-02 a violation, D-03 outdated).
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  // The project bar with its tabs exists for a selected project only, and the list of projects arrives from the
  // stubbed bridge once main.js and its modules are loaded. CI run 43736919686 waited 60 s for the Rules tab: the
  // preview server had refused a module of the page (its listen queue was the default 5, tools/preview/preview.py), the
  // page never listed its projects, and a choice from the empty list selected nothing. So: wait for the project,
  // choose it, wait for the bar, and say what the page held if it does not come.
  try {
    await page.waitForFunction(
      () => [...document.querySelectorAll('#projects option')].some((o) => o.value && o.value !== 'p2' && !o.disabled),
      null,
      { timeout: 30000 },
    );
    await page.evaluate(() => {
      const s = document.querySelector('#projects');
      s.value = [...s.options].find((o) => o.value && o.value !== 'p2' && !o.disabled).value;
      s.dispatchEvent(new Event('change'));
    });
    await page.waitForSelector('#projbar:not([hidden])', { timeout: 15000 });
  } catch (e) {
    // Say what the page looked like, so that a red run names its cause instead of a click that timed out.
    const state = await page.evaluate(() => ({
      chosen: document.querySelector('#projects').value,
      options: [...document.querySelectorAll('#projects option')].map((o) => o.value),
      open: [...document.querySelectorAll('dialog[open]')].map((d) => d.id),
    }));
    state.unloaded = unloaded;
    throw new Error(`no project to choose, or its bar did not show: ${JSON.stringify(state)}`, { cause: e });
  }
  // The rules of a project nobody trusted are not read before its tab is opened. (The reading waits 0.8 s.)
  await page.waitForTimeout(2500);
  const quiet = await page.evaluate(() => document.querySelector('#proj-rules').hidden);
  console.log(`${quiet ? 'ok    ' : 'FAILED'} the rules of a project without trust are not read by themselves`);
  if (!quiet) failed.push('the rules of a project without trust were read by themselves');
  // Trusted the last time: the count of open rules comes by itself and stands in the picker's line too.
  await page.evaluate(() => {
    const s = document.querySelector('#projects');
    localStorage.setItem(`docmap-desktop.rules-trusted:${s.value}`, '1');
    s.dispatchEvent(new Event('change'));
  });
  const counted = await page
    .waitForFunction(
      () => {
        const s = document.querySelector('#projects');
        return !document.querySelector('#proj-rules').hidden && s.selectedOptions[0].textContent.includes('○');
      },
      null,
      { timeout: 15000 },
    )
    .then(() => true, () => false);
  console.log(`${counted ? 'ok    ' : 'FAILED'} the sidebar counts the open rules of a trusted project by itself`);
  if (!counted) failed.push('the count of open rules did not come by itself');
  await page.locator(".viewtabs [data-pane='rules']").click();
  await page.waitForSelector('[data-fk="run:run-0"]');
  await page.locator('[data-fk="run:run-0"]').click();
  await page.waitForSelector('[data-fk="runrow:D-02"]');
  await page.locator('[data-fk="runrow:D-02"]').click();
  await page.waitForSelector('[data-fk="decide:accept"]:not([disabled])');
  await page.locator('[data-fk="decide:waive"]').click();
  await page.waitForSelector('[data-fk="waive:reason"]');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await check(`${theme}: the decision of a proposal, with the waiver form`);
    // Where there is no room beside the list, the run lies over it.
    for (const [form, width] of [['medium', 900], ['narrow', 390]]) {
      await page.setViewportSize({ width, height: 760 });
      await page.waitForFunction(() => document.getElementById('view').inert && document.getElementById('rules-run').getAnimations().length === 0);
      await check(`${theme}, ${form}: a run over the list`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.waitForFunction(() => !document.getElementById('view').inert);
  }
  await page.locator('[data-fk="runrow:D-03"]').click();
  await page.waitForSelector('.rules-run-stale');
  await check('dark: an outdated proposal');
  await page.locator('[data-fk="runrow:D-02"]').click();
  await page.locator('[data-fk="decide:reject"]').click();
  await page.waitForSelector('.rules-run-decided');
  await check('dark: a decided proposal');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  await page.locator('#rules-run-back').click();

  // Behaviour, not only axe: a click beside a dialog closes it and one inside does not (src/lib/backdrop.js), and the
  // name at the top leads to the workspaces.
  const expectThat = (what, ok) => {
    console.log(`${ok ? 'ok    ' : 'FAILED'} ${what}`);
    if (!ok) failed.push(what);
  };

  // A run that works is said above the status bar, whatever is on screen, and Open leads to it from another place.
  const strip = page.locator('#running');
  expectThat('no strip while no run works', await strip.isHidden());
  await page.evaluate(() =>
    window.__TAURI__.core.invoke('agent_start', {
      args: { title: 'A run with a long title that does not fit in the line of the strip', notes: '', selection: 'D-02,D-03,L-02', model: 'claude-example' },
    }),
  );
  await strip.locator('.running-row').first().waitFor();
  for (const theme of ['light', 'dark']) {
    await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
    await check(`${theme}: the strip of the working runs`);
  }
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'light'));
  const box = await page.evaluate(() => {
    const at = (id) => document.getElementById(id).getBoundingClientRect();
    return { above: at('running').bottom <= at('status').top + 1, inside: at('status').bottom <= innerHeight + 1 };
  });
  expectThat('the strip is above the status bar and both are in the window', box.above && box.inside);
  expectThat(
    'a run of another workspace can be paused, not opened',
    (await strip.locator('.running-row').count()) === 2 && (await strip.locator('[data-fk^="running.open"]').count()) === 1,
  );
  await page.evaluate(() => {
    const s = document.querySelector('#projects');
    s.value = '';
    s.dispatchEvent(new Event('change'));
  });
  await page.waitForSelector('#projbar', { state: 'hidden' });
  expectThat('the strip stays when the project is left', await strip.isVisible());
  await strip.locator('[data-fk^="running.open"]').click();
  await page.locator('#rules-run-back').waitFor();
  const root = await page.evaluate(async () => {
    const id = document.querySelector('#projects').value;
    return (await window.__TAURI__.core.invoke('list_projects')).find((p) => p.id === id)?.root;
  });
  expectThat('Open selects the project of the run', root === 'E:/repos/docmap.nvim');
  if (await strip.isVisible()) await strip.locator('[data-fk^="running.pause"]').first().click();
  await strip.waitFor({ state: 'hidden' });
  expectThat('the strip goes when the last run stops', await strip.isHidden());
  await page.locator('#rules-run-back').click();
  // The app started a second time with a place to open (`open-request`): the window that is used goes to that project
  // and shows its map, although the Rules tab of another project was open and the workspaces lay over it.
  const other = await page.evaluate(() => {
    const s = document.querySelector('#projects');
    const other = [...s.options].map((o) => o.value).find((v) => v && v !== s.value);
    document.querySelector(".viewtabs [data-pane='rules']").click();
    document.getElementById('wsbox').showModal();
    window.__stubOpenRequest = { project: other, file: 'lua/a.lua', line: 1, end: null };
    for (const cb of window.__stubListeners['open-request'] ?? []) cb({ payload: null });
    return other;
  });
  const moved = await page
    .waitForFunction(
      (id) =>
        document.querySelector('#projects').value === id &&
        document.getElementById('rules').hidden &&
        !document.getElementById('wsbox').open,
      other,
      { timeout: 10000 },
    )
    .then(() => true, () => false);
  expectThat('a second start with a place opens it in this window', Boolean(other) && moved);
  const isOpen = (id) => page.evaluate((name) => document.getElementById(name).open, id);
  await page.evaluate(() => document.querySelectorAll('dialog[open]').forEach((d) => d.close()));
  await page.evaluate(() => document.getElementById('aboutbox').showModal());
  await page.locator('#aboutbox h2').click();
  expectThat('a click inside a dialog keeps it open', await isOpen('aboutbox'));
  await page.mouse.click(5, 5);
  expectThat('a click beside a dialog closes it', !(await isOpen('aboutbox')));
  await page.locator('#brand').click();
  await page.waitForTimeout(200);
  expectThat('the name opens the workspaces', await isOpen('wsbox'));
  await page.mouse.click(5, 5);
  expectThat('a click beside the workspaces closes them', !(await isOpen('wsbox')));

  if (unloaded.length > 0) {
    console.log(`FAILED files the page did not get: ${unloaded.join('; ')}`);
    failed.push(...unloaded.map((u) => `not loaded: ${u}`));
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
