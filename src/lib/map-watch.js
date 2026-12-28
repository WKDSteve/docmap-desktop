// Whether the map on screen has been written again by something other than this window: `:DocMap` in an editor, a hook,
// another program. The window reads a map when it is chosen and after its own run, so without this a map made elsewhere
// stayed unseen until the project was chosen again.
//
// It offers and never reloads by itself: a hook may write the map with every save, and the reader's place in the page
// would be gone each time.

/**
 * @param {(id: string) => Promise<string|null>} ask   the stamp of a project's map on disk now, null without a map
 * @param {(id: string|null) => void} offer   say that this project has a newer map than the one shown; null takes it back
 */
export function createMapWatch(ask, offer) {
  /** @type {{ id: string, stamp: string|null }|null} */
  let shown = null;
  let paused = false;

  return {
    /** What is on screen now: the map of `id` with this stamp (null: it has none), or nothing. */
    showing(id, stamp = null) {
      shown = id ? { id, stamp } : null;
      offer(null);
    },
    /** While this window generates, the map on disk changes by its own doing. */
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
    },
    /** Look at the disk once. */
    async look() {
      const before = shown;
      if (!before || paused) return;
      let stamp = null;
      try {
        stamp = await ask(before.id);
      } catch (e) {
        // A map that cannot be asked about is not a newer one.
        void e;
      }
      // Gone or unreadable is no newer map either: there is nothing to show instead.
      if (stamp && stamp !== before.stamp && shown === before && !paused) offer(before.id);
    },
  };
}
