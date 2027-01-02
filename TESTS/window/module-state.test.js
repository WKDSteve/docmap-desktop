import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_ANSWER_CHARS, MAX_SPECS, moduleLine, moduleMark, moduleRow, moduleStates, specEntries } from '../../src/lib/module-state.js';
import { fileIndex } from '../../src/lib/test-files.js';
import { testState } from '../../src/lib/test-state.js';

// the example of docmap.nvim docs/hosting.md (`testing/state`), at the commit engine.lock pins
const example = () => ({
  version: 1,
  available: true,
  result: { ts: '2026-12-25T12:00:00Z', verdict: 'red', partial: false, stale: 1, commit: '0123abc', local_read: true, per_spec: true },
  totals: { modules: 6, with_specs: 3, indirect_only: 1, without_specs: 2 },
  nodes: {
    'lua/p/b.lua': { source: 'lua/p/b.lua', state: 'green', spec_count: 1, indirect_count: 0, specs: [{ file: 'TESTS/b_spec.lua', state: 'green' }] },
  },
  notes: [],
});

const read = (over = {}, options) => moduleStates(JSON.stringify({ ...example(), ...over }), options);
const one = (node) => read({ nodes: { x: { source: 'lua/x.lua', spec_count: 0, indirect_count: 0, specs: [], ...node } } }).rows.get('lua/x.lua');
const spec = (state, n = 0) => ({ file: `TESTS/s${n}_spec.lua`, state });

test('the example of the engine reads', () => {
  const s = read();
  assert.equal(s.ok, true);
  assert.equal(moduleRow(s, 'lua/p/b.lua', false).kind, 'green');
  assert.deepEqual(s.summary, { modules: 6, reached: 4, at: '2026-12-25T12:00:00Z', perSpec: true, localRead: true });
});

test('red n of m, unknown, only indirect and no spec', () => {
  const red = one({ state: 'red', spec_count: 3, specs: [spec('red', 1), spec('unknown', 2), spec('green', 3)] });
  assert.deepEqual([red.kind, red.red, red.total, red.redCut], ['red', 1, 3, false]);
  assert.equal(one({ state: 'unknown', spec_count: 2, specs: [spec('unknown')] }).kind, 'unknown');
  assert.equal(one({ state: 'unknown', indirect_count: 2 }).kind, 'indirect');
  assert.equal(one({ state: 'unknown' }).kind, 'none');
});

test('nothing but the engine makes a module green, and never one without a spec', () => {
  assert.equal(one({ state: 'green' }).kind, 'none');
  assert.equal(one({ state: 'passed', spec_count: 1, specs: [spec('green')] }).kind, 'unknown');
  assert.equal(one({ state: 'green', spec_count: 2, specs: [spec('red')] }).kind, 'red');
  assert.equal(one({ state: 'unknown', spec_count: 1, specs: [spec('yes')] }).specs[0].state, 'unknown');
});

test('a list cut at its limit says so', () => {
  const specs = Array.from({ length: MAX_SPECS + 5 }, (_, i) => spec('red', i));
  const row = one({ state: 'red', spec_count: 70, specs });
  assert.deepEqual([row.specs.length, row.red, row.total, row.more, row.redCut], [MAX_SPECS, MAX_SPECS, 70, 20, true]);
});

test('an init.lua stands for its folder, and no other folder is summed up', () => {
  const s = read({ nodes: { 'lua/p': { source: 'lua/p/init.lua', state: 'unknown', spec_count: 1, specs: [spec('unknown')] } } });
  assert.equal(moduleRow(s, 'lua/p', true).total, 1);
  assert.equal(moduleRow(s, 'lua', true), null);
  assert.equal(moduleRow(s, 'lua\\p\\init.lua', false).total, 1);
});

test('a path that leaves the project is no key, and a spec there is not offered', () => {
  const s = read({ nodes: { a: { source: '../out.lua' }, b: { source: 'C:/x.lua' }, c: {}, d: null } });
  assert.equal(s.rows.size, 0);
  assert.equal(s.astray, 4);
  const row = one({ state: 'unknown', specs: [{ file: '../../x_spec.lua', state: 'green' }] });
  assert.deepEqual(row.specs, []);
  assert.equal(row.kind, 'none');
});

test('where the file system has no case, the tree finds the module', () => {
  const s = read({ nodes: { x: { source: 'Lua/X.lua' } } }, { caseless: true });
  assert.notEqual(moduleRow(s, 'lua/x.lua', false), null);
  assert.equal(moduleRow(read({ nodes: { x: { source: 'Lua/X.lua' } } }), 'lua/x.lua', false), null);
});

test('what cannot be used shows nothing and throws nothing', () => {
  assert.equal(moduleStates('').reason, 'missing');
  assert.equal(moduleStates(null).reason, 'missing');
  assert.equal(moduleStates('{').reason, 'not-json');
  assert.equal(moduleStates('null').reason, 'other-version');
  assert.equal(read({ version: 2 }).reason, 'other-version');
  assert.equal(moduleStates(' '.repeat(MAX_ANSWER_CHARS + 1)).reason, 'too-large');
  const off = read({ available: false, reason: 'no map' });
  assert.deepEqual([off.reason, off.detail], ['unavailable', 'no map']);
  assert.equal(moduleRow(off, 'lua/p/b.lua', false), null);
});

