import assert from "node:assert/strict";
import { test } from "node:test";

import { windowTitle } from "../../src/lib/window-title.js";

test("the application first, then the open project", () => {
  assert.equal(windowTitle("lib.nvim", null), "docmap - lib.nvim");
  assert.equal(windowTitle("lib.nvim", "Work"), "docmap - lib.nvim - Work");
});

test("without a project the title is the application, or the workspace the chooser is about", () => {
  assert.equal(windowTitle(null, null), "docmap");
  assert.equal(windowTitle("", undefined), "docmap");
  assert.equal(windowTitle(undefined, "Work"), "docmap - Work");
});
