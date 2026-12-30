import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createShell, formOf, nextSurface, parseSections, safeStore } from "../../src/lib/shell.js";

const HTML = readFileSync(new URL("../../src/index.html", import.meta.url), "utf8").replace(/<!--[\s\S]*?-->/g, "");

// The few rules of a browser the frame depends on: an element that is hidden or inert takes no focus, and one that
// becomes so while it has the focus loses it to the body.
class El {
  constructor(doc, id, parent = null) {
    Object.assign(this, { doc, id, parent, children: [], listeners: {}, dataset: {}, tabIndex: 0, off: { hidden: false, inert: false } });
    parent?.children.push(this);
  }
  get isConnected() {
    return true;
  }
  get blocked() {
    for (let el = this; el; el = el.parent) if (el.off.hidden || el.off.inert) return true;
    return false;
  }
  get hidden() {
    return this.off.hidden;
  }
  set hidden(on) {
    this.off.hidden = on;
    this.doc.settle();
  }
  get inert() {
    return this.off.inert;
  }
  set inert(on) {
    this.off.inert = on;
    this.doc.settle();
  }
  contains(el) {
    for (let at = el; at; at = at.parent) if (at === this) return true;
    return false;
  }
  closest(selector) {
    if (selector === "[data-surface]") {
      for (let at = this; at; at = at.parent) if (at.dataset.surface !== undefined) return at;
      return null;
    }
    return this.blocked ? this : null;
  }
  querySelectorAll() {
    return this.children.flatMap((c) => [c, ...c.querySelectorAll()]);
  }
  addEventListener(type, fn) {
    (this.listeners[type] ??= []).push(fn);
  }
  /** An event from here up to the document. */
  fire(type, more = {}) {
    const ev = { target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...more };
    for (let el = this; el; el = el.parent) for (const fn of el.listeners[type] ?? []) fn(ev);
    for (const fn of this.doc.listeners[type] ?? []) fn(ev);
    return ev;
  }
  focus() {
    if (this.blocked) return;
    this.doc.activeElement = this;
    this.fire("focusin");
  }
}

function make({ form = "wide", open = true, dialog = false } = {}) {
  const doc = { listeners: {}, addEventListener: El.prototype.addEventListener, querySelector: () => (dialog ? {} : null) };
  doc.settle = () => {
    if (doc.activeElement?.blocked) doc.activeElement = doc.body;
  };
  doc.body = new El(doc, "body");
  doc.activeElement = doc.body;
  const frame = new El(doc, "frame", doc.body);
  const surface = (id) => {
    const el = new El(doc, id, frame);
    el.dataset.surface = id;
    return el;
  };
  const bar = surface("bar");
  const brand = new El(doc, "brand", bar);
  const side = surface("side");
  const closer = new El(doc, "closer", side);
  const list = new El(doc, "list", side);
  const tabs = surface("tabs");
  const opener = new El(doc, "opener", tabs);
  const tab = new El(doc, "tab", tabs);
  const main = surface("main");
  const field = new El(doc, "field", main);
  const aside = surface("aside");
  const asideCloser = new El(doc, "asideCloser", aside);
  let asked = 0;
  const shade = new El(doc, "shade", frame);
  const kept = [];
  let changes = 0;
  const state = { form };
  const shell = createShell({
    doc, frame, side, opener, closer, shade, main, aside, asideCloser,
    onAsideClose: () => (asked += 1),
    under: [tabs, main],
    readForm: () => ` ${state.form}`,
    open,
    keep: (v) => kept.push(v),
    onchange: () => (changes += 1),
  });
  const resize = (next) => {
    state.form = next;
    shell.measure();
  };
  return { doc, shell, resize, kept, brand, side, closer, list, tabs, opener, tab, main, field, aside, asideCloser, shade, asked: () => asked, changes: () => changes, at: () => doc.activeElement.id };
}

