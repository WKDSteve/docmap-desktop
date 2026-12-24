// The engine in the VM writes what the engine binary of the same commit wrote: held to the hashes of engine-golden.json
// (web/engine-golden.mjs says how that file is made). No binary and no network, so red here is a change in this
// repository: the host of the page, the bundle, the pin, or a golden file that was not written again.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { GOLDEN, MAP_FILES, digest, goldenOf, pageOutput } from '../engine-golden.mjs';
import { readLock } from '../engine-bundle.mjs';
import { fixtureFiles, newEngine } from './helpers.mjs';

const golden = JSON.parse(readFileSync(GOLDEN, 'utf8'));

test('the golden file belongs to the commit of engine.lock', () => {
  assert.equal(golden.commit, readLock().commit, 'engine.lock moved: write the file again, see web/engine-golden.mjs');
  assert.deepEqual(Object.keys(golden.files), MAP_FILES);
  assert.ok(Object.keys(golden.answers).length > 0, 'at least one route is compared');
});

test('the engine in the VM writes what the binary of the pinned commit wrote', async () => {
  const engine = await newEngine();
  try {
    const routes = Object.keys(golden.answers);
    const { files, answers } = digest(pageOutput(engine, fixtureFiles(), routes), routes);
    assert.deepEqual({ files, answers }, { files: golden.files, answers: golden.answers }, 'compare whole texts with test/sidecar-compare.test.mjs');
  } finally {
    engine.close();
  }
});

test('a binary of another commit writes no golden file', { skip: process.env.DOCMAP_WEB_SIDECAR ? false : 'DOCMAP_WEB_SIDECAR is not set' }, () => {
  assert.throws(() => goldenOf(process.env.DOCMAP_WEB_SIDECAR, { commit: '0'.repeat(40) }), /was built from/);
});

test('a changed byte or answer changes the hashes', () => {
  const files = { 'overview.md': Buffer.from('a') };
  const of = (answer) => digest({ files, answers: { r: answer } }).answers.r;
  assert.notEqual(digest({ files, answers: {} }).files['overview.md'], digest({ files: { 'overview.md': Buffer.from('b') }, answers: {} }).files['overview.md']);
  assert.equal(of({ a: 1, b: [{ d: 2, c: 3 }] }), of({ b: [{ c: 3, d: 2 }], a: 1 }), 'the order of keys says nothing');
  assert.notEqual(of({ a: [1, 2] }), of({ a: [2, 1] }));
  assert.equal(of({ available: false, reason: 'no git here' }), of({ available: false, reason: 'no process' }));
  assert.notEqual(of({ available: false }), of({ available: true }));
  assert.equal(digest({ files, answers: {} }, ['r']).answers.r, 'no answer');
});
