// The parser of the page behind `vim.treesitter`: the traps between web-tree-sitter and the engine (bytes and UTF-16
// units, one table per node), the facts per function of a map, and what happens when a grammar is missing.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parserParts } from '../build.mjs';
import { WorkerClient } from '../src/client.js';
import { GRAMMARS } from '../src/grammars.js';
import { WebParser, decodeSource } from '../src/parser.js';
import { engineBundle, fixtureFiles, inProcessWorker, newEngine, newParsingEngine, web } from './helpers.mjs';

const ROOT = '/w/p1/sample';
const HOST = readFileSync(join(web, 'src', 'lua', 'host.lua'), 'utf8');

/** The map of `files` (path -> text), by the node's path. */
async function mapOf(files, engine) {
  engine ??= await newParsingEngine();
  engine.mount(Object.fromEntries(Object.entries(files).map(([rel, content]) => [`${ROOT}/${rel}`, content])));
  const run = engine.generate({ root: ROOT, argv: ['--lenient'] });
  assert.equal(run.code, 0, run.payload);
  const map = JSON.parse(new TextDecoder().decode(engine.fs.readFile(`${ROOT}/docs/map/module_map.json`)));
  engine.close();
  const functions = Object.fromEntries(map.nodes.map((n) => [n.source, (n.functions ?? []).map((f) => [f.name, f.line, f.complexity])]));
  const calls = map.edges.filter((e) => e.kind === 'call').map((e) => `${e.from_fn} -> ${e.to_fn} (${e.line})`).sort();
  return { map, functions, calls };
}

/** What a chunk of Lua gives in the VM of a parsing engine. */
async function inVm(chunk) {
  const engine = await newParsingEngine();
  try {
    return engine.lua.doStringSync(chunk);
  } finally {
    engine.close();
  }
}

test('a map made with the parser has the functions, their complexity and their calls', async () => {
  const { map, functions, calls } = await mapOf(fixtureFiles());
  assert.deepEqual(functions['lua/sample/init.lua'], [['M.greet', 14, 1], ['M.count', 21, 1]]);
  assert.deepEqual(functions['lua/sample/util.lua'], [['M.trim', 9, 1], ['M.join', 17, 2]]);
  assert.deepEqual(calls, ['M.greet -> M.join (16)', 'M.greet -> M.trim (16)']);
  // The spec names `sample.greet` and nothing else: a name is cut out of its file, not the rest of the file from there.
  const tested = map.nodes.flatMap((n) => n.functions ?? []).filter((f) => f.tested);
  assert.deepEqual(tested.map((f) => f.name), ['M.greet']);
});

test('JavaScript, TypeScript and TSX have theirs too, with the calls between files', async () => {
  const { functions, calls } = await mapOf({
    'src/a.js': 'export function pick(a, b) {\n  return a && b ? a : b;\n}\n',
    'src/b.ts': "import { pick } from './a.js';\nexport function twice(n: number): number {\n  if (n > 1) return pick(n, 2);\n  return n;\n}\n",
    'src/c.tsx': "import { twice } from './b';\nexport function View(p: { n: number }) {\n  return <b title=\"x\">{twice(p.n)}</b>;\n}\n",
  });
  assert.deepEqual(functions, { 'src/a.js': [['pick', 1, 3]], 'src/b.ts': [['twice', 2, 2]], 'src/c.tsx': [['View', 2, 1]], ...without(functions, ['src/a.js', 'src/b.ts', 'src/c.tsx']) });
  assert.deepEqual(calls, ['View -> twice (3)', 'twice -> pick (3)']);
});

const without = (object, keys) => Object.fromEntries(Object.entries(object).filter(([k]) => !keys.includes(k)));

test('characters of two, three and four bytes before and inside a name move nothing', async () => {
  const { map, functions, calls } = await mapOf({
    'src/a.ts': '/* äöü „“ 🎉 */ export function grüße(名前: string) { return zahl(名前) + "🎉"; }\nconst zahl = (x: string) => x.length;\nexport function danach() { return zahl("é"); }\n',
  });
  assert.deepEqual(functions['src/a.ts'].map((f) => f[0]).sort(), ['danach', 'grüße', 'zahl']);
  assert.deepEqual(calls, ['danach -> zahl (3)', 'grüße -> zahl (1)']);
  const node = map.nodes.find((n) => n.source === 'src/a.ts');
  assert.equal(node.functions.find((f) => f.name === 'grüße').signature, 'grüße(名前: string)');
});

