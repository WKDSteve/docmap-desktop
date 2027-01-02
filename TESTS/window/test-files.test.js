import { test } from "node:test";
import assert from "node:assert/strict";

import { casesOf, cleanMessage, fileIndex, firstRedFolder, MAX_CASES, MAX_MESSAGE, MAX_MESSAGE_WHOLE, pathKey, rowMark, unlisted } from "../../src/lib/test-files.js";
import { testState } from "../../src/lib/test-state.js";

const chr = (n) => String.fromCharCode(n);
const kase = (file, more = {}) => ({ id: `${file}::case`, file, line: 3, status: "fail", message: "expected 1, got 2", name: "a case", duration_ms: 12.5, ...more });
const stateOf = (cases, local = {}, more = {}) =>
  testState(JSON.stringify({
    schema: "testing-export/1", kind: "repo", local_read: true,
    repo: { local: { verdict: "red", partial: false, stale: 0, ts: "2026-12-20T10:00:00Z", commit: null, ...local } },
    cases, cases_red: cases.length, ...more,
  }));

test("a path is compared part by part: either slash, no ./, one case where the system has one", () => {
  assert.equal(pathKey("TESTS\\Unit\\a_spec.lua", true), "tests/unit/a_spec.lua");
  assert.equal(pathKey("./TESTS//unit/a_spec.lua/", false), "TESTS/unit/a_spec.lua");
  assert.equal(pathKey("TESTS/A_spec.lua", false), "TESTS/A_spec.lua");
});

test("a path that leaves the project or names a drive is none of its files", () => {
  for (const p of ["../other/a.lua", "TESTS/../../a.lua", "C:\\repos\\a.lua", "", ".", null, 7]) assert.equal(pathKey(p, true), null, String(p));
});

test("a file carries its red cases and every folder above it their number", () => {
  const index = fileIndex(stateOf([kase("TESTS/a_spec.lua"), kase("TESTS/a_spec.lua"), kase("TESTS/deep/b_spec.lua"), kase("root_spec.lua")]), false);
  assert.deepEqual(rowMark(index, "TESTS/a_spec.lua", false), { count: 2, last: false });
  assert.deepEqual(rowMark(index, "TESTS", true), { count: 3, last: false });
  assert.deepEqual(rowMark(index, "TESTS/deep", true), { count: 1, last: false });
  assert.equal(rowMark(index, "lua", true), null);
  assert.equal(rowMark(index, "TESTS/c_spec.lua", false), null);
  assert.equal(index.below.get(""), 4);
});

test("under Windows the row and the export may differ in case and slash", () => {
  const cases = [kase("tests\\Unit\\A_Spec.lua")];
  assert.deepEqual(rowMark(fileIndex(stateOf(cases), true), "TESTS/unit/a_spec.lua", false), { count: 1, last: false });
  assert.deepEqual(rowMark(fileIndex(stateOf(cases), true), "Tests", true), { count: 1, last: false });
  // Where case tells files apart, another case is another file; the slash still is none.
  assert.equal(rowMark(fileIndex(stateOf(cases), false), "TESTS/unit/a_spec.lua", false), null);
  assert.deepEqual(rowMark(fileIndex(stateOf(cases), false), "tests/Unit/A_Spec.lua", false), { count: 1, last: false });
});

test("red found before a test file changed is the last known state, not the current one", () => {
  const index = fileIndex(stateOf([kase("TESTS/a_spec.lua")], { stale: 2 }), false);
  assert.deepEqual(rowMark(index, "TESTS/a_spec.lua", false), { count: 1, last: true });
  assert.equal(index.outdated, true);
  assert.equal(index.stale, 2);
});

