import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RESTAGE, lockCommit, verdict } from './staged-engine.mjs';

const PIN = 'aba045d4223869f2b842fc514db0bce911a3d1ee';

test('lockCommit reads the pin of engine.lock and nothing from its comments', () => {
  const text = '# commit = 0000000 in a comment\nrepo = https://example.invalid\ncommit = ' + PIN + '\nschema = 6\n';
  assert.equal(lockCommit(text), PIN);
  assert.equal(lockCommit('schema = 6\n'), undefined);
});

test('an engine older than the pin is refused and the reason names the command that stages a current one', () => {
  const v = verdict({ pinned: PIN, built: '0123456789ab', ancestor: false });
  assert.equal(v.ok, false);
  assert.match(v.say, /older than engine\.lock/);
  assert.match(v.say, /0123456789ab/);
  assert.match(v.say, /aba045d42238/);
  assert.ok(v.say.includes(RESTAGE));
});

test('the pinned engine or a newer one passes without a word', () => {
  assert.deepEqual(verdict({ pinned: PIN, built: '810e092c9d21', ancestor: true }), { ok: true });
});

test('what cannot be decided warns and lets the fixture go on', () => {
  for (const facts of [
    { pinned: PIN, built: '810e092c9d21' },
    { pinned: PIN },
    { built: '810e092c9d21', ancestor: true },
  ]) {
    const v = verdict(facts);
    assert.equal(v.ok, true, JSON.stringify(facts));
    assert.ok(v.say, JSON.stringify(facts));
  }
});

test('a dirty build passes with a warning', () => {
  const v = verdict({ pinned: PIN, built: '810e092c9d21', dirty: true, ancestor: true });
  assert.equal(v.ok, true);
  assert.match(v.say, /dirty/);
});
