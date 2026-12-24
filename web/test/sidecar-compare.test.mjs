// The comparison with the newest sidecar: the engine in the VM writes the same bytes as the binary the desktop app runs.
//
//   DOCMAP_WEB_SIDECAR=<path to docmap-x86_64-pc-windows-msvc.exe> node --test test/sidecar-compare.test.mjs
//
// The sidecar is a rolling release (`standalone-latest`), so it is not the commit of engine.lock. What is compared is
// therefore the host, not the pin: the Lua sources are bundled at the commit the binary says it was built from
// (`--capabilities`, `build.commit`; the checkout of docmap.nvim must have it), and both map the same folder. The
// binary runs without grammars (no DOCMAP_TS_DIR), which is the state of the page: no parser. Without the variable the
// test is skipped (a machine without the binary).
//
// CI runs it as a warning and not as a gate: that release moves without a change here, so red means the *next* move of
// engine.lock needs work in the page's host. The gate for the pinned commit is engine-golden.test.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { LuaFactory } from 'wasmoon';
import { bundle, checkout, readLock } from '../engine-bundle.mjs';
import { nativeOutput, notInPage, pageOutput, sidecar } from '../engine-golden.mjs';
import { WebEngine } from '../src/engine.js';
import { fixtureFiles, web } from './helpers.mjs';

const SIDECAR = process.env.DOCMAP_WEB_SIDECAR;

test('the engine in the VM writes what the sidecar writes, byte for byte', { skip: SIDECAR ? false : 'DOCMAP_WEB_SIDECAR is not set' }, async () => {
  const caps = JSON.parse(sidecar(SIDECAR, ['--capabilities']));
  const short = caps.build?.commit;
  assert.match(String(short), /^[0-9a-f]{7,40}$/, 'the binary names the commit it was built from');
  const engineDir = checkout('DOCMAP_ENGINE_DIR', 'docmap.nvim');
  const commit = execFileSync('git', ['-C', engineDir, 'rev-parse', `${short}^{commit}`], { encoding: 'utf8' }).trim();
  const lock = { ...readLock(), commit };

  const engine = await WebEngine.create({
    factory: new LuaFactory(),
    bundle: bundle({ lock }),
    host: readFileSync(join(web, 'src', 'lua', 'host.lua'), 'utf8'),
  });
  // What the two say about themselves: the same schema, the same routes, the same languages.
  const own = JSON.parse(engine.capabilities().payload);
  assert.equal(own.schema, caps.schema);
  assert.deepEqual(own.routes, caps.routes);
  assert.deepEqual(own.languages.map((l) => l.name), caps.languages.map((l) => l.name));

  try {
    const native = nativeOutput(SIDECAR, caps.routes);
    const page = pageOutput(engine, fixtureFiles(), caps.routes);
    for (const [file, bytes] of Object.entries(native.files)) {
      // Compared as text first: a difference then shows as lines, not as two megabytes of numbers.
      if (!bytes.equals(page.files[file])) assert.equal(page.files[file].toString('utf8'), bytes.toString('utf8'), `${file} differs from the sidecar's`);
    }

    // The routes: what reads the folder answers the same; what needs git is unavailable on both sides (the binary
    // asks a git that finds no repository, the page has no git to ask).
    for (const [route, inVm] of Object.entries(page.answers)) {
      if (notInPage(route)) {
        // The binary carries rules.nvim and runtime-analysis.nvim (about 300 KB of a store a browser never has), the
        // page does not: it must say "not available", never invent an answer.
        assert.notEqual(inVm.available, true, `${route} has nothing behind it in the page`);
        continue;
      }
      const want = native.answers[route];
      if (!want) continue;
      assert.equal(inVm.available, want.available, `${route}: available`);
      if (want.available !== false) assert.deepEqual(inVm, want, route);
    }
  } finally {
    engine.close();
  }
});
