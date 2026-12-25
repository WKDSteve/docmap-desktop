// The keys of a menu (a list of commands that opens over the page), as the ARIA practices describe them: the arrows
// move between the commands and wrap, Home and End go to the ends, a letter goes to the next command that starts with
// it, Escape and Tab close. Only what to do is decided here; the window moves the focus.

/**
 * @param {string} key  `KeyboardEvent.key`
 * @param {number} at  the command that has the focus, -1 for none
 * @param {string[]} labels  the commands that can take the focus, in order
 * @returns {{ move: number } | { close: "escape" | "tab" } | null}  null: not a key of the menu
 */
export function menuKey(key, at, labels) {
  const count = labels.length;
  if (key === "Escape") return { close: "escape" };
  if (key === "Tab") return { close: "tab" };
  if (count === 0) return null;
  if (key === "ArrowDown") return { move: at < 0 ? 0 : (at + 1) % count };
  if (key === "ArrowUp") return { move: at < 0 ? count - 1 : (at - 1 + count) % count };
  if (key === "Home") return { move: 0 };
  if (key === "End") return { move: count - 1 };
  if ([...key].length === 1 && key.trim() !== "") {
    const letter = key.toLocaleLowerCase();
    for (let step = 1; step <= count; step += 1) {
      const i = (Math.max(at, -1) + step) % count;
      if (labels[i].trim().toLocaleLowerCase().startsWith(letter)) return { move: i };
    }
  }
  return null;
}
