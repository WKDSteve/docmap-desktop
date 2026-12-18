// The CSS of the window and of the web page against the browser target: Biome's useBaseline (`biome.jsonc` at the
// repository root) checks every feature; these tests hold what the rule cannot see itself. Its target is the
// repository's (`.mwgrc`), the exception it is given has its fallback next to it, and the rule does find a feature
// outside the target (a lint that checks nothing would pass as well). Plain Node: it starts Biome.
//
//   pnpm lint:css        (in web/: biome lint from the root, then this file)

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '..');
const config = readFileSync(join(root, 'biome.jsonc'), 'utf8');
const biome = createRequire(join(web, 'package.json')).resolve('@biomejs/biome/bin/biome');

/** The CSS files that biome.jsonc names: src/ of the window and web/src/ of the page. */
function styled() {
  const out = [];
  for (const dir of [join(root, 'src'), join(web, 'src')]) {
    for (const name of readdirSync(dir, { recursive: true })) {
      if (/\.css$/.test(name)) out.push(join(dir, name));
    }
  }
  return out;
}

test('biome.jsonc checks against the target of .mwgrc', () => {
  const target = JSON.parse(readFileSync(join(root, '.mwgrc'), 'utf8')).baseline;
  assert.equal(target, 'widely');
  assert.deepEqual(
    [...config.matchAll(/"available":\s*"([^"]+)"/g)].map((m) => m[1]),
    [target],
  );
});

test('biome.jsonc names every CSS file of the window and of the page', () => {
  assert.match(config, /"includes":\s*\["src\/\*\*\/\*\.css", "web\/src\/\*\*\/\*\.css"\]/);
  assert.ok(styled().length >= 5, 'the walk finds the CSS files');
});

test('user-select is allowed only where -webkit-user-select stands right before it, with the same value', () => {
  assert.match(config, /"allowProperties":\s*\["user-select"\]/);
  const missing = [];
  let seen = 0;
  for (const file of styled()) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, i) => {
      const m = line.match(/^\s*user-select:\s*([^;]+);/);
      if (!m) return;
      seen++;
      if (lines[i - 1]?.trim() !== `-webkit-user-select: ${m[1]};`) missing.push(`${file}:${i + 1}`);
    });
  }
  assert.ok(seen > 0, 'no user-select found: the walk reads nothing');
  assert.deepEqual(missing, []);
});

test('useBaseline finds what is outside the target, not inside @supports or the user-select exception', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'docmap-baseline-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'src'));
  writeFileSync(join(dir, 'biome.jsonc'), config.replace(/"\$schema":[^\n]*\n/, '').replace('"web/src/**/*.css"', '"src/**/*.txt"'));
  writeFileSync(
    join(dir, 'src', 'probe.css'),
    'a { backdrop-filter: blur(4px); }\n@supports (resize: both) { a { resize: both; } }\nb { -webkit-user-select: none; user-select: none; }\n',
  );
  const run = spawnSync(process.execPath, [biome, 'lint', '--reporter=json'], { cwd: dir, encoding: 'utf8' });
  assert.equal(run.status, 1, `an error found makes the step red: ${run.stderr}`);
  const found = JSON.parse(run.stdout)
    .diagnostics.map((d) => `${d.location.path.replace(/^.*[\\/]/, '')} ${d.category} ${d.message}`)
    .sort();
  assert.deepEqual(found, ["probe.css lint/suspicious/useBaseline CSS property backdrop-filter isn't part of the chosen Baseline."]);
});
