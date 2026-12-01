// staged-engine.mjs -- the engine sidecar staged in src-tauri/binaries, for the fixture scripts of the sheets, and
// whether it is at least the engine engine.lock pins. A staged engine is downloaded once and then kept
// (scripts/build-install.ps1); one older than the pin builds fixtures whose maps lack what the sheets look for, and
// a sheet then fails on a missing element that says nothing of the cause. So a fixture refuses such an engine and
// names the command that stages a current one.
//
// The engine says the commit it was built from (`--capabilities`, build.commit); the order of commits comes from a
// checkout of docmap.nvim ($DOCMAP_NVIM_DIR, else $REPOS_DIR/docmap.nvim, else a sibling of this repository). Without
// one, or when it does not know a commit, nothing is refused: the check warns and the fixture goes on.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const RESTAGE = 'pwsh scripts/build-install.ps1 -BuildOnly -RefreshEngine';

/**
 * The staged engine of the checkout at `root`, or undefined.
 * @param {string} root
 */
export function stagedEngine(root) {
  const bins = join(root, 'src-tauri', 'binaries');
  if (!existsSync(bins)) return undefined;
  return readdirSync(bins)
    .filter((n) => n.startsWith('docmap-'))
    .map((n) => join(bins, n))
    .find((p) => statSync(p).size > 0);
}

/**
 * The pinned commit of engine.lock's text, or undefined.
 * @param {string} text
 */
export function lockCommit(text) {
  const m = /^commit\s*=\s*([0-9a-f]{7,40})\s*$/m.exec(text);
  return m ? m[1] : undefined;
}

/**
 * The verdict on a staged engine.
 * @param {{ pinned?: string, built?: string, dirty?: boolean, ancestor?: boolean }} facts
 *   pinned: the commit of engine.lock; built: the engine's build commit; ancestor: whether `pinned` is an ancestor
 *   of (or equal to) `built`, undefined when no checkout could say.
 * @returns {{ ok: boolean, say?: string }} ok false refuses the engine; `say` is a warning or the reason.
 */
export function verdict(facts) {
  const { pinned, built, dirty, ancestor } = facts;
  if (!pinned) return { ok: true, say: 'engine.lock names no commit: the staged engine is not checked' };
  if (!built) return { ok: true, say: 'the staged engine names no build commit: it is not checked against engine.lock' };
  const short = (s) => s.slice(0, 12);
  if (ancestor === false) {
    return {
      ok: false,
      say:
        `the staged engine is older than engine.lock (built from ${short(built)}, the pin is ${short(pinned)}): ` +
        `its maps lack what the sheets look for. Stage a current one: ${RESTAGE}`,
    };
  }
  if (ancestor === undefined) {
    return {
      ok: true,
      say: `no checkout of docmap.nvim knows ${short(built)} and ${short(pinned)}: the staged engine is not checked`,
    };
  }
  return dirty ? { ok: true, say: `the staged engine was built from a dirty tree (${short(built)})` } : { ok: true };
}

/** The checkout of docmap.nvim to order commits in, or undefined. */
function docmapCheckout(root) {
  const candidates = [
    process.env.DOCMAP_NVIM_DIR,
    process.env.REPOS_DIR && join(process.env.REPOS_DIR, 'docmap.nvim'),
    join(dirname(root), 'docmap.nvim'),
  ];
  return candidates.find((d) => d && existsSync(join(d, '.git')));
}

/**
 * Check the staged `engine` of the checkout at `root` against engine.lock; exits 1 with the reason when it is older.
 * @param {string} root
 * @param {string} engine
 */
export function requireCurrentEngine(root, engine) {
  const lock = join(root, 'engine.lock');
  const pinned = existsSync(lock) ? lockCommit(readFileSync(lock, 'utf8')) : undefined;
  let built;
  let dirty;
  const caps = spawnSync(engine, ['--capabilities'], { encoding: 'utf8', timeout: 30000 });
  try {
    const build = JSON.parse(caps.stdout).build ?? {};
    built = typeof build.commit === 'string' ? build.commit : undefined;
    dirty = build.dirty === true;
  } catch {
    built = undefined;
  }
  let ancestor;
  const repo = pinned && built ? docmapCheckout(root) : undefined;
  if (repo) {
    const r = spawnSync('git', ['-C', repo, 'merge-base', '--is-ancestor', pinned, built], { encoding: 'utf8' });
    // 0: an ancestor, 1: not one; anything else (a commit the checkout does not know) leaves it open.
    ancestor = r.status === 0 ? true : r.status === 1 ? false : undefined;
  }
  const v = verdict({ pinned, built, dirty, ancestor });
  if (!v.ok) {
    console.error(v.say);
    process.exit(1);
  }
  if (v.say) console.error(`warning: ${v.say}`);
}
