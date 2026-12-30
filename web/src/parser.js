// The parser of the web variant: web-tree-sitter and the grammars the page carries, for `vim.treesitter` in the Lua VM.
//
// The sidecar binds the C library (`lua_tree_sitter`, standalone/treesitter.lua of docmap.nvim). Here the library is a
// second WebAssembly module, so every question about a node leaves the VM. Three things follow, and this file holds
// the page's half of each (the other half is the end of lua/host.lua):
//
//   * Positions. The engine cuts a source by bytes, web-tree-sitter counts UTF-16 units. The source is decoded here,
//     and for one that is not plain ASCII a table leads from each unit back to its byte. (Handing the bytes over as
//     Latin-1 would make both numbers the same, but it would show the grammar other characters: `grüße` is an
//     identifier, `grÃ¼Ã\x9fe` is not.)
//   * Identity. web-tree-sitter makes a new object for a node at every look, the engine compares nodes and keys tables
//     with them. A node has one number per tree here (`handle`), found by the id of the library, and Lua keeps one
//     table per number.
//   * Cost. The functions are C functions of the VM (`addFunction`) that push integers, not values wasmoon converts,
//     and one call answers for all children of a node; Lua keeps what it got.
//
// A function here never throws into the VM: an exception that is no Lua error would unwind the C frames of the VM. It
// answers nil and the message, and the host raises it.

import { Language, Parser, Query } from 'web-tree-sitter';

const ASCII = new TextDecoder('latin1');

/**
 * UTF-8 as text plus the way back: `at[i]` is the byte the UTF-16 unit `i` starts at (null: plain ASCII, the same
 * number). A byte that belongs to no character becomes a control character, one unit per byte: the C library steps over
 * it singly as an error, and a control character is what no identifier of a grammar takes either (U+FFFD would be one).
 * @param {Uint8Array} bytes
 * @returns {{ text: string, at: Uint32Array | null }}
 */
export function decodeSource(bytes) {
  const n = bytes.length;
  let i = 0;
  while (i < n && bytes[i] < 0x80) i++;
  if (i === n) return { text: ASCII.decode(bytes), at: null };
  const units = new Uint16Array(n);
  const at = new Uint32Array(n + 1);
  let u = 0;
  for (i = 0; i < n; ) {
    const b = bytes[i];
    let size = b < 0x80 ? 1 : b >= 0xc2 && b < 0xe0 ? 2 : b >= 0xe0 && b < 0xf0 ? 3 : b >= 0xf0 && b < 0xf5 ? 4 : 0;
    let cp = size === 1 ? b : size === 2 ? b & 0x1f : size === 3 ? b & 0x0f : b & 0x07;
    for (let k = 1; k < size; k++) {
      const next = i + k < n ? bytes[i + k] : 0;
      if ((next & 0xc0) !== 0x80) size = 0;
      else cp = (cp << 6) | (next & 0x3f);
    }
    // Overlong forms, surrogates and what lies above the last character are no characters either.
    if (size === 0 || (size === 3 && (cp < 0x800 || (cp >= 0xd800 && cp < 0xe000))) || (size === 4 && (cp < 0x10000 || cp > 0x10ffff))) {
      size = 1;
      cp = 1;
    }
    at[u] = i;
    if (cp < 0x10000) units[u++] = cp;
    else {
      units[u++] = 0xd800 + ((cp - 0x10000) >> 10);
      at[u] = i;
      units[u++] = 0xdc00 + ((cp - 0x10000) & 0x3ff);
    }
    i += size;
  }
  at[u] = n;
  return { text: new TextDecoder('utf-16le', { ignoreBOM: true }).decode(units.subarray(0, u)), at: at.subarray(0, u + 1) };
}

/** The type of a node and whether it is named, as one number. @param {any} node */
const kindOf = (node) => node.typeId * 2 + (node.isNamed ? 1 : 0);

/** Where `step` goes; the numbers are those of host.lua. */
const STEPS = ['parent', 'nextSibling', 'previousSibling', 'nextNamedSibling', 'previousNamedSibling'];

class ParsedTree {
  /** @param {any} tree @param {Uint32Array | null} at */
  constructor(tree, at) {
    this.tree = tree;
    this.at = at;
    /** @type {any[]} */
    this.nodes = [];
    /** @type {Map<number, number>} */
    this.handles = new Map();
  }

  /** The number of a node, the same for every object that stands for it. @param {any} node */
  handle(node) {
    let h = this.handles.get(node.id);
    if (h === undefined) {
      h = this.nodes.push(node) - 1;
      this.handles.set(node.id, h);
    }
    return h;
  }

