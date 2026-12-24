// What testing.nvim last found in a project, read from its export folder (`testing export --out`, `testing-export/1`,
// docs/OUTPUT-FORMATS.md of testing.nvim). The app only reads; it runs nothing.
//
// Folder: `testing-export.json` (manifest), `fleet.json`, `repos/<key>.json` (one `kind: "repo"` document each).
// The reader ignores unknown fields, refuses a higher schema and reads a missing or null value as unknown, never as
// 0 or green (the contract's own rule).

/** Largest repo document read; a bigger one is not one testing.nvim writes. */
export const MAX_DOC_BYTES = 4 * 1024 * 1024;

const SCHEMA = 'testing-export/1';

const unknown = (reason) => ({ state: 'unknown', reason, red: [], redTotal: null, at: null, stale: null, partial: null, commit: null });

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

const text = (v) => (typeof v === 'string' ? v : null);

/**
 * The state of one project from the text of its repo document.
 *
 * `state`: `red` (red cases in the last result), `green` (a whole, current, green result), `partial` (green, but a
 * selection or outdated files), `unknown` (anything else; `reason` says why).
 */
export function testState(source) {
  if (typeof source !== 'string' || source === '') return unknown('missing');
  if (source.length > MAX_DOC_BYTES) return unknown('too-large');
  let doc;
  try {
    doc = JSON.parse(source);
  } catch {
    return unknown('not-json');
  }
  if (doc?.schema !== SCHEMA || doc.kind !== 'repo') return unknown('other-schema');
  // the workstation reads no local results: its zeros mean nothing
  if (doc.local_read === false) return unknown('not-read');
  const local = doc.repo?.local;
  if (!local || typeof local !== 'object') return unknown('no-result');

  const red = (Array.isArray(doc.cases) ? doc.cases : [])
    .filter((c) => c && typeof c.id === 'string' && typeof c.file === 'string')
    .map((c) => ({
      id: c.id,
      file: c.file,
      line: count(c.line),
      status: text(c.status),
      message: text(c.message),
    }));
  const redTotal = count(doc.cases_red);
  const stale = count(local.stale);
  const partial = local.partial !== false;
  const result = { red, redTotal, at: text(local.ts), stale, partial, commit: text(local.commit), reason: null };

  if (local.verdict === 'red' || red.length > 0 || (redTotal ?? 0) > 0) return { ...result, state: 'red' };
  if (local.verdict === 'green' && local.partial === false && stale === 0) return { ...result, state: 'green' };
  if (local.verdict === 'green' || local.verdict === 'green-partial') return { ...result, state: 'partial' };
  return { ...result, state: 'unknown', reason: 'verdict' };
}

/**
 * The state of one spec file (repository-relative, `/`). Only a whole green result says a file that has no red case
 * passed: a partial or outdated one, or a red list cut by the size limit, does not.
 */
export function specFileState(state, file) {
  if (state.red.some((c) => c.file === file)) return 'red';
  if (state.state === 'green') return 'green';
  const wholeList = state.redTotal !== null && state.redTotal === state.red.length;
  if (state.state === 'red' && wholeList && state.stale === 0 && state.partial === false) return 'green';
  return 'unknown';
}

/**
 * The `repos/<key>.json` of the manifest that belong to a folder name. A key is `<basename>-<12 hex>`; two clones of
 * different repositories with one name give two, and the caller must not guess between them.
 */
export function repoFiles(manifestSource, folderName) {
  let doc;
  try {
    doc = JSON.parse(manifestSource);
  } catch {
    return [];
  }
  if (doc?.schema !== SCHEMA || doc.kind !== 'manifest' || !Array.isArray(doc.files)) return [];
  const escaped = folderName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const wanted = new RegExp(`^repos/${escaped}-[0-9a-f]{12}\\.json$`);
  return doc.files.map((f) => f?.path).filter((p) => typeof p === 'string' && wanted.test(p));
}
