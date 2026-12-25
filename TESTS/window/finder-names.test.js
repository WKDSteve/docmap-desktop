import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The search panel, read from the page: what a screen reader is told about its parts.
const html = readFileSync(new URL("../../src/index.html", import.meta.url), "utf8");
const tag = (id) => html.match(new RegExp(`<[a-z]+[^>]*\\bid="${id}"[^>]*>`))?.[0] ?? "";

test("the line that says how many hits there are is announced", () => {
  assert.match(tag("finder-state"), /role="status"/);
});

test("the switch between text and file names is a group with a name that is translated", () => {
  const group = html.match(/<div class="finder-seg"[^>]*>/)?.[0] ?? "";
  assert.match(group, /role="group"/);
  assert.match(group, /data-i18n-aria="find\.mode"/);
  assert.match(group, /aria-label="[^"]+"/);
});

test("the name of the scope picker is translated like its visible label", () => {
  assert.match(tag("finder-scope"), /data-i18n-aria="find\.scope\.kind"/);
});

test("the names the page asks for exist in every language", () => {
  for (const lang of ["en", "de"]) {
    const texts = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), "utf8"));
    const all = JSON.stringify(texts);
    for (const key of ["find.mode", "find.scope.kind"]) assert.ok(all.includes(`"${key}":`), `${lang}: ${key}`);
  }
});
