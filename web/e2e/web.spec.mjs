// The built file itself, opened from disk in Chrome: what a person does with it, and what the page must never do.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { idbWrites, spyOnIndexedDb } from 'appkit-web/e2e';
import { FILE, addProject, fakeFolders, filesOf, mapFrame, pageUrl, violations, watchPage } from './page.mjs';

const GIT = { '.git/HEAD': 'ref: refs/heads/main\n' };
const SAMPLE = { ...filesOf(), ...GIT };
const OTHER = {
  ...GIT,
  'README.md': '# other\n',
  'lua/other/init.lua': "---@module 'other'\n---@brief The other project, which needs the sample.\nlocal sample = require('sample')\nreturn { sample = sample }\n",
};

/** Open a menu of the bar and choose an item by its text. */
async function choose(page, menu, item) {
  await page.locator('#web-menubar').getByRole('menuitem', { name: menu, exact: true }).click();
  await page.locator('.web-menu').getByText(item, { exact: true }).click();
}

/** Add the folder `name` and wait until its map is in the frame. */
async function addAndWait(page, name, module) {
  await addProject(page, name);
  await page.locator('#pick-folder').click();
  await expect(mapFrame(page).locator('body')).toContainText(module, { timeout: 30_000 });
}

test('the file opens from disk without a request, starts its engine and says what it is', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  expect(page.url().startsWith('file:///')).toBe(true);
  await expect(page.locator('#web-menubar').getByRole('menuitem')).toHaveText(['File', 'Project', 'Options', 'Help']);
  await expect(page.locator('#web-strip')).toContainText('Web variant');
  await expect(page.locator('#web-strip')).toContainText('read only');
  // The engine answers: the panel of the window names it and its contract.
  await expect(page.locator('#engine-summary')).not.toBeEmpty({ timeout: 30_000 });
  await page.locator('#engine').locator('summary').click();
  await expect(page.locator('#engine-state')).toContainText('web+Lua5.4');
  // What is said about the difference is on the page, not behind a link.
  await page.locator('.web-strip-summary').click();
  await expect(page.locator('.web-strip-details')).toContainText('git history');
  await expect(page.locator('.web-strip-details')).toContainText('telemetry');
  await expect(page.locator('.web-strip-details')).toContainText('agent');
  // Nothing that needs a program is offered.
  await expect(page.locator('#nvim')).toBeHidden();
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the page has its icon: the SVG for the tab, the PNG for a page installed from the browser, both drawn', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  const icons = page.locator('head link[rel="icon"]');
  await expect(icons).toHaveCount(2);
  await expect(icons.nth(0)).toHaveAttribute('href', /^data:image\/svg\+xml,/);
  await expect(icons.nth(1)).toHaveAttribute('sizes', '192x192');
  await expect(icons.nth(1)).toHaveAttribute('href', /^data:image\/png;base64,/);
  // Both are pictures the browser draws under the policy of the page (img-src data:), not just text.
  const widths = await icons.evaluateAll((links) =>
    Promise.all(
      links.map(
        (l) =>
          new Promise((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img.naturalWidth);
            img.onerror = () => resolve(0);
            img.src = l.href;
          }),
      ),
    ),
  );
  // The SVG has a viewBox and no width, so the browser gives it its default; the PNG is 192 px.
  expect(widths[0]).toBeGreaterThan(0);
  expect(widths[1]).toBe(192);
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a folder is added, mapped in the page and shown; nothing leaves the page and only its own database is written', async ({ page }) => {
  const seen = await watchPage(page);
  await spyOnIndexedDb(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  const frame = mapFrame(page);
  await expect(frame.locator('body')).toContainText('1 modules');
  await expect(page.locator('#status')).toContainText(/sample/);
  await expect(page.locator('#projects')).toContainText('sample');
  // The map is a page of its own, made from a blob; its scripts ran (it draws its tabs).
  expect(await page.locator('#map').getAttribute('src')).toMatch(/^blob:/);
  await expect(frame.locator('body')).toContainText('Small string helpers');

  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
  const writes = await idbWrites(page);
  expect(writes.length).toBeGreaterThan(0);
  expect([...new Set(writes.map((w) => w.db))]).toEqual(['docmap-web']);
  // What is kept is the list of folders, never the content of one.
  for (const w of writes) expect(w.json).not.toContain('entry of the sample project');
});

