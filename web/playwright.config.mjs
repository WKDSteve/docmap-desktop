// The single-file page of the web variant, opened from disk. No server: `pnpm build` makes the file first.
// The Chrome of the machine is used (`channel`). Firefox and WebKit are Playwright's own builds
// (`pnpm exec playwright install firefox webkit`); they run what those engines do differently: the folder input.

import { defineConfig } from '@playwright/test';
import { normalPriority } from './e2e/priority.mjs';

// Before the workers, and what they start: they inherit it.
normalPriority();

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.mjs/,
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  reporter: 'list',
  outputDir: './test-results',
  use: { trace: 'retain-on-failure', screenshot: 'off', video: 'off' },
  projects: [
    { name: 'chrome', use: { channel: 'chrome' } },
    { name: 'firefox', use: { browserName: 'firefox' }, testMatch: /(readonly|engines)\.spec\.mjs/ },
    { name: 'webkit', use: { browserName: 'webkit' }, testMatch: /(readonly|engines)\.spec\.mjs/ },
  ],
});
