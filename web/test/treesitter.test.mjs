// The parser of the page (src/treesitter.js and `standalone.treesitter` in src/lua/host.lua): the facts per function it
// gives a map, and the methods of a node where they are easy to get wrong.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { GRAMMARS } from '../src/embedded.js';
import { decodeSource } from '../src/treesitter.js';
import { fixtureFiles, newEngine, newParser, web } from './helpers.mjs';

const ROOT = '/w/p1/languages';
let engine;
before(async () => {
  engine = await newEngine({ treesitter: await newParser() });
});
after(() => engine.close());

/** Run Lua in the VM; `root(src, lang)` is there. The answer is a string. */
const lua = (code) =>
  engine.lua.doStringSync(`
    local function root(src, lang) return vim.treesitter.get_string_parser(src, lang or "lua"):parse()[1]:root() end
    ${code}`);

test('a map has the functions, the calls and the complexity of every language the page carries', () => {
  const files = fixtureFiles(join(web, 'test', 'fixtures', 'languages'));
  engine.mount(Object.fromEntries(Object.entries(files).map(([rel, bytes]) => [`${ROOT}/${rel}`, bytes])));
  const run = engine.generate({ root: ROOT, argv: ['--lenient'] });
  assert.equal(run.code, 0, run.payload);
  const map = JSON.parse(new TextDecoder().decode(engine.fs.readFile(`${ROOT}/docs/map/module_map.json`)));
  const functions = map.nodes.flatMap((n) => (n.functions ?? []).map((f) => [n.source, f.name, f.line, f.line_end, f.complexity]));
  assert.deepEqual(functions, [
    ['lua/languages/init.lua', 'trim', 9, 11, 1],
    ['lua/languages/init.lua', 'M.greet', 15, 20, 3],
    ['src/plain.js', 'double', 2, 4, 1],
    ['src/plain.js', 'fourfold', 7, 10, 2],
    ['src/typed.ts', 'total', 4, 8, 2],
    ['src/view.tsx', 'Sum', 4, 6, 2],
  ]);
  const calls = map.edges.filter((e) => e.kind === 'call').map((e) => `${e.from_fn} -> ${e.to_fn}`);
  assert.deepEqual(calls, ['M.greet -> trim', 'fourfold -> double', 'total -> double', 'Sum -> total']);
  assert.equal(engine.treesitter.trees.size, 0, 'no tree outlives the run');
});

test('the engine says which grammars are loaded', () => {
  const { languages } = JSON.parse(engine.capabilities().payload);
  assert.deepEqual(languages.filter((l) => l.grammar_loaded === true).map((l) => l.grammar), Object.keys(GRAMMARS));
  assert.ok(languages.some((l) => l.grammar_loaded === false), 'the others say that theirs is missing');
});

test('positions are bytes, whatever the source is made of', () => {
  // "ü" is two bytes and one UTF-16 unit, "𝄞" four and two, a byte order mark three and one.
  for (const text of ['x', 'ü', '–', '𝄞', 'aü–𝄞z']) {
    const out = lua(`
      local src = "\\xef\\xbb\\xbflocal s = '${text}'\\nlocal after = 1 -- ${text}\\n"
      local out = {}
      for _, node in vim.treesitter.query.parse("lua", "[(string) (comment) (identifier)] @c"):iter_captures(root(src)) do
        local sr, sc, sb, er, ec, eb = node:range(true)
        assert(src:sub(sb + 1, eb) == vim.treesitter.get_node_text(node, src))
        local line = src:sub(1, sb):match("[^\\n]*$")
        assert(#line == sc, "the column is in bytes")
        assert(select("#", node:range()) == 4 and select(3, node:range()) == er and select(4, node:range()) == ec)
        out[#out + 1] = sr .. vim.treesitter.get_node_text(node, src)
      end
      return table.concat(out, "|")`);
    assert.equal(out, `0s|0'${text}'|1after|1-- ${text}`);
  }
});