test('a map made in the page draws a function with its calls, and the page says for which languages it can', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  const frame = mapFrame(page);
  await frame.getByRole('button', { name: 'Calls', exact: true }).click();
  await expect(frame.getByText('M.greet(name)').first()).toBeVisible();
  await expect(frame.getByText('M.trim(s)').first()).toBeVisible();
  // `greet` calls `util.trim` and `util.join`: two edges between functions, each with the line of the call.
  const calls = frame.locator('.hedge-call[data-from="lua/sample#M.greet"]');
  await expect(calls).toHaveCount(2);
  await expect(frame.locator('.hedge-call[data-to="lua/sample/util.lua#M.trim"] title')).toHaveText('call, line 16');
  // The strip names the languages, and the panel of the engine counts the same four (assembly needs no parser).
  await page.locator('.web-strip-summary').click();
  await expect(page.locator('.web-strip-details')).toContainText('(functions, calls, complexity) for Lua, JavaScript, TypeScript, and TSX');
  await expect(page.locator('#engine-summary')).toHaveText(/^5 of \d+ grammars$/);
  await page.locator('#engine').locator('summary').click();
  await expect(page.locator('#engine-state')).toContainText('lua, javascript, typescript, tsx');
  await expect(page.locator('#engine-grammars')).toBeHidden();
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('without its parser the page still maps the modules, and says what is missing', async ({ page }, info) => {
  // The page with a parser part that is no gzip: the engine starts all the same.
  const whole = readFileSync(FILE, 'utf8');
  const broken = whole.replace(/(<script id="parser"[^>]*>)[^<]*/, '$1AAAA');
  expect(broken.length).toBeLessThan(whole.length);
  const file = info.outputPath('docmap.html');
  writeFileSync(file, broken);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pathToFileURL(file).href);
  await expect(page.locator('#web-strip')).toContainText('The parser did not start for every language', { timeout: 30_000 });
  await addAndWait(page, 'sample', 'sample');
  await expect(mapFrame(page).locator('body')).toContainText('1 modules');
  await page.locator('.web-strip-summary').click();
  await expect(page.locator('.web-strip-details')).toContainText('has no facts per function');
});

test('a menu opened by a click closes with Escape, and stays inside a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  await page.goto(pageUrl());
  // The names of the menus come with the first labels; until then the bar shows their keys.
  const top = page.locator('.web-menu-top').nth(2);
  await expect(top).toHaveText('Options');
  await top.click();
  await expect(page.locator('.web-menu')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.web-menu')).toHaveCount(0);
});

test('the report of a run is the whole of what the engine printed', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await expect(page.locator('#run-report')).toBeVisible();
  await expect(page.locator('#run-report-body')).toContainText('wrote docs/map/index.html');
  await expect(page.locator('#run-report-body')).toContainText(/\d+ modules?, \d+ namespaces?, \d+ files?/);
});

test('checking the map says whether it is current, from the folder as it is now', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await choose(page, 'Project', 'Check exactly');
  await expect(page.locator('#status')).toContainText('exactly current', { timeout: 15_000 });
  expect(seen.errors).toEqual([]);
});

