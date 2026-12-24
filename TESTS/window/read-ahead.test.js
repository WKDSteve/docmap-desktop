import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { readAhead } from "../../src/lib/read-ahead.js";

const MAIN = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8");

/** A page with a clock of its own and readings that answer when the test says so. */
function page() {
  const p = { id: null, known: new Set(), log: [], pending: new Map(), jobs: [] };
  p.look = readAhead({
    current: () => p.id,
    wanted: (id) => !p.known.has(id),
    read: (id) => {
      p.log.push(id);
      return new Promise((ok, no) => p.pending.set(id, { ok, no }));
    },
    settleMs: 800,
    timer: {
      set: (run, ms) => {
        const job = { run, ms };
        p.jobs.push(job);
        return job;
      },
      clear: (job) => {
        p.jobs = p.jobs.filter((j) => j !== job);
      },
    },
  });
  p.select = (id) => {
    p.id = id;
    p.look();
  };
  /** The moment has passed. */
  p.settle = () => {
    const due = p.jobs;
    p.jobs = [];
    for (const job of due) job.run();
  };
  p.answer = async (id, how = "ok") => {
    p.pending.get(id)[how](new Error("the engine failed"));
    await new Promise((r) => setImmediate(r));
  };
  return p;
}

test("a project that stays selected is read, once", async () => {
  const p = page();
  p.select("a");
  assert.deepEqual(p.log, [], "not before it stayed for a moment");
  p.look(); // drawn again meanwhile: the wait does not start over, and there is one of it
  assert.equal(p.jobs.length, 1);
  p.settle();
  assert.deepEqual(p.log, ["a"]);
  await p.answer("a");
  p.look();
  p.settle();
  assert.deepEqual(p.log, ["a"]);
});

test("walking through the projects reads only the one it ends on", () => {
  const p = page();
  for (const id of ["a", "b", "c"]) p.select(id);
  assert.equal(p.jobs.length, 1);
  p.settle();
  assert.deepEqual(p.log, ["c"]);
});

test("one reading at a time: the next is for the project on screen by then", async () => {
  const p = page();
  p.select("a");
  p.settle();
  p.select("b");
  p.settle();
  p.select("c");
  p.settle();
  assert.deepEqual(p.log, ["a"]);
  await p.answer("a");
  p.settle();
  assert.deepEqual(p.log, ["a", "c"]);
});

test("a failed reading is not tried again by itself, and does not stop the others", async () => {
  const p = page();
  p.select("a");
  p.settle();
  await p.answer("a", "no");
  p.look();
  p.settle();
  assert.deepEqual(p.log, ["a"]);
  p.select("b");
  p.settle();
  assert.deepEqual(p.log, ["a", "b"]);
});

test("what is known already, and no project at all, start nothing", () => {
  const p = page();
  p.known.add("a");
  p.select("a");
  p.select(null);
  assert.equal(p.jobs.length, 0);
  p.select("b");
  p.known.add("b"); // the tab was opened during the wait
  p.settle();
  assert.deepEqual(p.log, []);
});

test("selecting a project looks at its rules", () => {
  // Whether the count comes up without the tab is checked in a browser (tools/page-check.mjs).
  const body = MAIN.slice(MAIN.indexOf("function countRulesFor("));
  assert.match(body.slice(0, body.indexOf("\n}\n")), /\blookAtRules\(\)/);
});
