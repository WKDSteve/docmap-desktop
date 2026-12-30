// What each engine offers of the browser APIs the page needs, asked while the page itself (opened from disk) is
// there: the table of browsers in docs/WEB.md stands on this test.

import { expect, test } from '@playwright/test';
import { pageUrl, violations, watchPage } from './page.mjs';

test('the page starts its engine in this browser, with the way in to a folder that browser has', async ({ page, browserName }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  // The engine answers: a worker made from a blob, WebAssembly and the unpacking of the parts all work.
  await expect(page.locator('#engine-summary')).not.toBeEmpty({ timeout: 30_000 });
  // The parser too: a second WebAssembly module, and the grammars it links in at run time.
  await expect(page.locator('.web-strip-details')).toContainText('for Lua, JavaScript, TypeScript, and TSX', { timeout: 30_000 });
  const apis = await page.evaluate(() => ({
    picker: typeof window.showDirectoryPicker === 'function',
    input: 'webkitdirectory' in document.createElement('input'),
    indexedDb: typeof indexedDB === 'object' && indexedDB !== null,
  }));
  // The picker is Chromium's alone; the folder input is what the others get (readonly.spec.mjs).
  expect(apis).toEqual({ picker: browserName === 'chromium', input: true, indexedDb: true });
  await expect(page.locator('.web-strip-input')).toHaveCount(browserName === 'chromium' ? 0 : 1);
  expect(seen.requests).toEqual([]);
  expect(seen.errors).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
