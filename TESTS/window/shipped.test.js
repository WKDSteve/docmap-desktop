// The folder src/ is the window as it ships (`frontendDist` in src-tauri/tauri.conf.json, no bundler): every file in it
// is in the app of every user. The tests and their data lie here, in TESTS/.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { extname } from "node:path";
import { test } from "node:test";

const TYPES = [".css", ".html", ".js", ".svg", ".txt", ".woff2"];

/** The files of `names` that do not belong into the window: a test, or a type of file the window does not use. */
const strangers = (names) => names.filter((n) => /[.-](test|spec|fixture)s?\./.test(n) || !TYPES.includes(extname(n)));

test("the window ships no test and no test data", () => {
  const conf = JSON.parse(readFileSync(new URL("../../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  assert.equal(conf.build.frontendDist, "../src");
  const files = readdirSync(new URL("../../src/", import.meta.url), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
  assert.ok(files.includes("main.js") && files.includes("i18n.js"), "the files of src/ and src/lib/ are read");
  assert.deepEqual(strangers(files), []);
});

test("what counts as a stranger in the window", () => {
  assert.deepEqual(strangers(["rules.test.js", "a.spec.js", "cases.fixture.json", "open-at-cases.json", "notes.md"]).length, 5);
  assert.deepEqual(strangers(["main.js", "test-state.js", "OFL.txt", "style.css", "index.html"]), []);
});
