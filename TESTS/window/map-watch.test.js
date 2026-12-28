import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createMapWatch } from "../../src/lib/map-watch.js";

/** A watch over a disk the test writes to, and what it offered last. */
function setup(stamp) {
  const disk = { stamp, asked: 0 };
  const said = [];
  const watch = createMapWatch(
    async () => {
      disk.asked += 1;
      if (disk.stamp instanceof Error) throw disk.stamp;
      return disk.stamp;
    },
    (id) => said.push(id)
  );
  return { disk, watch, offered: () => said.at(-1) ?? null };
}

test("a map written again elsewhere is offered, an unchanged one is not", async () => {
  const { disk, watch, offered } = setup("1");
  watch.showing("p", "1");
  await watch.look();
  assert.equal(offered(), null);
  disk.stamp = "2";
  await watch.look();
  assert.equal(offered(), "p");
  watch.showing("p", "2");
  assert.equal(offered(), null, "shown now, so the offer is gone");
});

test("a first map of a project without one is offered", async () => {
  const { disk, watch, offered } = setup(null);
  watch.showing("p", null);
  await watch.look();
  assert.equal(offered(), null);
  disk.stamp = "1";
  await watch.look();
  assert.equal(offered(), "p");
});

test("a deleted map, a failed question and no project offer nothing", async () => {
  const { disk, watch, offered } = setup(null);
  watch.showing("p", "1");
  await watch.look();
  disk.stamp = new Error("no such project");
  await watch.look();
  assert.equal(offered(), null);
  watch.showing(null);
  const asked = disk.asked;
  await watch.look();
  assert.equal(disk.asked, asked);
});

test("the window's own run is no news, and an answer for a project left since is dropped", async () => {
  const { disk, watch, offered } = setup("2");
  watch.showing("p", "1");
  watch.pause();
  await watch.look();
  assert.equal(offered(), null);
  watch.resume();
  const late = watch.look();
  watch.showing("q", "2");
  await late;
  assert.equal(offered(), null);
  disk.stamp = "3";
  await watch.look();
  assert.equal(offered(), "q");
});

// main.js needs a window, so these read it: the parts are joined, and the page of a newer map has another address.
test("the window looks, and loads a newer map under an address of its own", () => {
  const main = readFileSync(new URL("../../src/main.js", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const body = (name) => {
    const at = main.indexOf(`function ${name}(`);
    assert.ok(at >= 0, `no ${name} in main.js`);
    return main.slice(at, main.indexOf("\n}\n", at));
  };
  // With the same address and a fragment (`#tab=`) the frame would only move within the old page.
  assert.match(body("mapUrl"), /"&v=" \+ encodeURIComponent\(view\.mapStamp\)/);
  assert.match(body("select"), /mapWatcher\.showing\(id, view\.mapStamp\)/);
  assert.match(body("generateFor"), /mapWatcher\.pause\(\)[\s\S]*finally \{\s*mapWatcher\.resume\(\)/);
  assert.match(main, /setInterval\(lookForNewMap, /);
  assert.match(main, /window\.addEventListener\("focus", lookForNewMap\)/);
});
