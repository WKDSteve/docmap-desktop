import { test } from "node:test";
import assert from "node:assert/strict";

import { menuKey } from "../../src/lib/menu-keys.js";

const labels = ["Generate map", "Generate again", "Open in browser", "Reveal", "Copy path", "Remove"];

test("the arrows move between the commands and wrap at the ends", () => {
  assert.deepEqual(menuKey("ArrowDown", 0, labels), { move: 1 });
  assert.deepEqual(menuKey("ArrowDown", 5, labels), { move: 0 });
  assert.deepEqual(menuKey("ArrowUp", 0, labels), { move: 5 });
  assert.deepEqual(menuKey("ArrowUp", 3, labels), { move: 2 });
});

test("without a command under the focus, down takes the first and up the last", () => {
  assert.deepEqual(menuKey("ArrowDown", -1, labels), { move: 0 });
  assert.deepEqual(menuKey("ArrowUp", -1, labels), { move: 5 });
});

test("Home and End go to the ends", () => {
  assert.deepEqual(menuKey("Home", 4, labels), { move: 0 });
  assert.deepEqual(menuKey("End", 1, labels), { move: 5 });
});

test("a letter goes to the next command that starts with it, around the end, whatever its case", () => {
  assert.deepEqual(menuKey("g", 0, labels), { move: 1 });
  assert.deepEqual(menuKey("G", 1, labels), { move: 0 });
  assert.deepEqual(menuKey("r", 3, labels), { move: 5 });
  assert.deepEqual(menuKey("r", 5, labels), { move: 3 });
  assert.equal(menuKey("x", 0, labels), null);
  assert.equal(menuKey(" ", 0, labels), null);
});

test("Escape and Tab close the menu, also an empty one", () => {
  assert.deepEqual(menuKey("Escape", 2, labels), { close: "escape" });
  assert.deepEqual(menuKey("Tab", 2, labels), { close: "tab" });
  assert.deepEqual(menuKey("Escape", -1, []), { close: "escape" });
});

test("other keys are none of the menu, and an empty menu moves nowhere", () => {
  assert.equal(menuKey("Enter", 0, labels), null);
  assert.equal(menuKey("ArrowRight", 0, labels), null);
  assert.equal(menuKey("F5", 0, labels), null);
  assert.equal(menuKey("ArrowDown", -1, []), null);
});
