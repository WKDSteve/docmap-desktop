import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// A name that only a screen reader hears is a text of the window like any other: it has a key, so it follows the
// language. Read from the page, since nobody sees a name that stayed English.
const html = readFileSync(new URL("../../src/index.html", import.meta.url), "utf8");

/** Names the window sets by script, with the state they describe. */
const BY_SCRIPT = new Set(["sb-pin"]);

test("every name for a screen reader in the page has a key of the texts", () => {
  const left = [];
  for (const [tag] of html.matchAll(/<[a-z0-9]+\b[^>]*\baria-label="[^"]*"[^>]*>/gs)) {
    if (/data-i18n-aria="[a-z0-9_.]+"/i.test(tag)) continue;
    const id = tag.match(/\bid="([^"]+)"/)?.[1];
    if (id && BY_SCRIPT.has(id)) continue;
    left.push(tag.replace(/\s+/g, " ").slice(0, 90));
  }
  assert.deepEqual(left, []);
});

test("every such key exists in every language", () => {
  const keys = new Set([...html.matchAll(/data-i18n-aria="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(keys.size > 5);
  for (const lang of ["en", "de"]) {
    const all = readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), "utf8");
    for (const key of keys) assert.ok(all.includes(`"${key}":`), `${lang}: ${key}`);
  }
});
