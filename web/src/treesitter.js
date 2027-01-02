// The parser of the web variant: tree-sitter in WebAssembly (web-tree-sitter) for the engine's `vim.treesitter`, which
// src/lua/host.lua builds on the functions of `lua()`. The engine reads every node of a tree several times, and a call
// from Lua into JavaScript costs about a thousand times what a table lookup does. So no node is ever handed over by
// itself: a tree is walked once here and written as one table of fixed records, which Lua reads on its own. What
// crosses per source is one parse and one call per query.
//
// The table goes through a file of the VM's file system, and so does the source: wasmoon passes a string as UTF-8 that
// ends at the first NUL, a file passes bytes.

import { Language, Parser, Query } from 'web-tree-sitter';

/** What a tree and a source are handed over in. Outside the folder of the projects. */
export const EXCHANGE = '/tmp/treesitter';

/** Bytes of one node in the table; host.lua reads them as `<I2I2I4I4I4I4I4I4I4I4`. */
const RECORD = 36;
const NAMED = 0x8000;

/** How many trees stay for further queries. Lua asks for the tree again when one is gone (see `captures`). */
const KEPT = 8;

/**
 * The text of a source and, when it holds more than ASCII, the offset in bytes of every UTF-16 unit: the parser counts
 * units, the engine cuts sources by bytes. A source that is not UTF-8 is read as one character per byte.
 * @param {Uint8Array} bytes
 * @returns {{ text: string, at: Uint32Array | null }}
 */
export function decodeSource(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    text = '';
    for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { text, at: null };
  }
  if (text.length === bytes.length) return { text, at: null };
  const at = new Uint32Array(text.length + 1);
  let byte = 0;
  for (let i = 0; i < text.length; i++) {
    at[i] = byte;
    const unit = text.charCodeAt(i);
    // A surrogate pair is four bytes, counted half and half: no node begins inside one.
    byte += unit < 0x80 ? 1 : unit < 0x800 || (unit >= 0xd800 && unit <= 0xdfff) ? 2 : 3;
  }
  at[text.length] = byte;
  return { text, at };
}

/** The offsets at which the lines of `bytes` begin. @param {Uint8Array} bytes */
function lineStarts(bytes) {
  const starts = [0];
  for (let i = bytes.indexOf(10); i >= 0; i = bytes.indexOf(10, i + 1)) starts.push(i + 1);
  return starts;
}

/** The last line that begins at or before `byte`. @param {number[]} starts @param {number} byte */
function rowOf(starts, byte) {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= byte) low = mid;
    else high = mid - 1;
  }
  return low;
}

/**
 * The nodes of a tree in the order of the source, parents before children, as records of RECORD bytes: type, field
 * (with the bit NAMED), number of the parent (0: none), number of the last node below it, start and end in bytes, start
 * row and column, end row and column. Nodes are numbered from 1.
 * @param {import('web-tree-sitter').Tree} tree
 * @param {Uint8Array} bytes
 * @param {Uint32Array | null} at
 * @returns {{ table: Uint8Array, numbers: Map<number, number> }} `numbers`: the id of a node -> its number
 */
function flatten(tree, bytes, at) {
  const starts = lineStarts(bytes);
  const count = tree.rootNode.descendantCount;
  const view = new DataView(new ArrayBuffer(count * RECORD));
  /** @type {Map<number, number>} */
  const numbers = new Map();
  const cursor = tree.walk();
  const parents = [0];
  let n = 0;
  walk: for (;;) {
    n += 1;
    const o = (n - 1) * RECORD;
    const startIndex = cursor.startIndex;
    const endIndex = cursor.endIndex;
    const start = at ? at[startIndex] : startIndex;
    const end = at ? at[endIndex] : endIndex;
    const startRow = rowOf(starts, start);
    const endRow = rowOf(starts, end);
    view.setUint16(o, cursor.nodeTypeId, true);
    view.setUint16(o + 2, cursor.currentFieldId | (cursor.nodeIsNamed ? NAMED : 0), true);
    view.setUint32(o + 4, parents[parents.length - 1], true);
    view.setUint32(o + 12, start, true);
    view.setUint32(o + 16, end, true);
    view.setUint32(o + 20, startRow, true);
    view.setUint32(o + 24, start - starts[startRow], true);
    view.setUint32(o + 28, endRow, true);
    view.setUint32(o + 32, end - starts[endRow], true);
    numbers.set(cursor.nodeId, n);
    if (cursor.gotoFirstChild()) {
      parents.push(n);
      continue;
    }
    view.setUint32(o + 8, n, true);
    while (!cursor.gotoNextSibling()) {
      if (!cursor.gotoParent()) break walk;
      view.setUint32((/** @type {number} */ (parents.pop()) - 1) * RECORD + 8, n, true);
    }
  }
  cursor.delete();
  return { table: new Uint8Array(view.buffer), numbers };
}

