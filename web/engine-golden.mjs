// What the engine binary of the pinned commit makes of the fixture project, kept as hashes (web/test/engine-golden.json).
//
//   DOCMAP_WEB_SIDECAR=<the docmap binary> node engine-golden.mjs --write        (from web/)
//
// The page must write what the desktop app's engine writes. `test/engine-golden.test.mjs` holds it to these hashes: it
// needs no binary, so it runs everywhere, and it turns red only through a change in this repository. A binary is needed
// once per move of engine.lock, to write the file again. It must be built from the commit of engine.lock: the rolling
// release `standalone-latest` is one, right after its build, so the lock moves to the commit that release names in
// `docmap --capabilities` (`build.commit`). Any other binary is refused.
//
// What the newest binary writes is compared as well, whole and not as hashes, by `test/sidecar-compare.test.mjs`.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readLock } from './engine-bundle.mjs';

const here = dirname(fileURLToPath(import.meta.url));

export const GOLDEN = join(here, 'test', 'engine-golden.json');
export const FIXTURE = join(here, 'test', 'fixtures', 'sample');

/** The files of a map that are compared. */
export const MAP_FILES = ['module_map.json', 'overview.md', 'index.html'];

/** Where the fixture lies in the VM. The folder has one name on both sides: it is the title of the map. */
const ROOT = '/w/p1/sample';

/**
 * Routes whose answers differ on purpose: rules.nvim and runtime-analysis.nvim are in the binary and not in the page,
 * which must say "not available" there (`test/sidecar-compare.test.mjs` checks that).
 */
export const notInPage = (route) => /^(rules|telemetry|loaded)(\/|$)/.test(route);

/**
 * Run the binary: without a parser, unless `grammars` names a folder of them (the golden file and the page before its
 * parser; `test/sidecar-compare.test.mjs` compares both states).
 */
export function sidecar(binary, args, cwd = tmpdir(), grammars = null) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) if (name.startsWith('DOCMAP_TS_')) delete env[name];
  if (grammars) env.DOCMAP_TS_DIR = grammars;
  return execFileSync(binary, args, { cwd, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

/**
 * What the binary makes of the fixture: the files of the map and the answers of the routes. A route that takes a
 * parameter, or one the binary refuses for a folder without git, is left out. `files` (path -> text) are put on top of
 * the fixture.
 */
export function nativeOutput(binary, routes, { grammars = null, files: more = {} } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'docmap-web-compare-'));
  try {
    const dir = join(work, 'sample');
    cpSync(FIXTURE, dir, { recursive: true });
    for (const [rel, text] of Object.entries(more)) {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    }
    const arg = dir.replaceAll('\\', '/');
    sidecar(binary, [arg, '--lenient'], work, grammars);
    const files = Object.fromEntries(MAP_FILES.map((file) => [file, readFileSync(join(dir, 'docs', 'map', file))]));
    const answers = {};
    for (const route of routes) {
      if (notInPage(route)) continue;
      try {
        answers[route] = JSON.parse(sidecar(binary, [arg, `--api=${route}`], work, grammars));
      } catch {
        // nothing to compare
      }
    }
    return { files, answers };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The same from an engine in the VM: `fixture` is path -> bytes. A route it refuses is left out. */
export function pageOutput(engine, fixture, routes) {
  engine.mount(Object.fromEntries(Object.entries(fixture).map(([rel, bytes]) => [`${ROOT}/${rel}`, bytes])));
  const run = engine.generate({ root: ROOT, argv: ['--lenient'] });
  if (run.code !== 0) throw new Error(`the engine in the VM ended with ${run.code}: ${run.payload}`);
  const files = Object.fromEntries(MAP_FILES.map((file) => [file, Buffer.from(engine.fs.readFile(`${ROOT}/docs/map/${file}`))]));
  const answers = {};
  for (const route of routes) {
    const answer = engine.api({ root: ROOT, route });
    if (answer.status === 'ok') answers[route] = JSON.parse(answer.payload);
  }
  return { files, answers };
}

/** An answer with its keys sorted. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((k) => [k, canonical(value[k])]));
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The hashes of an output, for the routes in `only` (default: all it has). Of an answer that is not available only that
 * counts: its reason names the host.
 */
export function digest({ files, answers }, only = Object.keys(answers)) {
  return {
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)])),
    answers: Object.fromEntries(
      only.map((route) => {
        const a = answers[route];
        return [route, a === undefined ? 'no answer' : a.available === false ? 'not available' : sha256(JSON.stringify(canonical(a)))];
      })
    ),
  };
}

/** The content of the golden file from a binary; throws when it was not built from the commit of `lock`. */
export function goldenOf(binary, lock) {
  const caps = JSON.parse(sidecar(binary, ['--capabilities']));
  const built = String(caps.build?.commit ?? '');
  if (!/^[0-9a-f]{7,40}$/.test(built) || !lock.commit.startsWith(built) || caps.build.dirty) {
    throw new Error(`the binary was built from ${built || 'an unknown commit'}, engine.lock names ${lock.commit}`);
  }
  return { commit: lock.commit, ...digest(nativeOutput(binary, caps.routes)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const binary = process.env.DOCMAP_WEB_SIDECAR;
  if (!process.argv.includes('--write') || !binary) {
    console.error('usage: DOCMAP_WEB_SIDECAR=<the docmap binary of the commit of engine.lock> node engine-golden.mjs --write');
    process.exit(2);
  }
  writeFileSync(GOLDEN, JSON.stringify(goldenOf(binary, readLock()), null, 2) + '\n');
  console.log(`wrote ${GOLDEN}`);
}
