import test from "node:test";
import assert from "node:assert/strict";

import { TELEMETRY_REASON_CODES, telemetryNote } from "../../src/lib/telemetry-note.js";
import { keys, setLocale, t } from "../../src/lib/i18n.js";

test("a reason the engine gives replaces the page's 'no data'", () => {
  assert.deepEqual(telemetryNote({ capability: false, reasonCode: "runtime-analysis-not-found", reason: "x" }), {
    key: "note.telemetry.notFound",
  });
  const line = "runtime-analysis.nvim is installed but does not load: module 'bit' not found";
  assert.deepEqual(telemetryNote({ capability: false, reasonCode: "runtime-analysis-load-failed", reason: line }), {
    key: "note.telemetry.loadFailed",
    params: { reason: line },
  });
  assert.deepEqual(telemetryNote({ capability: null, reasonCode: "runtime-analysis-load-failed", reason: "" }), {
    key: "note.telemetry.loadFailed.bare",
  });
  // A code from a newer engine: still "cannot read", with the engine's sentence.
  assert.deepEqual(telemetryNote({ capability: false, reasonCode: "something-new", reason: "why" }), {
    key: "note.telemetry.otherReason",
    params: { reason: "why" },
  });
});

test("a missing capability is said without a reason from the route", () => {
  assert.deepEqual(telemetryNote({ capability: false, reasonCode: null, reason: null }), {
    key: "note.telemetry.noCapability",
  });
});

test("an engine that can read telemetry, or cannot tell, keeps the general note", () => {
  assert.equal(telemetryNote({ capability: true, reasonCode: "runtime-analysis-not-found", reason: "x" }), null);
  // An older engine: no capability to read, no reason_code in its answers. As before.
  assert.equal(telemetryNote({ capability: null, reasonCode: null, reason: null }), null);
  assert.equal(telemetryNote(null), null);
  assert.equal(telemetryNote(undefined), null);
});

test("every note has a text in both languages", () => {
  const all = new Set(keys());
  const used = ["notFound", "loadFailed", "loadFailed.bare", "otherReason", "noCapability"].map(
    (k) => "note.telemetry." + k
  );
  for (const key of used) assert.ok(all.has(key), key);
  // With `debug`, a key the locale lacks shows its English fallback marked.
  for (const code of ["de", "en"]) {
    setLocale(code, { debug: true });
    for (const key of used) assert.ok(t(key) && !t(key).startsWith("‹"), `${code}: ${key}`);
  }
  setLocale("en", { debug: false });
  assert.deepEqual(TELEMETRY_REASON_CODES, ["runtime-analysis-not-found", "runtime-analysis-load-failed"]);
});
