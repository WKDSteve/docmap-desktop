import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_DOC_BYTES, specFileState, testState, testsLine } from '../../src/lib/test-state.js';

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

test('without an export the window says nothing', () => {
  assert.equal(testsLine(undefined), null);
});

test('only a document that was found and read can be anything but unknown', () => {
  for (const [status, why] of [
    ['missing', 'missing'],
    ['ambiguous', 'ambiguous'],
    ['unreadable', 'unreadable'],
    ['a status of a newer app', 'unreadable'],
  ]) {
    // a source beside such a status is not looked at
    const l = testsLine({ status, source: doc() });
    assert.equal(l.state, 'unknown', status);
    assert.equal(l.why, why);
  }
  assert.equal(testsLine({ status: 'ok', source: null }).state, 'unknown');
  assert.equal(testsLine({ status: 'ok', source: doc({ local_read: false }) }).why, 'notRead');
  assert.equal(testsLine({ status: 'ok', source: doc({ repo: { local: null } }) }).why, 'noResult');
});

test('the line carries the state, the red cases, the outdated files and the time', () => {
  const line = (over, more) => testsLine({ status: 'ok', source: doc({ repo: { local: local(over) }, ...more }) });
  const at = '2026-12-24T10:00:00Z';
  assert.deepEqual(line({}), { state: 'green', red: 0, changed: 0, at, why: null });
  assert.deepEqual(line({ verdict: 'red', stale: 51 }, { cases: [redCase], cases_red: 30 }), { state: 'red', red: 30, changed: 51, at, why: null });
  assert.deepEqual(line({ stale: 3 }), { state: 'partial', red: 0, changed: 3, at, why: null });
});