test('a source is decoded with the way back to its bytes', () => {
  const plain = decodeSource(Buffer.from('local x'));
  assert.deepEqual(plain, { text: 'local x', at: null });
  const { text, at } = decodeSource(Buffer.from('\ufeffaä„🎉z'));
  assert.equal(text, '\ufeffaä„🎉z', 'the mark at the start stays: the parser steps over it, the engine counts its bytes');
  assert.deepEqual([...at], [0, 3, 4, 6, 9, 9, 13, 14]);
  // Bytes that are no character: one unit each, so what follows keeps its place.
  const broken = decodeSource(Uint8Array.of(0x61, 0xe9, 0x20, 0xc3, 0xed, 0xa0, 0x80, 0xc0, 0x80, 0xf0, 0x9f, 0x7a));
  assert.equal(broken.text, 'a\x01 \x01\x01\x01\x01\x01\x01\x01\x01z');
  assert.deepEqual([...broken.at], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('a node is one table: it compares, keys a table, and answers in bytes as in Neovim', async () => {
  const got = await inVm(`
    local src = 'local a = "ü"  -- ä\\nlocal function grün(b, c) return b end\\n'
    local root = vim.treesitter.get_string_parser(src, "lua"):parse()[1]:root()
    local out = {}
    local function add(...) out[#out + 1] = table.concat({ ... }, " ") end
    local text = function(n) return vim.treesitter.get_node_text(n, src) end
    local comment, fn = root:child(1), root:named_child(2)
    add(tostring(rawequal(root:child(1), comment)), tostring(comment:parent() == root), tostring(comment == fn))
    local seen = { [fn] = "keyed" }
    add(seen[comment:next_sibling()], tostring(fn:prev_sibling() == comment), tostring(root:parent()), tostring(root:child(9)))
    add(comment:type(), text(comment), table.concat({ comment:start() }, ","), table.concat({ comment:end_() }, ","))
    add(table.concat({ fn:range() }, ","), table.concat({ fn:range(true) }, ","))
    add(text(fn:field("name")[1]), #fn:field("name"), #fn:field("nothing"), fn:child_count(), fn:named_child_count())
    local params = fn:field("parameters")[1]
    add(params:child(0):type(), tostring(params:child(0):named()), tostring(params:named_child(0):named()), text(params:named_child(1)))
    add(tostring(params:named_child(0):next_named_sibling() == params:named_child(1)), tostring(params:named_child(1):prev_named_sibling() == params:named_child(0)))
    for child, field in fn:iter_children() do out[#out] = out[#out] .. " " .. child:type() .. "=" .. tostring(field) end
    add(tostring(fn:id() == comment:next_sibling():id()), tostring(fn:id() == comment:id()), type(fn:id()))
    local q = vim.treesitter.query.parse("lua", "(function_declaration name: (_) @name parameters: (parameters (identifier) @p)) @fn")
    add(table.concat(q.captures, ","))
    for id, node in q:iter_captures(root, src) do out[#out] = out[#out] .. " " .. q.captures[id] .. ":" .. text(node):sub(1, 5) end
    for pattern, match in q:iter_matches(root, src, 0, -1, { all = true }) do add(pattern, text(match[1][1]), text(match[2][1]), tostring(match[3][1] == fn)) end
    add(vim.treesitter.get_string_parser("local x = 1 ? ?", "lua"):parse()[1]:root():child(1):type())
    return table.concat(out, "\\n")
  `);
  assert.deepEqual(got.split('\n'), [
    'true true false',
    'keyed true nil nil',
    'comment -- ä 0,16,16 0,21,21',
    '1,0,1,39 1,0,22,1,39,61',
    'grün 1 0 6 3',
    '( false true c',
    'true true local=nil function=nil identifier=name parameters=parameters block=body end=nil',
    'true false string',
    'name,p,fn fn:local fn:local name:grün name:grün p:b p:c',
    '1 grün b true',
    '1 grün c true',
    'ERROR',
  ]);
});

test('a tree is given back when Lua drops it, and every tree when the engine has answered', async () => {
  const engine = await newParsingEngine();
  engine.lua.doStringSync('kept = vim.treesitter.get_string_parser("return 1", "lua"):parse()[1]');
  engine.lua.doStringSync('vim.treesitter.get_string_parser("return 2", "lua"):parse()');
  assert.equal(engine.parser.trees.size, 2);
  engine.lua.doStringSync('collectgarbage() collectgarbage()');
  assert.equal(engine.parser.trees.size, 1, 'the one still held stays');
  engine.capabilities();
  assert.equal(engine.parser.trees.size, 0);
  engine.close();
});

test('a language without a grammar and a query the grammar does not know raise in Lua, and the VM goes on', async () => {
  const got = await inVm(`
    local a, why = pcall(vim.treesitter.get_string_parser, "x", "rust")
    local b, wrong = pcall(vim.treesitter.query.parse, "lua", "(no_such_node) @x")
    return tostring(a) .. "|" .. why .. "|" .. tostring(b) .. "|" .. tostring(type(wrong) == "string" and #wrong > 0) .. "|" ..
      tostring(vim.treesitter.language.add("rust")) .. "|" .. tostring(vim.treesitter.language.add("lua")) .. "|" ..
      vim.treesitter.get_string_parser("return 1", "lua"):parse()[1]:root():child(0):type()
  `);
  assert.equal(got, "false|web variant: no grammar for 'rust'|false|true|false|true|return_statement");
});

test('every method the engine calls on a node is there', async () => {
  // The methods of Neovim's TSNode. The engine wraps much of what it does with a node in pcall, so one that is missing
  // would show as a map with less in it, never as an error.
  const TSNODE = ['parent', 'next_sibling', 'prev_sibling', 'next_named_sibling', 'prev_named_sibling', 'iter_children', 'field', 'child_count', 'child', 'named_child_count', 'named_children', 'named_child', 'child_with_descendant', 'start', 'end_', 'range', 'symbol', 'named', 'missing', 'extra', 'has_changes', 'has_error', 'sexpr', 'descendant_for_range', 'named_descendant_for_range', 'equal', 'byte_length', 'is_named'];
  const used = new Set();
  for (const [name, source] of Object.entries(engineBundle().modules)) {
    if (!name.startsWith('docmap.core') || name.includes('.render.')) continue;
    for (const m of source.matchAll(/[\w\])]:(\w+)\(/g)) if (TSNODE.includes(m[1])) used.add(m[1]);
  }
  assert.ok(used.size >= 12, [...used].join(' '));
  const got = await inVm(`
    local node = vim.treesitter.get_string_parser("return 1", "lua"):parse()[1]:root()
    local missing = {}
    for name in ("${[...used].join(' ')} type id"):gmatch("%S+") do if type(node[name]) ~= "function" then missing[#missing + 1] = name end end
    return table.concat(missing, " ")
  `);
  assert.equal(got, '');
});

test('the engine names the languages that have their grammar', async () => {
  const engine = await newParsingEngine();
  const { languages } = JSON.parse(engine.capabilities().payload);
  assert.deepEqual(languages.filter((l) => l.grammar_loaded === true).map((l) => l.grammar).sort(), [...GRAMMARS].sort());
  assert.equal(languages.find((l) => l.name === 'rust').grammar_loaded, false);
  engine.close();
});

test('a grammar that does not load is named, and the others stay', async () => {
  const { runtime, grammars } = parserParts();
  const parser = await WebParser.create({ runtime, grammars: { ...grammars, tsx: new Uint8Array([1, 2, 3]) } });
  assert.deepEqual([...parser.languages.keys()], ['lua', 'javascript', 'typescript']);
  assert.deepEqual(Object.keys(parser.failed), ['tsx']);
  const engine = await newEngine();
  engine.useParser(parser);
  const { functions } = await mapOf({ 'src/a.tsx': 'export function A() { return <b/>; }\n', 'src/b.ts': 'export function b() {}\n' }, engine);
  assert.deepEqual(functions['src/a.tsx'], []);
  assert.deepEqual(functions['src/b.ts'], [['b', 1, 1]]);
});

test('a parser after the first answer is refused: the modules of the engine are loaded by then', async () => {
  const engine = await newEngine();
  engine.capabilities();
  const parser = await WebParser.create(parserParts());
  assert.throws(() => engine.useParser(parser), /too late/);
  engine.close();
});

/** A client on a worker that was told a parser follows. */
async function announced() {
  const client = new WorkerClient(await inProcessWorker());
  await client.init({ bundle: engineBundle(), host: HOST, parser: true });
  return client;
}
const loaded = (answer) => JSON.parse(answer.payload).languages.filter((l) => l.grammar_loaded).length;
const copies = () => {
  const { runtime, grammars } = parserParts();
  return { runtime: new Uint8Array(runtime), grammars: Object.fromEntries(Object.entries(grammars).map(([k, v]) => [k, new Uint8Array(v)])) };
};

test('in the worker the engine waits for the parser it was told of, and the files of a project do not', async () => {
  const client = await announced();
  let answered = false;
  const caps = client.ask('capabilities').then((a) => {
    answered = true;
    return a;
  });
  assert.equal(await client.ask('mount', { root: ROOT, files: { 'a.lua': new Uint8Array([10]) }, mtimes: { 'a.lua': 1 } }), 1);
  assert.equal(answered, false, 'the engine answers with its parser or not at all yet');
  assert.deepEqual(await client.useParser(copies()), { languages: [...GRAMMARS], failed: {} });
  assert.equal(loaded(await caps), GRAMMARS.length);
  client.close();
});

test('in the worker a parser that does not come, or has no grammar that loads, leaves the engine without one', async () => {
  const none = await announced();
  let caps = none.ask('capabilities');
  await assert.rejects(none.useParser(null), /no parser/);
  assert.equal(loaded(await caps), 0);
  none.close();

  const broken = await announced();
  caps = broken.ask('capabilities');
  const said = await broken.useParser({ ...copies(), grammars: { lua: new Uint8Array([0]) } });
  assert.deepEqual([said.languages, Object.keys(said.failed)], [[], ['lua']]);
  assert.equal(loaded(await caps), 0);
  broken.close();
});
