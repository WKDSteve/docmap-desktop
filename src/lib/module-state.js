// What the engine says about the tests of each module: the answer of `testing/state` (docmap.nvim docs/hosting.md, a
// route a host finds in `--capabilities`; version 1). The app only reads it; nothing is run and nothing is written.
//
// The answer is untrusted: types and sizes are checked, an unknown state reads as unknown and never as green, and a
// path out of the answer is only ever a key of a Map (no `..`, no drive) or a text.

import { casesOf, cleanMessage, pathKey } from './test-files.js';

/** Largest answer read, in characters. */
export const MAX_ANSWER_CHARS = 8 * 1024 * 1024;

/** Specs of one module that are shown; the engine lists no more either. */
export const MAX_SPECS = 50;

/** Notes of the engine that are kept. */
const MAX_NOTES = 20;

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

const text = (v) => (typeof v === 'string' ? v : null);

const oneOf = (v) => (v === 'red' || v === 'green' ? v : 'unknown');

const no = (reason, detail = '') => ({ ok: false, reason, detail });

function specsOf(node, caseless) {
  const out = [];
  for (const spec of Array.isArray(node.specs) ? node.specs : []) {
    if (out.length === MAX_SPECS) break;
    if (pathKey(spec?.file, caseless) === null) continue;
    out.push({ file: spec.file, state: oneOf(spec.state), outdated: spec.outdated === true });
  }
  return out;
}

// `red n of m`, green, unknown, reached only through other modules, or no spec at all. Green needs the engine to say
// green and at least one direct spec: a module nobody tests is never green.
function rowOf(node, caseless) {
  const specs = specsOf(node, caseless);
  const total = Math.max(count(node.spec_count) ?? 0, specs.length);
  const red = specs.filter((s) => s.state === 'red').length;
  const indirect = count(node.indirect_count) ?? 0;
  let kind;
  if (red > 0 || node.state === 'red') kind = 'red';
  else if (total === 0) kind = indirect > 0 ? 'indirect' : 'none';
  else kind = node.state === 'green' ? 'green' : 'unknown';
  // the list is cut at 50 with the red ones first: a full list of red ones may stand for more
  const more = total - specs.length;
  // The engine marks a spec whose result is older than what it ran against: a source changed since that run. A red
  // module is only "last red" when no red spec is current; else one outdated spec is enough to know nothing current.
  const failing = specs.filter((s) => s.state === 'red');
  const outdated = kind === 'red' ? failing.length > 0 && failing.every((s) => s.outdated) : specs.some((s) => s.outdated);
  return { kind, red, total, indirect, specs, more, outdated, redCut: more > 0 && red > 0 && red === specs.length };
}

function summaryOf(answer) {
  const totals = answer.totals ?? {};
  const modules = count(totals.modules);
  const direct = count(totals.with_specs);
  const indirect = count(totals.indirect_only);
  const known = modules !== null && direct !== null && indirect !== null && direct + indirect <= modules;
  const result = answer.result ?? {};
  return {
    modules: known ? modules : null,
    reached: known ? direct + indirect : null,
    at: text(result.ts),
    // without the list per spec file (an export of an older testing.nvim) no module can be green
    perSpec: result.per_spec === true,
    localRead: result.local_read !== false,
  };
}

/**
 * The module states from the text of the engine's answer.
 *
 * `{ ok: false, reason }`: nothing to show (`too-large`, `not-json`, `other-version`, or `unavailable` with the
 * engine's own reason in `detail`). `{ ok: true, rows, summary, notes, astray }`: `rows` maps the key of a module's
 * file (see `pathKey`) to its row; `astray` counts the modules without a usable file.
 */
export function moduleStates(source, { caseless = false } = {}) {
  if (typeof source !== 'string' || source === '') return no('missing');
  if (source.length > MAX_ANSWER_CHARS) return no('too-large');
  let answer;
  try {
    answer = JSON.parse(source);
  } catch {
    return no('not-json');
  }
  if (answer?.version !== 1) return no('other-version');
  if (answer.available !== true) return no('unavailable', cleanMessage(answer.reason).short);

  const rows = new Map();
  let astray = 0;
  const nodes = answer.nodes && typeof answer.nodes === 'object' && !Array.isArray(answer.nodes) ? answer.nodes : {};
  for (const node of Object.values(nodes)) {
    const key = pathKey(node?.source, caseless);
    if (key === null) {
      astray += 1;
      continue;
    }
    rows.set(key, rowOf(node, caseless));
  }
  const notes = (Array.isArray(answer.notes) ? answer.notes : [])
    .slice(0, MAX_NOTES)
    .map((n) => cleanMessage(n).short)
    .filter((n) => n !== '');
  return { ok: true, caseless, rows, summary: summaryOf(answer), notes, astray };
}

/**
 * The row of one line of the file tree, or null. A folder is a module when it holds an `init.lua` of the answer; no
 * other folder is summed up.
 */
export function moduleRow(states, path, isDir) {
  if (!states?.ok) return null;
  const key = pathKey(path, states.caseless);
  if (key === null) return null;
  return states.rows.get(isDir ? `${key}/init.lua` : key) ?? null;
}

const SIGNS = { red: '\u2715', green: '\u2713', unknown: '?', outdated: '\u25f7', indirect: '\u21b3', none: '\u25cb' };

/**
 * What a row of the tree says about its module: a sign (never colour alone), the kind of sentence and its numbers.
 * `redAtLeast`: the list of specs is cut and all shown are red, so there may be more. `outdated`: a source changed
 * since the run, so nothing current is known. `lastRed`: red in such a run, the last known state and not a current one.
 */
export function moduleMark(row) {
  if (!row) return null;
  const old = row.outdated === true;
  let say = row.kind;
  if (row.redCut) say = 'redAtLeast';
  else if (old && row.kind === 'red') say = 'lastRed';
  else if (old && row.kind === 'unknown') say = 'outdated';
  const count = row.kind === 'red' ? row.red : row.kind === 'indirect' ? row.indirect : row.total;
  return { kind: row.kind, sign: SIGNS[say === 'lastRed' || say === 'outdated' ? 'outdated' : row.kind], say, count, total: row.total };
}

/**
 * What a module's row unfolds: its specs with their state, and under each the red cases the last export lists for
 * that file (`index` of `fileIndex`, or null without one). The export lists red cases only.
 */
export function specEntries(row, index) {
  return (row?.specs ?? []).map((spec) => ({
    ...spec,
    cases: index ? casesOf(index, spec.file) : { shown: [], more: 0 },
  }));
}

/**
 * The sentences of the line above the tree, or `[]` when there is nothing to say: `summary` (with the time `at`, maybe
 * null), `noGreen`, `unmeasured`, or a `text` of the engine. `reply` is the answer of the command `module_states`.
 */
export function moduleLine(reply, states) {
  if (reply?.status === 'failed') return [{ say: 'unmeasured' }];
  if (reply?.status !== 'ok') return [];
  if (!states?.ok) {
    if (states?.reason !== 'unavailable') return [];
    return [{ say: 'unmeasured' }, ...(states.detail ? [{ text: states.detail }] : [])];
  }
  const { summary } = states;
  if (summary.modules === null) return [];
  const out = [{ say: 'summary', reached: summary.reached, modules: summary.modules, at: summary.at }];
  if (!summary.perSpec) out.push({ say: 'noGreen' });
  return out;
}