export class TreeSitter {
  /** @param {Map<string, Language>} languages */
  constructor(languages) {
    this.languages = languages;
    this.parser = new Parser();
    /** @type {Map<number, { tree: import('web-tree-sitter').Tree, numbers: Map<number, number> }>} the oldest first */
    this.trees = new Map();
    this.lastTree = 0;
    /** @type {Query[]} */
    this.queries = [];
    /** @type {Map<string, string>} language and pattern -> the answer `query` gave for it */
    this.known = new Map();
  }

  /**
   * @param {{ wasm: ArrayBuffer | Uint8Array, grammars: Record<string, Uint8Array> }} parts the WASM of the library and
   *   of each grammar, by the name the engine asks for
   */
  static async create({ wasm, grammars }) {
    // `locateFile` only names the file: nothing is loaded, the bytes are here.
    await Parser.init({ wasmBinary: wasm, locateFile: (/** @type {string} */ name) => name });
    /** @type {Map<string, Language>} */
    const languages = new Map();
    for (const [name, bytes] of Object.entries(grammars)) languages.set(name, await Language.load(bytes));
    return new TreeSitter(languages);
  }

  /**
   * The functions host.lua calls. Every answer is a string, a boolean or undefined (see WebEngine.create).
   * @param {import('./engine.js').MemFs} fs
   */
  lua(fs) {
    return {
      /** The names of a language: its node types, then its fields, each list length-prefixed in the exchange file. */
      ts_language: (/** @type {string} */ name) => {
        const language = this.languages.get(name);
        if (!language) return false;
        // `Array.from`: the list of types has holes (a hidden type has no name), which `map` alone would leave out.
        /** @param {(string | null | undefined)[]} names */
        const list = (names) => `${names.length}:${Array.from(names, (n) => `${new TextEncoder().encode(n ?? '').length}:${n ?? ''}`).join('')}`;
        fs.writeFile(EXCHANGE, list(language.types) + list(language.fields));
        return true;
      },
      /** Parse the source in the exchange file; its table takes the place. The answer is the tree's number. */
      ts_parse: (/** @type {string} */ name) => {
        const language = this.languages.get(name);
        if (!language) return undefined;
        const bytes = fs.readFile(EXCHANGE);
        const { text, at } = decodeSource(bytes);
        this.parser.setLanguage(language);
        const tree = this.parser.parse(text);
        if (!tree) return undefined;
        const { table, numbers } = flatten(tree, bytes, at);
        fs.writeFile(EXCHANGE, table);
        this.trees.set(++this.lastTree, { tree, numbers });
        if (this.trees.size > KEPT) this.drop(/** @type {number} */ (this.trees.keys().next().value));
        return String(this.lastTree);
      },
      /** `<number> <capture> <capture> ...`, or `!<message>` when the pattern is no query of the language. */
      ts_query: (/** @type {string} */ name, /** @type {string} */ pattern) => {
        const language = this.languages.get(name);
        if (!language) return `!no grammar for '${name}'`;
        const key = `${name}\n${pattern}`;
        let answer = this.known.get(key);
        if (answer === undefined) {
          try {
            const query = new Query(language, pattern);
            answer = [this.queries.push(query) - 1, ...query.captureNames].join(' ');
          } catch (err) {
            answer = `!${err instanceof Error ? err.message : err}`;
          }
          this.known.set(key, answer);
        }
        return answer;
      },
      /** `<capture>:<node> ` for each capture below `node`, captures from 1; undefined when the tree is gone. */
      ts_captures: (/** @type {number} */ query, /** @type {number} */ tree, /** @type {number} */ node) => {
        const at = this.nodeOf(tree, node);
        if (!at) return undefined;
        return this.queries[query].captures(at.node).map((c) => this.capture(query, c, at.numbers)).join('');
      },
      /** The same for each match, every match led by `<pattern>=`. */
      ts_matches: (/** @type {number} */ query, /** @type {number} */ tree, /** @type {number} */ node) => {
        const at = this.nodeOf(tree, node);
        if (!at) return undefined;
        return this.queries[query]
          .matches(at.node)
          .map((m) => `${m.patternIndex}=${m.captures.map((c) => this.capture(query, c, at.numbers)).join('')}\n`)
          .join('');
      },
    };
  }

  /** @param {number} query @param {import('web-tree-sitter').QueryCapture} found @param {Map<number, number>} numbers */
  capture(query, { name, node }, numbers) {
    const number = numbers.get(node.id);
    if (!number) throw new Error(`a captured ${node.type} is not in the table of its tree`);
    return `${this.queries[query].captureNames.indexOf(name) + 1}:${number} `;
  }

  /** @param {number} id @param {number} number */
  nodeOf(id, number) {
    const kept = this.trees.get(id);
    if (!kept) return undefined;
    const { tree, numbers } = kept;
    if (number === 1) return { node: tree.rootNode, numbers };
    const cursor = tree.walk();
    cursor.gotoDescendant(number - 1);
    const node = cursor.currentNode;
    cursor.delete();
    return { node, numbers };
  }

  /** @param {number} id */
  drop(id) {
    this.trees.get(id)?.tree.delete();
    this.trees.delete(id);
  }

  /** Free every tree: a run is over. */
  dropTrees() {
    for (const id of [...this.trees.keys()]) this.drop(id);
  }
}
