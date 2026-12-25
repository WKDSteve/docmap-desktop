// The schemas of a `module_map.json` this window reads: the line `schemas` of `engine.lock`, here because the window
// has no build step that could read that file. TESTS/window/engine-schemas.test.js holds the two to each other, so the
// lock is the one place to change and this line follows it.
//
// The web variant has no list of its own: its page is built from this folder.

/** `schemas` of engine.lock, ascending. */
export const SCHEMAS = Object.freeze([7, 8]);

/** Whether this window reads what an engine of this schema writes. */
export function readsSchema(/** @type {unknown} */ schema) {
  return SCHEMAS.some((s) => s === schema);
}

/**
 * How many schemas a map is behind the engine; 0 when it is not, or when nothing can be said.
 *
 * Two schemas of the list are not behind one another: the window reads both, so generating the map again would bring
 * it nothing. A map without the field (`null`, `undefined`) is older than every engine that reports one, and an engine
 * that reports none leaves half of the comparison missing.
 *
 * @param {number|null|undefined} mapSchema
 * @param {number|null|undefined} engineSchema
 */
export function schemaLag(mapSchema, engineSchema) {
  if (typeof engineSchema !== "number") return 0;
  const map = mapSchema ?? 0;
  if (readsSchema(map) && readsSchema(engineSchema)) return 0;
  return Math.max(0, engineSchema - map);
}
