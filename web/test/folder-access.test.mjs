// Which way into a folder a browser gets, and what the page makes of a folder of the folder input (Firefox, Safari).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { folderOfFiles } from 'appkit-web/folder-input';
import { folderAccess, folderMode } from '../src/folder-access.js';
import { inspectFolder, readFolder } from '../src/folder-read.js';
import { inputFiles } from './input-files.mjs';

/** A document whose file input, clicked, answers with `files` (null: the person closes the dialog). */
function inputDocument(files) {
  return {
    createElement: () => {
      const listeners = {};
      return {
        webkitdirectory: false,
        files,
        addEventListener: (name, listener) => {
          listeners[name] = listener;
        },
        click() {
          queueMicrotask(() => listeners[files === null ? 'cancel' : 'change']?.());
        },
        remove() {},
      };
    },
    body: { appendChild() {} },
  };
}

const NAMES = { pickerId: 'p', database: 'd' };

test('the picker where the browser has one, the folder input where it has none, else nothing', () => {
  const document = inputDocument([]);
  assert.equal(folderMode({ showDirectoryPicker() {}, isSecureContext: true, document }), 'picker');
  assert.equal(folderMode({ document }), 'input');
  // A picker the browser would refuse (not a secure context) is none.
  assert.equal(folderMode({ showDirectoryPicker() {}, isSecureContext: false, document }), 'input');
  assert.equal(folderMode({ document: { createElement: () => ({}) } }), 'none');
});

test('through the input: a folder, a cancel, an empty folder, a browser that gives no paths', async () => {
  const access = (files) => folderAccess({ document: inputDocument(files) }, NAMES);
  const picked = await access(inputFiles('proj', { 'a.md': '# a' })).pick();
  assert.equal(picked.kind, 'picked');
  assert.equal(picked.handle.name, 'proj');
  assert.equal((await access(null).pick()).kind, 'cancelled');
  assert.equal((await access([]).pick()).kind, 'empty');
  assert.equal((await access([{ webkitRelativePath: '' }]).pick()).kind, 'no_paths');
});

test('nothing of an input folder is stored in the browser, and it needs no permission', async () => {
  // No `indexedDB` on this window: a page that opened one here would throw.
  const access = folderAccess({ document: inputDocument([]) }, NAMES);
  assert.equal(access.snapshot, true);
  await access.kv.put('state', { a: 1 });
  assert.deepEqual(await access.kv.get('state'), { a: 1 });
  assert.equal(await access.permission.of({}), 'granted');
  assert.equal(await access.permission.grant({}), 'granted');
});

test('a folder of the input is read like one of the picker, and a checkout is known by its .git', async () => {
  const folder = folderOfFiles(
    inputFiles('proj', {
      '.git/HEAD': 'ref: refs/heads/main\n',
      'lua/a.lua': 'return {}',
      'node_modules/x/index.js': 'x',
    }),
  );
  const scan = await inspectFolder(folder);
  assert.equal(scan.isGit, true);
  const read = await readFolder(folder);
  assert.deepEqual(Object.keys(read.files), ['lua/a.lua']);
});

test('a folder of several checkouts lists them, with which one is a checkout', async () => {
  const folder = folderOfFiles(inputFiles('repos', { 'one/.git/HEAD': 'x', 'two/readme.md': 'x', 'loose.md': 'x' }));
  const scan = await inspectFolder(folder);
  assert.equal(scan.isGit, false);
  assert.deepEqual(
    scan.subfolders.map((s) => [s.name, s.isGit]),
    [
      ['one', true],
      ['two', false],
    ],
  );
});
