// Bundles the Lua sources of the engine for the web variant: docmap.nvim and lib.nvim at the commits of engine.lock.
//
//   node engine-bundle.mjs [--out=<file>] [--report]        (from web/)
//
// The sources come from the git objects of the pinned commits, never from the working tree, so a local change in a
// checkout cannot slip into the page. The checkouts are DOCMAP_ENGINE_DIR and LIB_NVIM_DIR, else REPOS_DIR/docmap.nvim
// and REPOS_DIR/lib.nvim. The bundle is what the standalone engine of docmap.nvim runs (standalone/docmap.lua): its vim
// shim (standalone/vim_shim.lua, the same file the sidecar is built from), the pipeline under lua/docmap/core and
// lua/docmap/config whole (the language backends are required by a name made at run time), and of lib.nvim the closure
// of what those require by a literal name. `--report` prints the modules, their size and the requires that are not a
// literal.
//
// The bundler itself (the Lua lexer, the reading of git objects, the closure of the requires) is `appkit-web/lua-bundle`
// of the kit; what stays here is what belongs to this app: which trees and entries, what is left out, and the keys of
// engine.lock.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bundleJson, checkout, gitFiles, luaBundle, luaFiles, parseLock } from 'appkit-web/lua-bundle';

export { bundleJson, checkout, gitFiles };

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..');

// Whole trees of the engine: every module under them is in the bundle.
const WHOLE = ['docmap.core', 'docmap.config'];
// Single modules of the engine besides: the shim of the standalone build and what it requires by name.
const ENTRY = ['standalone.vim_shim', 'standalone.shell_quote'];
// Never in the bundle: the binding to the C parser of the sidecar (the page has its own way to
// a parser: src/parser.js and the end of src/lua/host.lua) and the Windows link reader (the VM is no Windows).
const LEFT_OUT = ['standalone.treesitter', 'standalone.win_links'];

/** @returns {{ repo: string, commit: string, lib_commit: string, schema: number, routes: string[] }} */
export function readLock(file = join(repoRoot, 'engine.lock')) {
  const lock = parseLock(readFileSync(file, 'utf8'), { commits: ['commit', 'lib_commit'] });
  return {
    repo: lock.repo,
    commit: lock.commit,
    lib_commit: lock.lib_commit,
    schema: Number(lock.schema),
    routes: (lock.routes ?? '').split(/\s+/).filter(Boolean),
  };
}

/**
 * The bundle: the whole trees, the entries and the closure of their literal requires.
 * @returns {{ engine: { commit: string, lib_commit: string }, modules: Record<string, string>, report: object[],
 *   missing: string[] }}
 */
export function bundle({ lock = readLock(), engineDir, libDir, strip = true } = {}) {
  engineDir ??= checkout('DOCMAP_ENGINE_DIR', 'docmap.nvim');
  libDir ??= checkout('LIB_NVIM_DIR', 'lib.nvim');
  const engine = luaFiles(engineDir, lock.commit, ['lua/', 'standalone/']);
  const made = luaBundle({
    sources: [engine, luaFiles(libDir, lock.lib_commit, ['lua/'])],
    entries: ENTRY,
    whole: WHOLE,
    leftOut: LEFT_OUT,
    children: true,
    strip,
  });
  return { engine: { commit: lock.commit, lib_commit: lock.lib_commit }, ...made };
}

function main() {
  const outArg = process.argv.find((a) => a.startsWith('--out='));
  const out = resolve(outArg ? outArg.slice('--out='.length) : join(here, 'dist', 'engine.json'));
  const made = bundle();
  if (process.argv.includes('--report')) {
    for (const r of made.report) {
      console.log(`${r.mod}  ${r.bytes} -> ${r.stripped}${r.dynamic.length ? '  dynamic: ' + r.dynamic.join(' | ') : ''}`);
    }
    const raw = made.report.reduce((n, r) => n + r.bytes, 0);
    const stripped = made.report.reduce((n, r) => n + r.stripped, 0);
    console.log(`\n${made.report.length} modules, ${raw} bytes, ${stripped} without comments`);
    console.log('not found (optional, built-in or named in a string): ' + made.missing.join(', '));
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bundleJson(made));
  console.log(`${out}  ${Object.keys(made.modules).length} modules`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