test('a source that is not UTF-8 is read byte by byte', () => {
  assert.equal(lua(String.raw`local src = "local s = '\xe9\xe8' -- \xfc\0x\nf()"
    local n = 0
    for _, node in vim.treesitter.query.parse("lua", "(function_call) @c"):iter_captures(root(src)) do
      n = n + 1; assert(vim.treesitter.get_node_text(node, src) == "f()")
    end
    return tostring(n)`), '1');
  assert.deepEqual(decodeSource(new Uint8Array([0x61, 0xe9, 0x62])), { text: 'aéb', at: null });
  assert.deepEqual([...decodeSource(new TextEncoder().encode('ü𝄞x')).at], [0, 2, 4, 6, 7]);
});

test('a node is one object, and knows its parent, its children and its siblings', () => {
  assert.equal(lua(`
    local tree = vim.treesitter.get_string_parser("f(a, b)", "lua"):parse()[1]
    local call = tree:root():named_child(0)
    local args = call:field("arguments")[1]
    assert(tree:root() == tree:root() and args:parent() == call and tree:root():parent() == nil)
    assert(({ [args] = true })[call:field("arguments")[1]], "a node can be a key")
    assert(call:field("name")[1]:type() == "identifier" and #call:field("no_such") == 0)
    assert(args:child_count() == 5 and args:named_child_count() == 2)
    assert(args:child(0):type() == "(" and not args:child(0):named() and args:child(5) == nil)
    local a, b = args:named_child(0), args:named_child(1)
    assert(a:next_named_sibling() == b and b:prev_named_sibling() == a and a:prev_named_sibling() == nil)
    assert(a:next_sibling():type() == "," and b:prev_sibling() == a:next_sibling() and b:next_named_sibling() == nil)
    assert(a:id() == args:named_child(0):id() and a:id() ~= b:id())
    local seen = {}
    for child, field in call:iter_children() do seen[#seen + 1] = child:type() .. "=" .. tostring(field) end
    return table.concat(seen, " ")`), 'identifier=name arguments=arguments');
});

test('a query below a node stays below it, and groups the captures of a match', () => {
  assert.equal(lua(`
    local src = "local function a() x() end local function b() y() z() end"
    local r = root(src)
    local calls = vim.treesitter.query.parse("lua", "(function_call name: (_) @callee) @call")
    assert(calls.captures[1] == "callee" and calls.captures[2] == "call")
    local out = {}
    for id, node in calls:iter_captures(r:named_child(1), src) do
      out[#out + 1] = calls.captures[id] .. ":" .. vim.treesitter.get_node_text(node, src)
    end
    for pattern, match in calls:iter_matches(r:named_child(0), src) do
      out[#out + 1] = pattern .. vim.treesitter.get_node_text(match[1][1], src) .. vim.treesitter.get_node_text(match[2][1], src)
    end
    return table.concat(out, " ")`), 'call:y() callee:y call:z() callee:z 0xx()');
});

test('a tree the page has dropped still answers a query, with the same nodes', () => {
  assert.equal(lua(`
    local first = root("first()")
    local call = first:named_child(0)
    for i = 1, 20 do root("other" .. i .. "()") end
    for _, node in vim.treesitter.query.parse("lua", "(function_call) @c"):iter_captures(first) do
      assert(node == call)
      return "found"
    end`), 'found');
  assert.ok(engine.treesitter.trees.size <= 8);
  engine.treesitter.dropTrees();
});

test('a grammar the page lacks and a pattern that is no query are errors the engine can catch', () => {
  assert.match(lua('local ok, err = pcall(vim.treesitter.get_string_parser, "", "rust") return tostring(ok) .. err'), /^falseweb variant: no grammar for 'rust'/);
  assert.match(lua('local ok, err = pcall(vim.treesitter.query.parse, "lua", "(no_such_node) @x") return tostring(ok) .. err'), /^false.*no_such_node/);
  assert.equal(lua('return tostring(vim.treesitter.language.add("rust")) .. tostring(vim.treesitter.language.add("tsx"))'), 'falsetrue');
});