test("nextSurface goes round in both directions and starts at an end", () => {
  assert.equal(nextSurface(["a", "b"], "b", false), "a");
  assert.equal(nextSurface(["a", "b"], "a", true), "b");
  assert.equal(nextSurface(["a", "b"], null, false), "a");
  assert.equal(nextSurface(["a", "b"], null, true), "b");
  assert.equal(nextSurface([], null, false), undefined);
});

test("a form the stylesheet does not say is the wide one", () => {
  assert.deepEqual([" medium", "narrow ", "", "tall"].map(formOf), ["medium", "narrow", "wide", "wide"]);
});

test("kept sections: only yes and no, and nothing from a broken text", () => {
  assert.deepEqual([...parseSections('{"engine":true,"nvim":"x","__proto__":false}')], [["engine", true], ["__proto__", false]]);
  for (const text of [null, "", "{", "[true]", "1"]) assert.equal(parseSections(text).size, 0);
});

test("a storage that throws reads as empty and writes nothing", () => {
  const store = safeStore(() => {
    throw new Error("denied");
  });
  assert.equal(store.read("a"), null);
  store.write("a", "b");
});

test("wide: the sidebar stands beside the content, covers nothing and its state is kept", () => {
  const w = make();
  assert.deepEqual([w.side.hidden, w.opener.hidden, w.shade.hidden, w.main.inert], [false, true, true, false]);
  w.closer.focus();
  w.closer.fire("click");
  assert.deepEqual([w.side.hidden, w.opener.hidden, w.kept, w.at()], [true, false, [false], "opener"]);
  w.opener.fire("click");
  assert.deepEqual([w.side.hidden, w.kept, w.at(), w.changes()], [false, [false, true], "closer", 2]);
});

test("wide: another view leaves the sidebar, and a focus elsewhere stays there", () => {
  const w = make();
  w.shell.closeDrawer();
  assert.equal(w.side.hidden, false);
  w.field.focus();
  w.shell.toggle();
  assert.equal(w.at(), "field");
});

test("medium: a drawer covers the content, takes the focus, gives it back, and is not kept", () => {
  const w = make({ form: "medium" });
  assert.equal(w.side.hidden, true, "a narrow window starts with its content");
  w.field.focus();
  w.shell.toggle();
  assert.deepEqual([w.side.hidden, w.shade.hidden, w.main.inert, w.tabs.inert, w.at()], [false, false, true, true, "closer"]);
  assert.equal(w.list.fire("keydown", { key: "Escape" }).defaultPrevented, true);
  assert.deepEqual([w.side.hidden, w.shade.hidden, w.main.inert, w.at(), w.kept], [true, true, false, "field", []]);
});

test("medium: opened by its button, closed by the shade: the focus is on the button again", () => {
  const w = make({ form: "medium" });
  w.opener.focus();
  w.opener.fire("click");
  assert.equal(w.at(), "closer");
  w.shade.fire("click");
  assert.equal(w.at(), "opener");
});

test("medium: showing another view closes the drawer", () => {
  const w = make({ form: "medium" });
  w.shell.set(true);
  w.shell.closeDrawer();
  assert.equal(w.side.hidden, true);
});

test("another form starts without a drawer, and a focus that is gone goes to the content", () => {
  const w = make();
  w.list.focus();
  w.resize("medium");
  assert.deepEqual([w.side.hidden, w.main.inert, w.at(), w.changes()], [true, false, "main", 1]);
  w.shell.set(true);
  w.resize("narrow");
  assert.equal(w.side.hidden, true);
  w.resize("wide");
  assert.deepEqual([w.side.hidden, w.kept], [false, []]);
});

test("F6 goes through the open surfaces and comes back to where one was", () => {
  const w = make({ open: false });
  const f6 = (more) => w.doc.activeElement.fire("keydown", { key: "F6", ...more });
  w.brand.focus();
  f6();
  assert.equal(w.at(), "opener", "the closed sidebar is passed");
  w.tab.focus();
  f6();
  assert.equal(w.at(), "main", "the content itself, at its start");
  f6({ shiftKey: true });
  assert.equal(w.at(), "tab");
  f6({ ctrlKey: true });
  assert.equal(w.at(), "tab");
});

