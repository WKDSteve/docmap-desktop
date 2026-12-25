import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// main.js is not unit-tested, so the rule is held by reading the source: what opens something from a list is a
// button inside the entry. An entry that is given the role of a button stops being an entry of its list, which a
// screen reader then counts wrong, and it needs keys of its own that a button brings along.
test("no element of the window is given the role of a button by script", () => {
  const source = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /setAttribute\(\s*"role",\s*"button"\s*\)/);
  assert.doesNotMatch(source, /\.role\s*=\s*"button"/);
});

test("the entries that open a file are made by the one helper that builds a button", () => {
  const source = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8");
  assert.equal(source.match(/openButton\(/g)?.length, 4, "the helper and its three lists");
  assert.match(source, /function openButton\(parts, handler\) \{\s*const open = document\.createElement\("button"\);\s*open\.type = "button";/);
});