test('the map opens in a tab of its own, from the same blob, still without a request', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  const opening = page.waitForEvent('popup');
  await choose(page, 'File', 'Open map in browser');
  const tab = await opening;
  await tab.waitForLoadState('domcontentloaded');
  expect(tab.url()).toMatch(/^blob:/);
  await expect(tab.locator('body')).toContainText('The entry of the sample project');
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('the theme of the window is the theme of the map, light and dark', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  for (const [item, theme] of [['Dark', 'dark'], ['Light', 'light']]) {
    await choose(page, 'Options', item);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(mapFrame(page).locator('html')).toHaveAttribute('data-theme', theme, { timeout: 15_000 });
    await expect(mapFrame(page).locator('body')).toContainText('sample');
    await page.screenshot({ path: `test-results/web-${theme}.png` });
    const axe = await new AxeBuilder({ page }).include('#web-top').analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  }
  // The check mark follows.
  await page.locator('#web-menubar').getByRole('menuitem', { name: 'Options', exact: true }).click();
  await expect(page.locator('.web-menu').getByRole('menuitemcheckbox', { name: 'Light', exact: true })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.web-menu').getByRole('menuitemcheckbox', { name: 'Dark', exact: true })).toHaveAttribute('aria-checked', 'false');
  await page.locator('#web-menubar').getByRole('menuitem', { name: 'Options', exact: true }).click();
  // The views have no menu here: their tabs stand below the bar.
  await page.getByRole('tab', { name: 'Files', exact: true }).click();
  await expect(page.locator('#files')).toBeVisible();
  await page.getByRole('tab', { name: 'Map', exact: true }).click();
  await expect(page.locator('#files')).toBeHidden();
  // Both items lead to the one window of the settings, each to its group.
  await choose(page, 'Project', 'Project settings…');
  await expect(page.locator('#scope-source')).toBeVisible();
  await page.locator('#tab-prefs-app').click();
  await expect(page.locator('#theme')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#prefsbox')).toBeHidden();
});

test('the menu speaks the language of the window, and says what is not part of this variant', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await choose(page, 'Options', 'Deutsch');
  await expect(page.locator('#web-menubar').getByRole('menuitem')).toHaveText(['Datei', 'Projekt', 'Optionen', 'Hilfe']);
  await expect(page.locator('#web-strip')).toContainText('Web-Variante');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(mapFrame(page).locator('html')).toHaveAttribute('lang', 'de', { timeout: 15_000 });
  await page.locator('#web-menubar').getByRole('menuitem', { name: 'Hilfe', exact: true }).click();
  const items = page.locator('.web-menu').getByRole('menuitem');
  const off = items.filter({ hasText: /Feedback|Rückmeldung|Problem/ }).first();
  await expect(off).toBeDisabled();
  await expect(off).toHaveAttribute('title', 'Nicht Teil der Web-Variante');
  // The keyboard works the open menu, Escape closes it and goes back to the bar.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Escape');
  await expect(page.locator('.web-menu')).toHaveCount(0);
  await expect(page.locator('#web-menubar').getByRole('menuitem', { name: 'Hilfe', exact: true })).toBeFocused();
});

test('several projects: each has its map, switching is a click, and the overview knows who needs whom', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE, other: OTHER });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await addAndWait(page, 'other', 'other project');
  await expect(page.locator('#projects option')).toHaveCount(3);
  await page.locator('#projects').selectOption({ label: 'sample' });
  await expect(mapFrame(page).locator('body')).toContainText('entry of the sample project');
  await page.locator('#projects').selectOption({ label: 'other' });
  await expect(mapFrame(page).locator('body')).toContainText('other project');
  // With nothing selected the window lists the workspace, and the edge between the two maps.
  await page.locator('#projects').selectOption({ index: 0 });
  await expect(page.locator('#overview')).toBeVisible();
  await expect(page.locator('#ov-list')).toContainText('sample');
  await expect(page.locator('#ov-list')).toContainText('other');
  await expect(page.locator('#ov-deps')).toBeVisible();
  await page.locator('#ov-deps summary').click();
  await expect(page.locator('#ov-deps-list')).toContainText('sample');
  await expect(page.locator('#ov-deps-list')).toContainText('used by one project');
});

