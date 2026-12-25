import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { readsSchema, schemaLag, SCHEMAS } from "../../src/lib/engine-schemas.js";
import { t } from "../../src/lib/i18n.js";
import { resolveAt } from "../../src/lib/open-at.js";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

test("the list of the window is the line `schemas` of engine.lock", () => {
  const line = /^schemas\s*=\s*(.*?)\s*$/m.exec(read("engine.lock"));
  assert.ok(line, "engine.lock has no line `schemas`");
  assert.deepEqual([...SCHEMAS], line[1].split(/\s+/).map(Number), "src/lib/engine-schemas.js follows engine.lock");
});

test("7 and 8 are read, their neighbours and anything that is no number are not", () => {
  assert.deepEqual([6, 7, 8, 9].map(readsSchema), [false, true, true, false]);
  for (const no of ["7", "", null, undefined, NaN, true, [7]]) assert.equal(readsSchema(no), false, String(no));
});

test("a map is behind only an engine whose schema says more than the window already reads", () => {
  assert.deepEqual([6, 7, 8, 9].map((map) => schemaLag(map, 7)), [1, 0, 0, 0]);
  assert.deepEqual([6, 7, 8, 9].map((map) => schemaLag(map, 8)), [2, 0, 0, 0]);
  assert.deepEqual([6, 7, 8, 9].map((map) => schemaLag(map, 9)), [3, 2, 1, 0]);
  assert.equal(schemaLag(undefined, 7), 7, "no field is older than any engine");
  assert.equal(schemaLag(6, null), 0, "an engine that reports none says nothing");
});

// main.js needs the window, so its one function is taken out of the text.
test("the note under a project follows the same reading", () => {
  const source = /^function schemaNote\(status\) \{\n.*?^\}/ms.exec(read("src/main.js"))?.[0];
  assert.ok(source, "main.js has no function schemaNote(status)");
  const note = (schema, engine) => {
    const view = { engineLangs: { schema: engine } };
    const make = new Function("view", "t", "schemaLag", `${source}; return schemaNote;`);
    return make(view, t, schemaLag)({ exists: true, schema });
  };
  for (const [map, engine] of [[7, 7], [7, 8], [8, 7], [8, 8], [9, 8]]) assert.equal(note(map, engine), null, `${map} at ${engine}`);
  for (const [map, engine] of [[6, 7], [6, 8], [7, 9], [8, 9]]) {
    assert.equal(note(map, engine), t("detail.oldSchema", { map, engine }), `${map} at ${engine}`);
  }
});

test("a map of schema 8 without snippets opens at the same places as one of 7 with them", () => {
  const { map, cases } = JSON.parse(read("TESTS/fixtures/open-at-cases.json")).at;
  const made = (schema, extra) => ({
    ...map,
    meta: { schema },
    nodes: map.nodes.map((n) => (n.functions ? { ...n, functions: n.functions.map((f) => ({ ...f, ...extra })) } : n)),
  });
  const seven = made(7, { snippet: "local x = 1" });
  const eight = made(8, {});
  assert.ok(cases.length > 0);
  for (const c of cases) {
    const at = (m) => resolveAt(m, c.file, c.line, c.end ?? null);
    assert.deepEqual(at(eight), c.want, JSON.stringify(c));
    assert.deepEqual(at(eight), at(seven), JSON.stringify(c));
  }
});
