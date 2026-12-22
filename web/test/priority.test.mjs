// The CPU priority of a browser test run (e2e/priority.mjs): raised to normal under Windows, never lowered.

import assert from 'node:assert/strict';
import os from 'node:os';
import { describe, it } from 'node:test';
import { normalPriority, PRIORITY_NORMAL } from '../e2e/priority.mjs';

const { PRIORITY_BELOW_NORMAL, PRIORITY_LOW, PRIORITY_ABOVE_NORMAL } = os.constants.priority;

/** A process of the given priority that records what is set. */
function fake(start) {
  let now = start;
  const set = [];
  return {
    set,
    getPriority: () => now,
    setPriority: (pid, priority) => {
      assert.equal(pid, 0);
      set.push(priority);
      now = priority;
    },
  };
}

describe('the priority of a browser test run', () => {
  for (const start of [PRIORITY_BELOW_NORMAL, PRIORITY_LOW]) {
    it(`is raised from ${start} to normal under Windows`, () => {
      const sys = fake(start);
      assert.deepEqual(normalPriority('win32', sys), { found: start, now: PRIORITY_NORMAL });
      assert.deepEqual(sys.set, [PRIORITY_NORMAL]);
    });
  }

  for (const start of [PRIORITY_NORMAL, PRIORITY_ABOVE_NORMAL]) {
    it(`stays at ${start}, never lowered`, () => {
      const sys = fake(start);
      assert.deepEqual(normalPriority('win32', sys), { found: start, now: start });
      assert.deepEqual(sys.set, []);
    });
  }

  it('is left alone on other systems', () => {
    const sys = fake(PRIORITY_BELOW_NORMAL);
    assert.deepEqual(normalPriority('linux', sys), { found: PRIORITY_BELOW_NORMAL, now: PRIORITY_BELOW_NORMAL });
    assert.deepEqual(sys.set, []);
  });
});
