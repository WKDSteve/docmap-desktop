// A path from outside is checked twice: by `relativePath` (src/lib/open-at.js, and its Rust twin src-tauri/src/open_at.rs)
// when tasks-desktop opens the map at `file:lines`, and by the reader of code-ref/1 (appkit-web/code-ref, the port of
// appkit's tools/check-code-ref.py) when the same file stands in a task's `code-ref` block. Two readers of one rule must
// refuse the same paths: this holds the window's copy to the kit's module, on the shared cases, the paths of the
// reference tests and every combination of a set of awkward pieces.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { leavesRepo, problems } from 'appkit-web/code-ref';
import { relativePath } from '../../src/lib/open-at.js';

const { paths } = JSON.parse(readFileSync(new URL('../../TESTS/fixtures/open-at-cases.json', import.meta.url), 'utf8'));

/** Whether code-ref/1 accepts `file` (every other field of the document valid). */
function codeRefAccepts(file) {
  return problems(JSON.stringify({ schema: 'code-ref/1', repo: 'x', file, lines: [1, 1] })).length === 0;
}

function sameDecision(path) {
  const window = relativePath(path);
  assert.equal(window !== null, codeRefAccepts(path), `${JSON.stringify(path)}: relativePath ${JSON.stringify(window)}`);
  // Accepted means accepted as written: one spelling, nothing normalized.
  if (window !== null) assert.equal(window, path);
}

test('the paths of the reference tests are decided like appkit-web/code-ref', () => {
  const reference = ['/etc/passwd', 'C:\\x', 'a/../b', 'a:5', 'a//b', 'ui-kit/src/a b.css'];
  for (const path of reference) sameDecision(path);
  // The ones that leave the repository are refused for that reason by both.
  for (const path of ['/etc/passwd', 'C:\\x', 'a/../b']) assert.ok(leavesRepo(path), path);
  assert.equal(relativePath('ui-kit/src/a b.css'), 'ui-kit/src/a b.css');
  for (const path of ['/etc/passwd', 'C:\\x', 'a/../b', 'a:5', 'a//b']) assert.equal(relativePath(path), null, path);
});

test('the shared cases are decided like appkit-web/code-ref', () => {
  for (const c of paths) sameDecision(c.in);
});

test('every combination of awkward pieces is decided like appkit-web/code-ref', () => {
  const pieces = ['a', '..', '.', '', '~', '$HOME', '${HOME}', '$HOMEx', '%X%', 'C:', 'b c', ' /x', '\\', 'x\u0007', '=/x', '"..'];
  let n = 0;
  for (const p of pieces) {
    for (const q of pieces) {
      for (const sep of ['/', '\\', ' ']) {
        sameDecision(p + sep + q);
        n += 1;
      }
    }
  }
  assert.ok(n > 700, `expected the whole product, ran ${n}`);
});

test('the length limit is the same', () => {
  sameDecision('a'.repeat(300));
  sameDecision('a'.repeat(301));
  sameDecision('ä'.repeat(300));
  sameDecision(`${'a/'.repeat(149)}bc`);
});
