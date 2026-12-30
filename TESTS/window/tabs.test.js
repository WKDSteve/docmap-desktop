import assert from "node:assert/strict";
import { test } from "node:test";

import { markTabs, nextTab, wireTabs } from "../../src/lib/tabs.js";

test("arrows go to the neighbour and round at the ends", () => {
  assert.equal(nextTab(4, 0, "ArrowRight"), 1);
  assert.equal(nextTab(4, 3, "ArrowRight"), 0);
  assert.equal(nextTab(4, 0, "ArrowLeft"), 3);
  assert.equal(nextTab(4, 2, "ArrowLeft"), 1);
});

test("Home and End go to the first and the last tab", () => {
  assert.equal(nextTab(4, 2, "Home"), 0);
  assert.equal(nextTab(4, 1, "End"), 3);
});

test("any other key is left to the page", () => {
  for (const key of ["Enter", " ", "Tab", "ArrowDown", "ArrowUp", "a"]) assert.equal(nextTab(4, 1, key), null);
  assert.equal(nextTab(0, 0, "ArrowRight"), null);
});

/** As much of an element as the helpers touch. */
function fakeTab() {
  const attrs = {};
  const listeners = [];
  return {
    tabIndex: 0,
    focused: 0,
    setAttribute: (k, v) => (attrs[k] = v),
    getAttribute: (k) => attrs[k] ?? null,
    addEventListener: (_type, fn) => listeners.push(fn),
    focus() {
      this.focused += 1;
    },
    press(key, more = {}) {
      const ev = { key, prevented: false, preventDefault: () => (ev.prevented = true), ...more };
      for (const fn of listeners) fn(ev);
      return ev;
    },
  };
}

test("only the selected tab is a tab stop, and every tab says whether it is selected", () => {
  const tabs = [fakeTab(), fakeTab(), fakeTab()];
  markTabs(tabs, tabs[1]);
  assert.deepEqual(tabs.map((t) => t.tabIndex), [-1, 0, -1]);
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-selected")), ["false", "true", "false"]);
});

test("a key of the list moves the focus and is taken from the page; with a modifier it is not", () => {
  const tabs = [fakeTab(), fakeTab(), fakeTab()];
  const followed = [];
  wireTabs(tabs, { follow: (t) => followed.push(tabs.indexOf(t)) });
  assert.equal(tabs[2].press("ArrowRight").prevented, true);
  assert.equal(tabs[0].focused, 1);
  assert.deepEqual(followed, [0]);
  assert.equal(tabs[0].press("ArrowRight", { altKey: true }).prevented, false);
  assert.equal(tabs[0].press("Enter").prevented, false);
  assert.deepEqual(followed, [0]);
});

test("without follow the arrows move the focus and nothing else", () => {
  const tabs = [fakeTab(), fakeTab()];
  wireTabs(tabs);
  tabs[0].press("End");
  assert.equal(tabs[1].focused, 1);
});

test("the keys pass a tab that is not offered", () => {
  const tabs = [fakeTab(), fakeTab(), fakeTab(), fakeTab()];
  tabs[1].hidden = true;
  tabs[3].checkVisibility = () => false;
  wireTabs(tabs);
  tabs[0].press("ArrowRight");
  assert.equal(tabs[1].focused ?? 0, 0);
  assert.equal(tabs[2].focused, 1);
  tabs[0].press("End");
  assert.equal(tabs[2].focused, 2);
});