test('totals that cannot be true and absent fields are unknown, not zero', () => {
  assert.equal(read({ totals: { modules: 2, with_specs: 3, indirect_only: 0 } }).summary.reached, null);
  const s = read({ totals: undefined, result: undefined, nodes: [] });
  assert.deepEqual(s.summary, { modules: null, reached: null, at: null, perSpec: false, localRead: true });
  assert.equal(s.rows.size, 0);
});

test('a note loses its control characters', () => {
  assert.deepEqual(read({ notes: ['a\u001b[31mred\u001b[0m', 7, ''] }).notes, ['ared']);
});

test('a row says its kind with a sign and the numbers that belong to it', () => {
  const mark = (node) => moduleMark(one(node));
  assert.deepEqual(mark({ state: 'red', spec_count: 3, specs: [spec('red', 1), spec('green', 2)] }), {
    kind: 'red',
    sign: '\u2715',
    say: 'red',
    count: 1,
    total: 3,
  });
  assert.equal(mark({ state: 'unknown', indirect_count: 4 }).count, 4);
  assert.deepEqual([mark({ state: 'unknown', spec_count: 2 }).say, mark({ state: 'unknown', spec_count: 2 }).count], ['unknown', 2]);
  const cut = mark({ state: 'red', spec_count: 70, specs: Array.from({ length: MAX_SPECS }, (_, i) => spec('red', i)) });
  assert.equal(cut.say, 'redAtLeast');
  assert.equal(moduleMark(null), null);
});

test('a spec that ran before a source changed makes the module outdated, never current', () => {
  const old = (state) => ({ ...spec(state), outdated: true });
  const unknown = moduleMark(one({ state: 'unknown', spec_count: 2, specs: [old('unknown'), spec('green', 1)] }));
  assert.deepEqual([unknown.say, unknown.sign, unknown.count], ['outdated', '\u25f7', 2]);
  const red = moduleMark(one({ state: 'red', spec_count: 1, specs: [old('red')] }));
  assert.deepEqual([red.kind, red.say, red.sign], ['red', 'lastRed', '\u25f7']);
  assert.equal(moduleMark(one({ state: 'unknown', spec_count: 1, specs: [spec('unknown')] })).say, 'unknown');
  // a current red one stays current red, whatever else is outdated
  assert.equal(moduleMark(one({ state: 'red', spec_count: 2, specs: [spec('red'), { ...old('unknown'), file: 'TESTS/s1_spec.lua' }] })).say, 'red');
});

test('a module unfolds its specs, each with the red cases the export lists for it', () => {
  const index = fileIndex(testState(JSON.stringify({
    schema: 'testing-export/1', kind: 'repo', local_read: true,
    repo: { local: { verdict: 'red', partial: false, stale: 0, ts: null, commit: null } },
    cases: [{ id: 'TESTS/s0_spec.lua::a', file: 'TESTS/s0_spec.lua', line: 4, status: 'timeout', name: 'a', duration_ms: 9, message: 'slow' }],
    cases_red: 1,
  })), false);
  const row = one({ state: 'red', spec_count: 2, specs: [spec('red', 0), spec('green', 1)] });
  const [first, second] = specEntries(row, index);
  assert.deepEqual([first.file, first.state, first.outdated], ['TESTS/s0_spec.lua', 'red', false]);
  assert.deepEqual(first.cases.shown.map((c) => [c.name, c.status, c.ms, c.line, c.message.short]), [['a', 'timeout', 9, 4, 'slow']]);
  assert.deepEqual(second.cases, { shown: [], more: 0 });
  assert.deepEqual(specEntries(row, null)[0].cases, { shown: [], more: 0 });
  assert.deepEqual(specEntries(null, index), []);
});

test('the line above the tree', () => {
  const says = (reply, states) => moduleLine(reply, states).map((p) => p.say ?? p.text);
  const ok = { status: 'ok' };
  assert.deepEqual(says(ok, read()), ['summary']);
  assert.deepEqual(moduleLine(ok, read())[0], { say: 'summary', reached: 4, modules: 6, at: '2026-12-25T12:00:00Z' });
  assert.deepEqual(says(ok, read({ result: undefined })), ['summary', 'noGreen']);
  assert.deepEqual(says(ok, read({ available: false, reason: 'no map' })), ['unmeasured', 'no map']);
  assert.deepEqual(says({ status: 'failed' }, null), ['unmeasured']);
  assert.deepEqual(says({ status: 'not_available' }, null), []);
  assert.deepEqual(says({ status: 'no_export' }, null), []);
  assert.deepEqual(says(ok, moduleStates('{')), []);
  assert.deepEqual(says(undefined, undefined), []);
});