  /** Row, column and offset of a place, in bytes. @param {{ row: number, column: number }} point @param {number} index */
  place(point, index) {
    if (!this.at) return [point.row, point.column, index];
    const byte = this.at[index];
    return [point.row, byte - this.at[index - point.column], byte];
  }
}

export class WebParser {
  /** @param {Map<string, any>} languages @param {Record<string, string>} failed */
  constructor(languages, failed) {
    this.languages = languages;
    /** The grammars the page carries and could not load, with the reason. */
    this.failed = failed;
    this.parser = new Parser();
    /** @type {Map<number, ParsedTree>} */
    this.trees = new Map();
    this.nextTree = 1;
    /** @type {{ query: any }[]} */
    this.queries = [];
    /** @type {Map<string, number>} */
    this.queryIds = new Map();
  }

  /**
   * @param {{ runtime: Uint8Array, grammars: Record<string, Uint8Array> }} parts the WASM of web-tree-sitter and of
   *   each grammar
   */
  static async create({ runtime, grammars }) {
    await Parser.init({ wasmBinary: runtime, locateFile: (/** @type {string} */ name) => `embedded:${name}` });
    /** @type {Record<string, string>} */
    const failed = {};
    /** @type {Map<string, any>} */
    const languages = new Map();
    const loaded = await Promise.allSettled(Object.values(grammars).map((bytes) => Language.load(bytes)));
    Object.keys(grammars).forEach((name, i) => {
      const got = loaded[i];
      if (got.status === 'fulfilled') languages.set(name, got.value);
      else failed[name] = String(got.reason);
    });
    return new WebParser(languages, failed);
  }

  /** @param {string} lang */
  language(lang) {
    const language = this.languages.get(lang);
    if (!language) throw new Error(`web variant: no grammar for '${lang}'`);
    return language;
  }

  /** @param {string} lang @param {Uint8Array} bytes @returns {number} the number of the tree */
  parse(lang, bytes) {
    this.parser.setLanguage(this.language(lang));
    const { text, at } = decodeSource(bytes);
    const tree = this.parser.parse(text);
    if (!tree) throw new Error(`web variant: ${lang} gave no tree`);
    const id = this.nextTree++;
    this.trees.set(id, new ParsedTree(tree, at));
    return id;
  }

  /** @param {number} id */
  tree(id) {
    const tree = this.trees.get(id);
    if (!tree) throw new Error('web variant: this tree is gone');
    return tree;
  }

  /** @param {number} id @returns {number[]} handle, kind */
  root(id) {
    const tree = this.tree(id);
    const node = tree.tree.rootNode;
    return [tree.handle(node), kindOf(node)];
  }

  /** All children in one answer: handle, kind and field (0: none) of each. @param {number} id @param {number} h */
  children(id, h) {
    const tree = this.tree(id);
    /** @type {number[]} */
    const out = [];
    const cursor = tree.nodes[h].walk();
    try {
      for (let more = cursor.gotoFirstChild(); more; more = cursor.gotoNextSibling()) {
        const node = cursor.currentNode;
        out.push(tree.handle(node), kindOf(node), cursor.currentFieldId);
      }
    } finally {
      cursor.delete();
    }
    return out;
  }

  /** @param {number} id @param {number} h @returns {number[]} row, column, byte of the start and of the end */
  span(id, h) {
    const tree = this.tree(id);
    const node = tree.nodes[h];
    return [...tree.place(node.startPosition, node.startIndex), ...tree.place(node.endPosition, node.endIndex)];
  }

  /** @param {number} id @param {number} h @param {number} way index into STEPS @returns {number[]} handle, kind; empty: none */
  step(id, h, way) {
    const tree = this.tree(id);
    const node = tree.nodes[h][STEPS[way]];
    return node ? [tree.handle(node), kindOf(node)] : [];
  }

  /** @param {string} lang @param {string} pattern @returns {number} the number of the query, one per text */
  query(lang, pattern) {
    const key = `${lang}\n${pattern}`;
    let id = this.queryIds.get(key);
    if (id === undefined) {
      id = this.queries.push({ query: new Query(this.language(lang), pattern) }) - 1;
      this.queryIds.set(key, id);
    }
    return id;
  }

  /** The captures below a node in their order: id (from 1), handle and kind of each. */
  captures(/** @type {number} */ q, /** @type {number} */ id, /** @type {number} */ h) {
    const tree = this.tree(id);
    const { query } = this.queries[q];
    const out = [];
    for (const { name, node } of query.captures(tree.nodes[h])) {
      out.push(query.captureNames.indexOf(name) + 1, tree.handle(node), kindOf(node));
    }
    return out;
  }