test("a red case whose file no row leads to is counted, per folder shown", () => {
  const index = fileIndex(stateOf([kase("TESTS/a_spec.lua"), kase("TESTS/gone_spec.lua"), kase("TESTS/gone_spec.lua"), kase("removed/x_spec.lua")]), false);
  assert.equal(unlisted(index, "", ["TESTS", "lua", "README.md"]), 1, "removed/ is not listed at the top");
  assert.equal(unlisted(index, "TESTS", ["TESTS/a_spec.lua"]), 2);
  assert.equal(unlisted(index, "TESTS", ["TESTS/a_spec.lua", "TESTS/gone_spec.lua"]), 0);
  assert.equal(unlisted(index, "lua", ["lua/x.lua"]), 0);
  // A folder that only starts like another is not that folder.
  assert.equal(unlisted(fileIndex(stateOf([kase("TESTS2/a.lua")]), false), "TESTS", []), 0);
});

test("a case with a path that is none is counted apart and marks nothing", () => {
  const index = fileIndex(stateOf([kase("../outside_spec.lua"), kase("TESTS/a_spec.lua")]), false);
  assert.equal(index.astray, 1);
  assert.equal(index.below.get(""), 1);
});

test("cases the export counted and did not list are a number", () => {
  const index = fileIndex(stateOf([kase("TESTS/a_spec.lua")], {}, { cases_red: 40 }), false);
  assert.equal(index.omitted, 39);
});

test("a message loses escape sequences and control characters and is shortened", () => {
  const esc = chr(27);
  const raw = `${esc}[31mFAIL${esc}[0m one${chr(0)}${chr(7)} two${chr(0x202e)}\r\nsecond line${esc}]0;title${chr(7)}`;
  const m = cleanMessage(raw);
  assert.equal(m.whole, "FAIL one two\nsecond line");
  assert.equal(m.short, "FAIL one two");
  assert.equal(m.cut, true);
  assert.deepEqual(cleanMessage("short"), { short: "short", whole: "short", cut: false });
  assert.deepEqual(cleanMessage(null), { short: "", whole: "", cut: false });
});

test("a long message is cut twice: the line shown, and what unfolding shows at most", () => {
  const m = cleanMessage("x".repeat(MAX_MESSAGE_WHOLE * 3));
  assert.equal(m.short.length, MAX_MESSAGE);
  assert.equal(m.whole.length, MAX_MESSAGE_WHOLE);
  assert.equal(m.cut, true);
});

test("a file shows a limited number of its cases and says how many more there are", () => {
  const many = Array.from({ length: MAX_CASES + 5 }, (_, i) => kase("TESTS/a_spec.lua", { id: `a::${i}`, name: `case ${i}` }));
  const { shown, more } = casesOf(fileIndex(stateOf(many), false), "TESTS/a_spec.lua");
  assert.equal(shown.length, MAX_CASES);
  assert.equal(more, 5);
  assert.deepEqual({ name: shown[0].name, line: shown[0].line, ms: shown[0].ms, short: shown[0].message.short }, { name: "case 0", line: 3, ms: 12.5, short: "expected 1, got 2" });
  assert.deepEqual(casesOf(fileIndex(stateOf(many), false), "TESTS/other.lua"), { shown: [], more: 0 });
});

test("a case without a name is called by its id, cleaned like a message", () => {
  const { shown } = casesOf(fileIndex(stateOf([kase("a.lua", { name: null, id: `a.lua::x${chr(27)}[1m` })]), false), "a.lua");
  assert.equal(shown[0].name, "a.lua::x");
});

test("a case says how it failed, and only with a word the window knows", () => {
  const cases = ["fail", "error", "timeout", "crash", "xpass", "<b>", "pass"].map((status, i) => kase("a.lua", { id: `a::${i}`, status }));
  const { shown } = casesOf(fileIndex(stateOf(cases), false), "a.lua");
  assert.deepEqual(shown.map((c) => c.status), ["fail", "error", "timeout", "crash", "xpass", null, null]);
});

test("the first folder with a red case is where a reader starts", () => {
  assert.equal(firstRedFolder(fileIndex(stateOf([kase("TESTS/z/b.lua"), kase("TESTS/a/c.lua")]), false)), "TESTS/a");
  assert.equal(firstRedFolder(fileIndex(stateOf([kase("root_spec.lua")]), false)), "");
  assert.equal(firstRedFolder(fileIndex(stateOf([], { verdict: "green" }), false)), null);
});
