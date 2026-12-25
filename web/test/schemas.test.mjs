// A map of schema 7, 8 and their neighbours in the page: what the backend says about it, and what the search, the
// dependencies and "open at" read from one without snippets. The engine is not needed: a map that lies in the folder is
// read as it is, so the worker is a stand-in that keeps the mounted files.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractVerdict } from '../../src/lib/contract.js';
import { row } from '../../src/lib/overview.js';
import { createBackend } from '../src/backend.js';
import { computeDeps } from '../src/deps.js';
import { searchView } from '../src/view-search.js';
import { fakeFolder } from './fake-folder.mjs';

const CONTRACT = { commit: 'a'.repeat(40), schema: 7, routes: ['commits'] };

/** A map as an engine of `schema` writes it; 8 has no `snippet`. */
const mapOf = (schema) => ({
  meta: { schema, title: 'sample', counts: { module: 1, file: 0, namespace: 0 } },
  nodes: [
    {
      id: 'lua/sample',
      kind: 'module',
      name: 'sample',
      module: 'sample',
      source: 'lua/sample/init.lua',
      requires_external: ['lib.nvim.notify'],
      functions: [
        {
          name: 'M.toggle',
          line: 3,
          line_end: 5,
          summary: 'Flip the flag',
          ...(schema < 8 ? { snippet: 'local secret = 1' } : {}),
        },
      ],
    },
  ],
});

/** The backend over one folder with that map, and an engine that says it writes `engine`. */
async function opened(schema, engine = 7) {
  let files = {};
  const answers = {
    mount: ({ root, files: read }) => {
      files = Object.fromEntries(Object.entries(read).map(([path, bytes]) => [`${root}/${path}`, bytes]));
    },
    unmount: () => undefined,
    stat: ({ path }) => (files[path] ? { mtime: 1 } : null),
    read: ({ path }) => (files[path] ? { bytes: files[path], mtime: 1 } : null),
    capabilities: () => ({
      status: 'ok',
      payload: JSON.stringify({ schema: engine, routes: ['commits'], languages: [] }),
    }),
  };
  const store = new Map();
  const folder = fakeFolder('sample', {
    '.git/HEAD': 'ref: refs/heads/main\n',
    'lua/sample/init.lua': 'local M = {}\n\nfunction M.toggle()\nend\n\nreturn M\n',
    'docs/map/index.html': '<!doctype html><title>sample</title>',
    'docs/map/module_map.json': JSON.stringify(mapOf(schema)),
  });
  const none = () => {};
  const backend = createBackend({
    client: {
      ask: async (what, args) => {
        assert.ok(answers[what], `the stand-in has no answer to ${what}`);
        return answers[what](args);
      },
    },
    snapshot: false,
    kv: { get: async (key) => store.get(key), put: async (key, value) => void store.set(key, value) },
    pick: async () => ({ kind: 'picked', handle: folder.handle }),
    permission: { of: async () => 'granted', grant: async () => 'granted' },
    now: () => 1_800_000_000_000,
    info: {
      version: '0',
      build: 'test',
      engine: { commit: CONTRACT.commit, lib_commit: CONTRACT.commit },
      contract: CONTRACT,
      platform: 'test',
    },
    ui: {
      setMenu: none,
      setTitle: none,
      setZoom: none,
      download: none,
      openUrl: none,
      blobUrl: () => 'blob:x',
      revokeUrl: none,
      notice: none,
      takeStart: () => '',
    },
  });
  const [project] = await backend.invoke('add_project', { root: await backend.dialog.open({ directory: true }) });
  return { backend, project };
}

test('a map of schema 6, 7, 8 and 9 in the folder, at an engine of 7 and of 8', async () => {
  const lags = {};
  for (const engine of [7, 8]) {
    for (const schema of [6, 7, 8, 9]) {
      const { backend, project } = await opened(schema, engine);
      const status = await backend.invoke('map_status', { mapDir: project.map_dir });
      assert.deepEqual([status.exists, status.modules, status.schema], [true, 1, schema]);
      const langs = await backend.invoke('engine_languages', {});
      lags[`${schema} at ${engine}`] = row(project, status, null, langs.schema).schemaLag;
    }
  }
  assert.deepEqual(lags, {
    '6 at 7': 1, '7 at 7': 0, '8 at 7': 0, '9 at 7': 0,
    '6 at 8': 2, '7 at 8': 0, '8 at 8': 0, '9 at 8': 0,
  });
});

test('the contract row of the page: an engine of 7 and 8 is as checked, 6 and 9 are not', async () => {
  const keys = [];
  for (const engine of [6, 7, 8, 9]) {
    const { backend } = await opened(7, engine);
    keys.push(contractVerdict(await backend.invoke('engine_languages', {})).key);
  }
  assert.deepEqual(keys, ['facts.contract.older', 'facts.contract.ok', 'facts.contract.ok', 'facts.contract.newer']);
});

test('search and dependencies answer the same from a map of 8 without snippets', () => {
  const [seven, eight] = [mapOf(7), mapOf(8)];
  assert.equal(JSON.stringify(eight).includes('snippet'), false);
  for (const query of ['toggle', 'flip', 'sample']) {
    assert.ok(searchView(eight, query).hits.length > 0, query);
    assert.deepEqual(searchView(eight, query), searchView(seven, query), query);
  }
  assert.deepEqual(searchView(eight, 'secret').hits, []);
  const lib = { meta: { schema: 8 }, nodes: [{ module: 'lib.nvim.notify' }] };
  const deps = (map) => computeDeps([{ id: 'lib', map: lib }, { id: 'app', map }]);
  assert.deepEqual(deps(eight).edges, [{ from: 'app', to: 'lib', count: 1, modules: ['lib.nvim.notify'] }]);
  assert.deepEqual(deps(eight), deps(seven));
});
