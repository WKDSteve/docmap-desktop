// The comparison with the newest sidecar: the engine in the VM writes the same bytes as the binary the desktop app runs.
//
//   DOCMAP_WEB_SIDECAR=<path to docmap-x86_64-pc-windows-msvc.exe> [DOCMAP_TS_DIR=<folder of its grammars>]
//     node --test test/sidecar-compare.test.mjs
//
// The sidecar is a rolling release (`standalone-latest`), so it is not the commit of engine.lock. What is compared is
// therefore the host, not the pin: the Lua sources are bundled at the commit the binary says it was built from
// (`--capabilities`, `build.commit`; the checkout of docmap.nvim must have it), and both map the same folder. Twice:
// without a parser on either side, and with the parser of the page against the grammars of the release (`DOCMAP_TS_DIR`).
// Without the variables a test is skipped (a machine without the binary).
//
// CI runs it as a warning and not as a gate: that release moves without a change here, so red means the *next* move of
// engine.lock needs work in the page's host. The gate for the pinned commit is engine-golden.test.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { bundle, checkout, readLock } from '../engine-bundle.mjs';
import { nativeOutput, notInPage, pageOutput, sidecar } from '../engine-golden.mjs';
import { GRAMMARS } from '../src/grammars.js';
import { fixtureFiles, newEngine, newParsingEngine } from './helpers.mjs';

const SIDECAR = process.env.DOCMAP_WEB_SIDECAR;
const TS_DIR = process.env.DOCMAP_TS_DIR;
const noSidecar = SIDECAR ? false : 'DOCMAP_WEB_SIDECAR is not set';

/** What the binary says of itself, and the sources of its commit. */
function ofSidecar() {
  const caps = JSON.parse(sidecar(SIDECAR, ['--capabilities']));
  const short = caps.build?.commit;
  assert.match(String(short), /^[0-9a-f]{7,40}$/, 'the binary names the commit it was built from');
  const engineDir = checkout('DOCMAP_ENGINE_DIR', 'docmap.nvim');
  const commit = execFileSync('git', ['-C', engineDir, 'rev-parse', `${short}^{commit}`], { encoding: 'utf8' }).trim();
  return { caps, sources: bundle({ lock: { ...readLock(), commit } }) };
}

/** The files of both maps, byte for byte. */
function sameFiles(page, native) {
  for (const [file, bytes] of Object.entries(native.files)) {
    // Compared as text first: a difference then shows as lines, not as two megabytes of numbers.
    if (!bytes.equals(page.files[file])) assert.equal(page.files[file].toString('utf8'), bytes.toString('utf8'), `${file} differs from the sidecar's`);
  }
}

test('without a parser the engine in the VM writes what the sidecar writes, byte for byte', { skip: noSidecar }, async () => {
  const { caps, sources } = ofSidecar();
  const engine = await newEngine({ bundle: sources });
  try {
    // What the two say about themselves: the same schema, the same routes, the same languages.
    const own = JSON.parse(engine.capabilities().payload);
    assert.equal(own.schema, caps.schema);
    assert.deepEqual(own.routes, caps.routes);
    assert.deepEqual(own.languages.map((l) => l.name), caps.languages.map((l) => l.name));

    const native = nativeOutput(SIDECAR, caps.routes);
    const page = pageOutput(engine, fixtureFiles(), caps.routes);
    sameFiles(page, native);

    // The routes: what reads the folder answers the same; what needs git is unavailable on both sides (the binary
    // asks a git that finds no repository, the page has no git to ask).
    for (const [route, inVm] of Object.entries(page.answers)) {
      if (notInPage(route)) {
        // The binary carries rules.nvim and runtime-analysis.nvim (about 300 KB of a store a browser never has), the
        // page does not: it must say "not available", never invent an answer.
        assert.notEqual(inVm.available, true, `${route} has nothing behind it in the page`);
        continue;
      }
      const want = native.answers[route];
      if (!want) continue;
      assert.equal(inVm.available, want.available, `${route}: available`);
      if (want.available !== false) assert.deepEqual(inVm, want, route);
    }
  } finally {
    engine.close();
  }
});

