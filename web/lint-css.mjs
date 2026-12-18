// `pnpm lint:css`: Biome's useBaseline over the CSS of the window (../src) and of the web page (src), then the test
// that holds what the rule cannot see itself. biome.jsonc sits at the repository root (Biome reads only files below
// its own project folder, and the window's CSS lives outside web/), so Biome starts from there.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const biome = createRequire(join(here, 'package.json')).resolve('@biomejs/biome/bin/biome');

const lint = spawnSync(process.execPath, [biome, 'lint'], { cwd: root, stdio: 'inherit' });
if (lint.status !== 0) process.exit(lint.status ?? 1);
const test = spawnSync(process.execPath, ['--test', join(here, 'test', 'baseline.test.mjs')], { stdio: 'inherit' });
process.exit(test.status ?? 1);
