import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_DOC_BYTES, repoFiles, specFileState, testState } from './test-state.js';

const local = (over = {}) => ({ verdict: 'green', partial: false, stale: 0, ts: '2026-12-24T10:00:00Z', commit: null, ...over });
const doc = (over = {}) =>
  JSON.stringify({ schema: 'testing-export/1', kind: 'repo', local_read: true, repo: { local: local() }, cases: [], cases_red: 0, ...over });
const redCase = { id: 'TESTS/a_spec.lua::x', file: 'TESTS/a_spec.lua', line: 3, status: 'fail', message: 'no' };

test('a whole, current green result is green, and so is every spec file', () => {
  const s = testState(doc());
  assert.equal(s.state, 'green');
  assert.equal(specFileState(s, 'TESTS/a_spec.lua'), 'green');
});

test('partial or outdated is never green', () => {
  for (const over of [{ partial: true }, { stale: 2 }, { stale: undefined }, { verdict: 'green-partial' }]) {
    const s = testState(doc({ repo: { local: local(over) } }));
    assert.equal(s.state, 'partial', JSON.stringify(over));
    assert.equal(specFileState(s, 'TESTS/a_spec.lua'), 'unknown');
  }
});

test('a red case makes the project and its file red', () => {
  const s = testState(doc({ repo: { local: local({ verdict: 'red' }) }, cases: [redCase], cases_red: 1 }));
  assert.equal(s.state, 'red');
  assert.equal(s.red[0].line, 3);
  assert.equal(specFileState(s, 'TESTS/a_spec.lua'), 'red');
});

test('a cut red list says nothing about the other files', () => {
  const s = testState(doc({ repo: { local: local({ verdict: 'red' }) }, cases: [redCase], cases_red: 30 }));
  assert.equal(specFileState(s, 'TESTS/b_spec.lua'), 'unknown');
});

test('what cannot be read is unknown, with the reason', () => {
  for (const [source, reason] of [
    ['', 'missing'],
    ['{', 'not-json'],
    [' '.repeat(MAX_DOC_BYTES + 1), 'too-large'],
    [doc({ schema: 'testing-export/2' }), 'other-schema'],
    [doc({ local_read: false }), 'not-read'],
    [doc({ repo: { local: null } }), 'no-result'],
    ['null', 'other-schema'],
  ]) {
    const s = testState(source);
    assert.equal(s.state, 'unknown', reason);
    assert.equal(s.reason, reason);
    assert.equal(specFileState(s, 'TESTS/a_spec.lua'), 'unknown');
  }
});

test('the manifest gives the documents of a folder name, and only those', () => {
  const manifest = JSON.stringify({
    schema: 'testing-export/1',
    kind: 'manifest',
    files: [
      { path: 'fleet.json' },
      { path: 'repos/lib.nvim-0123456789ab.json' },
      { path: 'repos/libXnvim-0123456789ab.json' },
      { path: 'repos/lib.nvim-extra-0123456789ab.json' },
      { path: '../repos/lib.nvim-0123456789ab.json' },
    ],
  });
  assert.deepEqual(repoFiles(manifest, 'lib.nvim'), ['repos/lib.nvim-0123456789ab.json']);
  assert.deepEqual(repoFiles('nonsense', 'lib.nvim'), []);
});
