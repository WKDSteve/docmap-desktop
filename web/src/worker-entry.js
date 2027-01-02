// The entry of the worker's script: the VM loader, the parser and the worker. Bundled into one classic script (build.mjs).

import { LuaFactory } from 'wasmoon';
import { TreeSitter } from './treesitter.js';
import { startWorker } from './worker.js';

startWorker(/** @type {any} */ (self), { LuaFactory, TreeSitter });
