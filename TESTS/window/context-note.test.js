import { test } from "node:test";
import assert from "node:assert/strict";

import { contextNote } from "../../src/lib/context-note.js";

const telemetry = { tab: "analysis", atool: "telemetry" };

test("the Telemetry panel gets the engine's reason with its values, the general note without", () => {
  const tel = { key: "note.telemetry.loadFailed", params: { reason: "boom" } };
  assert.deepEqual(contextNote(telemetry, { tel }), { key: "note.telemetry.loadFailed", params: { reason: "boom" } });
  assert.deepEqual(contextNote(telemetry, { tel: { key: "note.telemetry.notFound" } }), {
    key: "note.telemetry.notFound",
    params: {},
  });
  assert.deepEqual(contextNote(telemetry), { key: "note.telemetry" });
});

test("a note of another panel never carries the values of the Telemetry reason", () => {
  const tel = { key: "note.telemetry.loadFailed", params: { reason: "boom" } };
  assert.deepEqual(contextNote({ tab: "hierarchy", view: "types" }, { tel }), { key: "note.types" });
  for (const view of ["calls", "modulecalls"]) {
    assert.deepEqual(contextNote({ tab: "hierarchy", view }, { tel, callsSupport: "no" }), { key: "note.calls" });
  }
});

test("Calls says nothing unless the project is known to have no call extraction", () => {
  for (const callsSupport of ["yes", "unknown", undefined]) {
    assert.equal(contextNote({ tab: "hierarchy", view: "calls" }, { callsSupport }), null);
  }
  assert.equal(contextNote({ tab: "files" }), null);
  assert.equal(contextNote(null), null);
});
