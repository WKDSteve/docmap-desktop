// `.docmap.json` of this repository: its map has to read both halves of the app. With the frontend alone (what the
// engine picks by itself) no `invoke` has a command to reach, and the map says nothing about it.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { source } = JSON.parse(readFileSync(join(root, ".docmap.json"), "utf8"));

/** The text of every file with this ending below the mapped folders. */
function mapped(ending) {
  return source
    .flatMap((dir) => readdirSync(join(root, dir), { recursive: true }).map((name) => join(root, dir, String(name))))
    .filter((path) => path.endsWith(ending))
    .map((path) => readFileSync(path, "utf8"));
}

test("every mapped folder is there", () => {
  for (const dir of source) assert.ok(existsSync(join(root, dir)), dir);
});

test("the map reads the calls of the frontend and the commands of the backend", () => {
  assert.ok(mapped(".js").some((text) => /\binvoke\("\w+"/.test(text)), "no invoke in the mapped folders");
  assert.ok(mapped(".rs").some((text) => text.includes("#[tauri::command")), "no command in the mapped folders");
});
