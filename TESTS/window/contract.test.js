import { test } from "node:test";
import assert from "node:assert/strict";

import { contractVerdict } from "../../src/lib/contract.js";
import { keysOf, LOCALES } from "../../src/lib/i18n.js";

const ROUTES = ["checklist", "commits", "loaded", "loaded/snapshots", "telemetry", "telemetry/snapshots"];
const CONTRACT = { commit: "5fdb34c659ed9f93eb96dbe4f7341b5f8aebe683", schema: 7, routes: ROUTES };

test("nothing to say without an answer, a contract or a schema", () => {
  assert.equal(contractVerdict(null), null);
  assert.equal(contractVerdict(undefined), null);
  assert.equal(contractVerdict({ schema: 7, routes: ROUTES, contract: null }), null);
  // An engine that cannot be asked already has its own line.
  assert.equal(contractVerdict({ schema: null, routes: null, contract: CONTRACT }), null);
});

test("the pinned schema and every pinned route is in step", () => {
  const v = contractVerdict({ schema: 7, routes: ROUTES, contract: CONTRACT });
  assert.equal(v.key, "facts.contract.ok");
  assert.equal(v.ok, true);
  assert.equal(v.params.commit, "5fdb34c659ed");
});

test("one route more is still in step", () => {
  assert.equal(contractVerdict({ schema: 7, routes: [...ROUTES, "endpoints"], contract: CONTRACT }).ok, true);
});

test("an engine older than the routes field is not called incomplete", () => {
  assert.equal(contractVerdict({ schema: 7, routes: null, contract: CONTRACT }).key, "facts.contract.ok");
});

test("a newer and an older schema are told apart", () => {
  const newer = contractVerdict({ schema: 9, routes: ROUTES, contract: CONTRACT });
  assert.deepEqual([newer.key, newer.ok, newer.params.engine, newer.params.app], ["facts.contract.newer", false, 9, 7]);
  const older = contractVerdict({ schema: 6, routes: ROUTES, contract: CONTRACT });
  assert.deepEqual([older.key, older.ok], ["facts.contract.older", false]);
});

test("each schema of the list is as checked and named as the engine's own; its neighbours are not", () => {
  const verdict = (schema) => contractVerdict({ schema, routes: ROUTES, contract: CONTRACT });
  assert.deepEqual([7, 8].map((s) => [verdict(s).key, verdict(s).ok, verdict(s).params.app]), [
    ["facts.contract.ok", true, 7],
    ["facts.contract.ok", true, 8],
  ]);
  assert.deepEqual([6, 9].map((s) => [verdict(s).key, verdict(s).ok, verdict(s).params.app]), [
    ["facts.contract.older", false, 7],
    ["facts.contract.newer", false, 7],
  ]);
  // The same with the pin on the newer of the two.
  const moved = { ...CONTRACT, schema: 8 };
  assert.equal(contractVerdict({ schema: 7, routes: ROUTES, contract: moved }).ok, true);
  assert.equal(contractVerdict({ schema: 6, routes: ROUTES, contract: moved }).key, "facts.contract.older");
  assert.equal(contractVerdict({ schema: 9, routes: ROUTES, contract: moved }).key, "facts.contract.newer");
});

test("a route missing from an engine of the other schema is still named", () => {
  assert.equal(contractVerdict({ schema: 8, routes: [], contract: CONTRACT }).key, "facts.contract.routes");
});

test("a schema that differs is named before the routes it explains", () => {
  assert.equal(contractVerdict({ schema: 9, routes: [], contract: CONTRACT }).key, "facts.contract.newer");
});

test("missing routes are named", () => {
  const v = contractVerdict({ schema: 7, routes: ["checklist", "loaded"], contract: CONTRACT });
  assert.equal(v.key, "facts.contract.routes");
  assert.equal(v.params.routes, "commits, loaded/snapshots, telemetry, telemetry/snapshots");
});

test("every verdict key exists in every shipped locale", () => {
  const wanted = ["facts.contract", "facts.contract.ok", "facts.contract.newer", "facts.contract.older", "facts.contract.routes"];
  for (const { code } of LOCALES) {
    const own = new Set(keysOf(code));
    const missing = wanted.filter((k) => !own.has(k));
    assert.deepEqual(missing, [], `${code} lacks ${missing}`);
  }
});