test("wide: the panel on the right stands beside the content, and a focus in it is not lost", () => {
  const w = make();
  assert.equal(w.aside.hidden, true);
  w.field.focus();
  w.shell.setAside(true);
  assert.deepEqual([w.aside.hidden, w.main.inert, w.shade.hidden, w.at()], [false, false, true, "field"]);
  // Escape belongs to a drawer only.
  assert.equal(w.field.fire("keydown", { key: "Escape" }).defaultPrevented, false);
  assert.equal(w.asked(), 0);
  w.asideCloser.focus();
  w.shell.setAside(false);
  assert.deepEqual([w.aside.hidden, w.at()], [true, "main"]);
});

test("medium: the panel is a drawer that asks the page to close what it shows", () => {
  const w = make({ form: "medium" });
  w.field.focus();
  w.shell.setAside(true);
  assert.deepEqual([w.aside.hidden, w.main.inert, w.tabs.inert, w.shade.hidden, w.at()], [false, true, true, false, "asideCloser"]);
  assert.equal(w.asideCloser.fire("keydown", { key: "Escape" }).defaultPrevented, true);
  w.shade.fire("click");
  assert.equal(w.asked(), 2);
  assert.equal(w.aside.hidden, false, "the page closes it");
  w.shell.setAside(false);
  assert.deepEqual([w.aside.hidden, w.main.inert, w.shade.hidden, w.at()], [true, false, true, "main"]);
});

test("medium: the sidebar goes over the panel, which is seen again after it", () => {
  const w = make({ form: "medium" });
  w.shell.setAside(true);
  w.brand.focus();
  w.shell.set(true);
  assert.deepEqual([w.side.hidden, w.aside.hidden, w.main.inert, w.at()], [false, true, true, "closer"]);
  w.closer.fire("keydown", { key: "Escape" });
  assert.deepEqual([w.side.hidden, w.aside.hidden, w.main.inert, w.at(), w.asked()], [true, false, true, "brand", 0]);
  // Opened with nothing to go back to: its own button lies under the panel.
  w.doc.activeElement = w.doc.body;
  w.shell.set(true);
  w.shell.set(false);
  assert.equal(w.at(), "asideCloser");
});

test("a window that becomes narrow takes the focus out of what the panel now covers", () => {
  const w = make();
  w.shell.setAside(true);
  w.field.focus();
  w.resize("medium");
  assert.deepEqual([w.main.inert, w.aside.hidden, w.at()], [true, false, "asideCloser"]);
  w.resize("wide");
  assert.deepEqual([w.main.inert, w.aside.hidden, w.side.hidden], [false, false, false]);
});

test("F6 stays out of an open dialog", () => {
  const w = make({ dialog: true });
  w.brand.focus();
  assert.equal(w.brand.fire("keydown", { key: "F6" }).defaultPrevented, false);
  assert.equal(w.at(), "brand");
});

test("every surface of the frame is a direct child with a name, and takes the focus of F6", () => {
  const tags = [...HTML.matchAll(/<(\w+)\b[^>]*\bdata-surface="(\w+)"[^>]*>/g)];
  assert.deepEqual(tags.map((m) => m[2]), ["bar", "side", "tabs", "main", "aside", "status"]);
  for (const [tag, , name] of tags) {
    assert.match(tag, /aria-label(ledby)?="/, `${name} has no name`);
    assert.match(tag, /tabindex="-1"/, `${name} cannot take the focus`);
  }
  assert.match(HTML, /<div id="frame" class="kit-shell-frame" data-areas="one">/);
  assert.doesNotMatch(HTML, /kit-shell-rail/, "one area needs no rail");
});
