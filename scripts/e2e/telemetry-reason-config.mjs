// scripts/e2e/telemetry-reason-config.mjs -- the configuration folder for TESTS/sheets/telemetry-reason.sheet.lua: the
// workspace of open-at-config.mjs (the fixture project of map-history-fixture.mjs), with an engine whose soft
// dependency `runtime-analysis.nvim` throws while loading.
//
//   node scripts/e2e/telemetry-reason-config.mjs <config-dir>
//
// The bundled engine carries runtime-analysis.nvim and cannot be made to throw, so the engine here is a script that
// answers what docmap.nvim documents for that case (docs/hosting.md): `--capabilities` without `telemetry`, from a
// bundle stamped after the capability came, and every `--api=` route with `reason_code`
// `runtime-analysis-load-failed` and the engine's one-line error. The map on disk is the fixture's own, written by the
// real engine; this one is only asked by the map server. The folder is the run's own (`${temp}/config`).
//
// Exit 0: written. Exit 1: no config dir given, not Windows, or the fixture project is not built.
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const fail = (why) => {
  console.error(`telemetry-reason-config: ${why}`);
  process.exit(1);
};

const dir = process.argv[2];
if (!dir) fail('usage: node scripts/e2e/telemetry-reason-config.mjs <config-dir>');
if (process.platform !== 'win32') fail('the sheet runs the Windows window (a .cmd engine)');

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const project = join(root, 'src-tauri', 'target', 'sheet-fixtures', 'map-history', 'project');
if (!existsSync(join(project, 'docs', 'map', 'module_map.json'))) {
  fail(`no fixture project at ${project}: run scripts/e2e/map-history-fixture.mjs first`);
}

const ERROR_LINE = 'runtime-analysis.nvim is installed but does not load: boom from the sheet';
const caps = {
  capabilities: ['api', 'languages', 'schema'],
  schema: 4,
  build: { commit: '810e092c9d21', committed_at: '2026-11-29T17:29:58+01:00', dirty: false },
  routes: ['telemetry', 'telemetry/snapshots', 'loaded', 'loaded/snapshots', 'checklist', 'commits'],
  languages: [],
};
const answer = {
  available: false,
  namespace: 'project',
  reason_code: 'runtime-analysis-load-failed',
  reason: ERROR_LINE,
};

mkdirSync(dir, { recursive: true });
const engine = join(dir, 'docmap.cmd');
writeFileSync(
  engine,
  [
    '@echo off',
    'if "%~1"=="--capabilities" goto caps',
    `echo ${JSON.stringify(answer)}`,
    'exit /b 0',
    ':caps',
    `echo ${JSON.stringify(caps)}`,
    'exit /b 0',
    '',
  ].join('\r\n')
);

const canonical = realpathSync.native(project).replace(/^\\\\\?\\/, '').replace(/\\/g, '/');
writeFileSync(
  join(dir, 'workspace.json'),
  JSON.stringify(
    {
      projects: [{ id: canonical, name: 'project', root: canonical, map_dir: `${canonical}/docs/map` }],
      engine: realpathSync.native(engine).replace(/\\/g, '/'),
    },
    null,
    2
  ) + '\n'
);
console.log(`telemetry-reason-config: ${join(dir, 'workspace.json')} knows ${canonical}, engine ${engine}`);
