// The single-file page in a browser without `showDirectoryPicker` (Firefox, Safari): the folder comes through an
// `<input webkitdirectory>`, is read once and kept nowhere. It runs in Firefox and WebKit as they are (no picker
// there) and in Chrome with the picker taken away.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { idbWrites, spyOnIndexedDb } from 'appkit-web/e2e';
import { filesOf, mapFrame, pageUrl, violations, watchPage } from './page.mjs';

/** The sample project as a checkout on the disk: the input takes a real folder. */
function folderOnDisk(testInfo, files = {}) {
  const root = testInfo.outputPath('sample');
  for (const [path, text] of Object.entries({ ...filesOf(), '.git/HEAD': 'ref: refs/heads/main\n', ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Choose `dir` in the Add dialog of the window. */
async function chooseFolder(page, dir) {
  await page.locator('#add').click();
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#pick-folder').click();
  await (await chooser).setFiles(dir);
}

test.beforeEach(async ({ page, browserName }) => {
  if (browserName === 'chromium') {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'showDirectoryPicker', { value: undefined, configurable: true });
    });
  }
});

test('a folder is read through the input, mapped and shown; nothing is stored and nothing leaves the page', async ({ page }, testInfo) => {
  const seen = await watchPage(page);
  await spyOnIndexedDb(page);
  await page.goto(pageUrl());
  await expect(page.locator('.web-strip-input')).toContainText('no folder picker');
  await chooseFolder(page, folderOnDisk(testInfo));
  await expect(mapFrame(page).locator('body')).toContainText('1 modules', { timeout: 30_000 });
  // The parser works in this browser as well: the map knows its functions.
  await mapFrame(page).getByText('Index', { exact: true }).click();
  await expect(mapFrame(page).locator('body')).toContainText('M.greet(name)');
  await expect(page.locator('#projects')).toContainText('sample');
  expect(await idbWrites(page)).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);

  // Nothing was kept: the list is empty again in the page loaded anew. Loaded by its address: `reload()` of a page
  // from disk did not report `load` within a minute in Firefox now and then, when every core was taken.
  await page.goto(pageUrl());
  await expect(page.locator('.web-strip-input')).toBeVisible();
  await expect(page.locator('#projects')).not.toContainText('sample');
});

test('the Add button stays where it was first drawn while the page starts', async ({ page }) => {
  // A click lands where the button was when it was aimed: a button that moves after its first frame loses it.
  await page.addInitScript(() => {
    const places = new Set();
    Object.assign(window, { addPlaces: places });
    const look = () => {
      const box = document.getElementById('add')?.getBoundingClientRect();
      if (box?.height) places.add(`${Math.round(box.x)},${Math.round(box.y)}`);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto(pageUrl());
  // The engine has answered: the page knows that there is no project and has put the list away.
  await expect(page.locator('#projects')).toHaveAttribute('hidden', '', { timeout: 30_000 });
  await expect(page.locator('#empty')).toBeVisible();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect(await page.evaluate(() => [...window.addPlaces])).toHaveLength(1);
});

test('the same folder chosen again brings in what changed on the disk', async ({ page }, testInfo) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  const dir = folderOnDisk(testInfo);
  await chooseFolder(page, dir);
  await expect(mapFrame(page).locator('body')).toContainText('1 modules', { timeout: 30_000 });

  folderOnDisk(testInfo, { 'lua/sample/added.lua': "---@module 'sample.added'\n---@brief Added later.\nreturn {}\n" });
  await chooseFolder(page, dir);
  // The same project, not a second one (the first option of the list is the overview).
  await expect(page.locator('#projects option')).toHaveCount(2);
  await page.locator('#gen').click();
  await expect(page.locator('#run-report-body')).toContainText('wrote docs/map/index.html', { timeout: 30_000 });
  await expect(mapFrame(page).locator('body')).toContainText('Added later', { timeout: 30_000 });
  expect(seen.errors).toEqual([]);
});
