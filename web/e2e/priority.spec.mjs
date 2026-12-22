import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
import { PRIORITY_NORMAL } from './priority.mjs';

// What a test starts (Chrome) runs at normal priority or higher under Windows, even when the run was started
// lower (e2e/priority.mjs): a BelowNormal process gets no CPU on a loaded machine and any wait can fail.

test('what a test starts does not run below normal priority under Windows', () => {
  test.skip(process.platform !== 'win32', 'the priority is raised under Windows only');
  // Written as text: `node -p` colours a number when Playwright sets FORCE_COLOR.
  const print = 'process.stdout.write(String(require("node:os").getPriority(0)))';
  const child = execFileSync(process.execPath, ['-e', print], { encoding: 'utf8' });
  expect(child).toMatch(/^-?\d+$/);
  // Higher numbers are lower priorities (BelowNormal 10, Idle 19).
  expect(Number(child)).toBeLessThanOrEqual(PRIORITY_NORMAL);
});