/** Beside the fixture (Lua, one JavaScript file): the other two languages, and what tells bytes from characters. */
const PARSED = {
  'lua/sample/count.ts': '/** Zählt „ä“ 🎉 */\nexport function zähle(wörter: string[], leer = "é"): number {\n  return wörter.length > 1 && leer ? wörter.length : hilf(leer);\n}\nconst hilf = (s: string) => (s === "🎉" ? 1 : 2);\nexport function nach() { return hilf("ü"); }\n',
  'lua/sample/View.tsx': 'import { nach } from "./count";\n/** Ein Feld */\nexport function View(props: { ä: string }) {\n  const n = nach();\n  return props.ä ? <b title="ü">{nach()}</b> : <i>{n}</i>;\n}\nexport default class Box { run(q: number) { while (q) { q--; } return View({ ä: "x" }); } }\n',
  // Bytes that are no UTF-8, a mark at the start, and a file that does not parse.
  'lua/sample/latin.js': Buffer.concat([Buffer.from('// caf'), Buffer.of(0xe9, 0x0a), Buffer.from('const caf'), Buffer.of(0xe9), Buffer.from(' = 1;\nexport function bad(a) { return a; }\nexport function good() { return bad(2) ?? 1; }\n')]),
  'lua/sample/marked.lua': '\ufeff---@module "sample.marked"\n---@brief ü\nlocal M = {}\n---Tut ü.\nfunction M.tu(x) local s = "ü🎉" if x and s then return M.zu(s) end end\nfunction M.zu(y) return y end\r\nreturn M\r\n',
  'lua/sample/broken.lua': '---@module "sample.broken"\n---@brief Does not parse.\nlocal M = {}\nfunction M.fine() return 1 end\nfunction M.torn( return end\nreturn M\n',
};

/** The one thing the standalone engine answers otherwise than Neovim and the page: see the test below. */
const FOUR_NUMBER_RANGE = `
  local Node = getmetatable(vim.treesitter.get_string_parser("", "lua"):parse()[1]:root())
  local range = Node.range
  Node.range = function(node) return range(node) end
`;

test('with the parser of the page it writes what the sidecar writes with its grammars', {
  skip: noSidecar || (TS_DIR && existsSync(TS_DIR) ? false : 'DOCMAP_TS_DIR is not set'),
}, async (t) => {
  const { sources } = ofSidecar();
  const files = { ...fixtureFiles(), ...Object.fromEntries(Object.entries(PARSED).map(([rel, content]) => [rel, new Uint8Array(Buffer.from(content))])) };
  const caps = JSON.parse(sidecar(SIDECAR, ['--capabilities'], undefined, TS_DIR));
  for (const grammar of GRAMMARS) assert.equal(caps.languages.find((l) => l.grammar === grammar).grammar_loaded, true, `the sidecar has ${grammar}`);
  const native = nativeOutput(SIDECAR, [], { grammars: TS_DIR, files: PARSED });

  const engine = await newParsingEngine({ bundle: sources });
  const page = pageOutput(engine, files, []);
  engine.close();
  const facts = JSON.parse(page.files['module_map.json']);
  assert.ok(facts.edges.filter((e) => e.kind === 'call').length >= 6, 'there is something to compare');
  if (native.files['module_map.json'].equals(page.files['module_map.json'])) {
    sameFiles(page, native);
    return;
  }
  // standalone/treesitter.lua of docmap.nvim answers `node:range(true)` with four numbers where Neovim and the page give
  // six. core/spec_scan.lua cuts the names of a spec with it, so the sidecar finds no function "by name in TESTS"
  // (`tested`, and what is counted from it). With the same four numbers the page writes the same bytes; the day the
  // sidecar is mended this branch is no longer taken.
  t.diagnostic('the sidecar still answers node:range(true) with four numbers (no function is "tested")');
  const same = await newParsingEngine({ bundle: sources });
  same.lua.doStringSync(FOUR_NUMBER_RANGE);
  sameFiles(pageOutput(same, files, []), native);
  same.close();
});
