import { test } from "node:test";
import assert from "node:assert/strict";

import {
  isItemId,
  itemPlace,
  askedName,
  itemOf,
  staleItems,
  askableIds,
  keptSelection,
  selectionState,
  answerOf,
  itemCounts,
} from "../../src/lib/checklist-items.js";
import { decideOffer } from "../../src/lib/rules-run.js";
import { keys } from "../../src/lib/i18n.js";

const A = "CHECKLIST-0123456789ab";
const B = "CHECKLIST-ba9876543210";
const C = "CHECKLIST-aaaaaaaaaaaa";
const D = "CHECKLIST-dddddddddddd";

const ANSWER = {
  available: true,
  items: [
    { id: A, file: "docs/CHECKLIST.md", line: 5, text: "one", state: "stale", askable: true },
    { id: B, file: "docs/CHECKLIST.md", line: 8, text: "two", state: "stale", askable: false, reason: "why not" },
    { id: C, file: "docs/CHECKLIST.md", line: 11, text: "three", state: "stale", askable: true },
    { id: D, file: "docs/CHECKLIST.md", line: 14, text: "four", state: "current", askable: true },
  ],
  counts: { stale: 3, unverified: 0, uncited: 0, current: 1 },
};

test("an item id is told from a rule id, also from a rule of a family called CHECKLIST", () => {
  assert.ok(isItemId(A));
  for (const id of ["CHECKLIST-01", "CHECKLIST", "D-01", A + "0", " " + A, "CHECKLIST-0123456789AB", null, undefined]) {
    assert.equal(isItemId(id), false, String(id));
  }
});

test("an item is named by its place, a rule and an item that is gone by the id", () => {
  assert.equal(itemPlace(ANSWER.items[0]), "CHECKLIST.md:5");
  assert.equal(itemPlace({ file: "docs\\sub\\FACTS.md", line: 2 }), "FACTS.md:2");
  assert.equal(askedName(A, ANSWER), "CHECKLIST.md:5");
  assert.equal(askedName("D-01", ANSWER), "D-01");
  assert.equal(askedName("CHECKLIST-ffffffffffff", ANSWER), "CHECKLIST-ffffffffffff");
  assert.equal(askedName(A, null), A);
  assert.equal(itemOf(B, ANSWER).text, "two");
});

test("the stale items are listed, and only the ones a request can carry are offered", () => {
  assert.deepEqual(staleItems(ANSWER).map((i) => i.id), [A, B, C]);
  assert.deepEqual(askableIds(ANSWER), [A, C]);
  assert.deepEqual([...keptSelection(new Set([C, B, D, A]), ANSWER)], [A, C]);
  assert.equal(selectionState(new Set(), ANSWER), "none");
  assert.equal(selectionState(new Set([A]), ANSWER), "some");
  assert.equal(selectionState(new Set([A, C]), ANSWER), "all");
  // empty lists may come as empty objects, and there may be no answer at all
  for (const none of [null, {}, { items: {} }]) {
    assert.deepEqual(staleItems(none), []);
    assert.equal(selectionState(new Set([A]), none), "none");
  }
});

test("an accepted answer names the model and the day, and no wording calls it verified", () => {
  const item = { ...ANSWER.items[0], answer: { verdict: "compliant", date: "2026-12-20", by: "P", model: "qwen" } };
  const a = answerOf(item);
  assert.deepEqual(a, { key: "rules.items.answer.noContradiction", model: "qwen", by: "P", date: "2026-12-20", outdated: false });
  assert.equal(answerOf({ ...item, answer: { verdict: "violation" } }).key, "rules.items.answer.contradicted");
  assert.equal(answerOf({ ...item, answer: { verdict: "violation" } }).model, null);
  assert.equal(answerOf(ANSWER.items[0]), null);
  assert.equal(answerOf(item, { verdicts: { [A]: { stale: true } } }).outdated, true);
  assert.equal(answerOf(item, { verdicts: { [A]: { stale: null } } }).outdated, false);
  const known = new Set(keys());
  for (const says of ["contradicted", "noContradiction", "unclear"]) assert.ok(known.has(`rules.items.answer.${says}`), says);
});

test("a checklist item is accepted or rejected, never waived", () => {
  const row = { id: A, status: "violation", fresh: "current", decision: null };
  assert.equal(decideOffer(row).waive, null);
  assert.equal(decideOffer(row).accept.ok, true);
  assert.equal(decideOffer({ ...row, id: "D-01" }).waive.ok, true);
  assert.equal(decideOffer({ ...row, status: "unclear" }).accept.why, "rules.items.notAnswer");
  assert.equal(decideOffer({ ...row, id: "D-01", status: "unclear" }).accept.why, "rules.run.accept.notAnswer");
});

test("the counts of the summary are the engine's", () => {
  assert.deepEqual(itemCounts(ANSWER), { total: 4, stale: 3, unverified: 0, uncited: 0, current: 1 });
  assert.deepEqual(itemCounts(null), { total: 0, stale: 0, unverified: 0, uncited: 0, current: 0 });
});