  /** The matches below a node: number of the pattern (from 1), number of captures, then the captures as above. */
  matches(/** @type {number} */ q, /** @type {number} */ id, /** @type {number} */ h) {
    const tree = this.tree(id);
    const { query } = this.queries[q];
    const out = [];
    for (const { patternIndex, captures } of query.matches(tree.nodes[h])) {
      out.push(patternIndex + 1, captures.length);
      for (const { name, node } of captures) out.push(query.captureNames.indexOf(name) + 1, tree.handle(node), kindOf(node));
    }
    return out;
  }

  /** @param {number} id */
  free(id) {
    this.trees.get(id)?.tree.delete();
    this.trees.delete(id);
  }

  /** Give back every tree: after a run nothing of it is asked for again. */
  freeAll() {
    for (const id of [...this.trees.keys()]) this.free(id);
  }

  /**
   * The functions as the global table `__web_ts` of the VM.
   * @param {any} lua the engine of wasmoon
   */
  install(lua) {
    const api = lua.global.lua;
    const m = api.module;
    /** @param {number} L @param {number} i */
    const int = (L, i) => m._lua_tonumberx(L, i, 0);
    /** @param {number} L @param {number} i @returns {Uint8Array} the bytes of a string, valid during the call */
    const bytes = (L, i) => {
      const at = m._lua_tolstring(L, i, 0);
      return m.HEAPU8.subarray(at, at + Number(m._lua_rawlen(L, i)));
    };
    const utf8 = new TextDecoder();
    const text = (/** @type {number} */ L, /** @type {number} */ i) => utf8.decode(bytes(L, i));
    /** @param {number} L @param {number[]} list */
    const pushAll = (L, list) => {
      for (const n of list) m._lua_pushinteger(L, BigInt(n));
      return list.length;
    };
    /** @param {number} L @param {any[]} list @param {(value: any) => void} push */
    const pushList = (L, list, push) => {
      m._lua_createtable(L, list.length, 0);
      for (let i = 0; i < list.length; i++) {
        push(list[i]);
        m._lua_rawseti(L, -2, BigInt(i + 1));
      }
      return 1;
    };
    const pushInts = (/** @type {number} */ L, /** @type {number[]} */ list) => pushList(L, list, (n) => m._lua_pushinteger(L, BigInt(n)));
    const pushNames = (/** @type {number} */ L, /** @type {(string | null)[]} */ list) =>
      pushList(L, list, (s) => (s === null || s === undefined ? m._lua_pushboolean(L, 0) : api.lua_pushstring(L, s)));

    /** @type {Record<string, (L: number) => number>} */
    const functions = {
      has: (L) => {
        m._lua_pushboolean(L, this.languages.has(text(L, 1)) ? 1 : 0);
        return 1;
      },
      // The names behind the numbers, once per language: the types (from 0) and the fields (from 0, 0 is none).
      types: (L) => pushNames(L, this.language(text(L, 1)).types),
      fields: (L) => pushNames(L, this.language(text(L, 1)).fields),
      parse: (L) => pushAll(L, [this.parse(text(L, 1), bytes(L, 2))]),
      free: (L) => {
        this.free(int(L, 1));
        return 0;
      },
      root: (L) => pushAll(L, this.root(int(L, 1))),
      children: (L) => pushInts(L, this.children(int(L, 1), int(L, 2))),
      span: (L) => pushAll(L, this.span(int(L, 1), int(L, 2))),
      step: (L) => pushAll(L, this.step(int(L, 1), int(L, 2), int(L, 3))),
      query: (L) => pushAll(L, [this.query(text(L, 1), text(L, 2))]),
      capture_names: (L) => pushNames(L, this.queries[int(L, 1)].query.captureNames),
      captures: (L) => pushInts(L, this.captures(int(L, 1), int(L, 2), int(L, 3))),
      matches: (L) => pushInts(L, this.matches(int(L, 1), int(L, 2), int(L, 3))),
    };
    const L0 = lua.global.address;
    m._lua_createtable(L0, 0, Object.keys(functions).length);
    for (const [name, fn] of Object.entries(functions)) {
      const pointer = m.addFunction((/** @type {number} */ L) => {
        try {
          return fn(L);
        } catch (err) {
          m._lua_settop(L, 0);
          m._lua_pushnil(L);
          api.lua_pushstring(L, String(err instanceof Error ? err.message : err));
          return 2;
        }
      }, 'ii');
      m._lua_pushcclosure(L0, pointer, 0);
      api.lua_setfield(L0, -2, name);
    }
    api.lua_setglobal(L0, '__web_ts');
  }
}