test('after a reload the projects are there; a folder the browser asks about again waits for one click', async ({ page }) => {
  const seen = await watchPage(page);
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');

  await page.reload();
  await expect(page.locator('#projects')).toContainText('sample');
  // The folder may still be read (the permission holds through a reload): it is read again, the map is not kept.
  await page.locator('#projects').selectOption({ label: 'sample' });
  await expect(page.locator('#placeholder')).toBeVisible();
  await expect(page.locator('#web-allow')).toHaveCount(0);

  // The browser was restarted: the permission is asked again.
  await page.evaluate(() => window.__disk.permission('sample', 'prompt'));
  await page.reload();
  await expect(page.locator('#web-allow')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.web-strip-access')).toContainText('1 folder waits for your permission');
  expect(await page.evaluate(() => window.__disk.asked)).toBe(0);
  await page.locator('#web-allow').click();
  await expect(page.locator('#web-allow')).toHaveCount(0);
  expect(await page.evaluate(() => window.__disk.asked)).toBe(1);
  await page.locator('#projects').selectOption({ label: 'sample' });
  await page.locator('#gen').click();
  await expect(mapFrame(page).locator('body')).toContainText('sample', { timeout: 30_000 });
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('a file changed by another program marks the map as stale without reloading it; generating again shows the change', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await expect(page.locator('#proj-stale')).toBeHidden();
  // The reader is somewhere in the map when the file is saved: the frame must keep its page (not load it again).
  await mapFrame(page).locator('body').evaluate((body) => body.setAttribute('data-reader-was-here', '1'));
  await page.evaluate(() => {
    // An editor saves a new module; the fake disk's clock runs ahead of the real one, so it is newer than the map.
    window.__disk.write('sample', 'lua/sample/later.lua', "---@module 'sample.later'\n---@brief Written after the map.\nreturn {}\n");
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.locator('#proj-stale')).toBeVisible({ timeout: 15_000 });
  await expect(mapFrame(page).locator('body')).toHaveAttribute('data-reader-was-here', '1');
  // The map shown is still the one generated before: it does not know the new module.
  await expect(mapFrame(page).locator('body')).not.toContainText('Written after the map');
  // Generating again reads the folder as it is now: the new module is in the map. (The mark stays in this test,
  // whose fake disk dates the file a minute into the future.)
  await page.locator('#gen').click();
  await expect(mapFrame(page).locator('body')).toContainText('Written after the map', { timeout: 30_000 });
});

test('the files of a project are browsed and searched from what was read', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await page.locator('[data-pane="files"]').click();
  await expect(page.locator('#files')).toContainText('README.md');
  await expect(page.locator('#files')).toContainText('lua');
  await expect(page.locator('#files')).not.toContainText('.git');
  // Statistics need the line counter of the app: the pane is not offered.
  await expect(page.locator('[data-pane="stats"]')).toBeHidden();
});

test('a map that lies in the folder is shown as it is, without generating', async ({ page }) => {
  const committed = '<!DOCTYPE html><html><head><title>committed</title></head><body><h1>the committed map</h1></body></html>';
  const map = JSON.stringify({ meta: { schema: 6, title: 'sample', counts: { module: 7, file: 9, namespace: 2 } }, nodes: [] });
  await fakeFolders(page, { sample: { ...SAMPLE, 'docs/map/index.html': committed, 'docs/map/module_map.json': map } });
  await page.goto(pageUrl());
  await addProject(page, 'sample');
  await page.locator('#pick-folder').click();
  await expect(mapFrame(page).locator('h1')).toHaveText('the committed map', { timeout: 30_000 });
  // The window knows there is a map (it does not offer "no map yet"), and nothing was generated.
  await expect(page.locator('#proj-counts')).toBeHidden();
  await expect(page.locator('#run-report')).toBeHidden();
});

// "Open in DocMap" from another program: the address of the page is the request. It names a project the page already
// knows and a file in it; the map opens at the node, and the node is kept when the window reloads the frame.
test('the address opens the map at the function that holds the line, and keeps it when the theme reloads the frame', async ({ page }) => {
  const seen = await watchPage(page);
  const committed = '<!DOCTYPE html><html><head><title>committed</title></head><body><h1>the committed map</h1></body></html>';
  const map = JSON.stringify({
    meta: { schema: 6, title: 'sample', counts: { module: 1, file: 1, namespace: 0 } },
    nodes: [{ id: 'lua/sample', source: 'lua/sample/init.lua', functions: [{ name: 'greet', line: 14, line_end: 17 }, { name: 'count', line: 22, line_end: 24 }] }],
  });
  await fakeFolders(page, { sample: { ...SAMPLE, 'docs/map/index.html': committed, 'docs/map/module_map.json': map } });
  await page.goto(pageUrl());
  await addProject(page, 'sample');
  await page.locator('#pick-folder').click();
  await expect(mapFrame(page).locator('h1')).toHaveText('the committed map', { timeout: 30_000 });

  await page.goto(`${pageUrl()}#repo=sample&at=lua/sample/init.lua:15`);
  await page.reload();
  await expect(page.locator('#map')).toHaveAttribute('src', /^blob:.*#tab=tree&id=lua%2Fsample&fn=lua%2Fsample%23greet&lang=en$/, { timeout: 30_000 });
  // The request was taken: the address is clean again, and a reload does not open it a second time.
  expect(new URL(page.url()).hash).toBe('');

  await choose(page, 'Options', 'Dark');
  await expect(page.locator('#map')).toHaveAttribute('src', /^blob:.*#tab=tree&id=lua%2Fsample&fn=lua%2Fsample%23greet&lang=en$/);
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('a request that leaves the repository or names no known project says so and opens nothing', async ({ page }) => {
  await fakeFolders(page, { sample: SAMPLE });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  await page.goto(`${pageUrl()}#repo=sample&at=..%2F..%2Fetc%2Fpasswd:3`);
  await page.reload();
  await expect(page.locator('#status')).toContainText('not a path inside a repository', { timeout: 30_000 });
  await expect(page.locator('#map')).not.toHaveAttribute('src', /id=/);
  await page.goto(`${pageUrl()}#repo=elsewhere&at=a.lua:3`);
  await page.reload();
  await expect(page.locator('#status')).toContainText('is not a project of this app', { timeout: 30_000 });
  // A project without a map opens, and the status line says what is missing instead of that the file is unknown.
  await page.goto(`${pageUrl()}#repo=sample&at=lua/sample/init.lua:15`);
  await page.reload();
  await expect(page.locator('#status')).toContainText('has no readable map yet', { timeout: 30_000 });
});

test('the map in its blob frame keeps to Trusted Types in every tab, and a doc comment with markup stays text', async ({ page }) => {
  // The page requires Trusted Types (its meta CSP), and the frame of the map is a blob page that inherits the policy:
  // nothing of the map may assign a string to a sink. A doc comment that holds a script and an image with a handler is
  // shown as the words it is, and runs nothing.
  const hostile = '<script>window.__pwned = 1</script> <img src=x onerror="window.__pwned = 2">';
  const seen = await watchPage(page);
  await fakeFolders(page, {
    sample: { ...SAMPLE, 'lua/sample/odd.lua': `---@module 'sample.odd'\n---@brief Odd words: ${hostile}\nreturn {}\n` },
  });
  await page.goto(pageUrl());
  await addAndWait(page, 'sample', 'sample');
  const frame = mapFrame(page);
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  expect(csp).toContain("require-trusted-types-for 'script'");

  // Every tab of the map, one after the other.
  const tabs = frame.locator('.tab-btn');
  const count = await tabs.count();
  expect(count).toBeGreaterThan(3);
  for (let i = 0; i < count; i += 1) {
    if (!(await tabs.nth(i).isVisible())) continue;
    await tabs.nth(i).click();
  }
  // The doc comment is in the map as its words.
  await frame.locator('.tab-btn').first().click();
  await expect(frame.locator('body')).toContainText('Odd words', { timeout: 10_000 });
  await expect(frame.locator('body')).toContainText('onerror');
  expect(await frame.locator('body').evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await frame.locator('body').evaluate(() => window.__violations)).toEqual([]);
  expect(await violations(page)).toEqual([]);
  expect(seen.errors).toEqual([]);
});
