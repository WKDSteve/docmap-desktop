// Tabs by keyboard: one tab stop for the whole list, arrows from tab to tab (round at the ends), Home and End. Two
// kinds, as the pattern has them: a list whose panel follows the focus (showing it costs nothing), and one where the
// arrows only move and Enter or Space opens (showing it reads something). A click and a touch do what they did.

const KEYS = { ArrowRight: 1, ArrowLeft: -1 };

/**
 * The tab the focus goes to for a key, or null when the key is not one of the list's.
 *
 * @param {number} count how many tabs the list has
 * @param {number} at    the tab that has the focus
 * @param {string} key   `KeyboardEvent.key`
 * @returns {number | null}
 */
export function nextTab(count, at, key) {
  if (count <= 0) return null;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  const step = KEYS[key];
  if (step === undefined) return null;
  return (at + step + count) % count;
}

/**
 * Say which tab is the selected one: the state for a screen reader, and the one tab stop of the list.
 *
 * @param {HTMLElement[]} tabs
 * @param {HTMLElement | undefined} selected
 */
export function markTabs(tabs, selected) {
  for (const tab of tabs) {
    const on = tab === selected;
    tab.setAttribute("aria-selected", String(on));
    tab.tabIndex = on ? 0 : -1;
  }
}

/**
 * Let the keys of the pattern move through `tabs`.
 *
 * @param {HTMLElement[]} tabs in the order they are shown
 * @param {{ follow?: (tab: HTMLElement) => void }} [how] `follow`: called for the tab the focus moved to, for a list
 *   whose panel follows the focus; without it the arrows move the focus and nothing else
 */
export function wireTabs(tabs, how = {}) {
  for (const tab of tabs) {
    tab.addEventListener("keydown", (ev) => {
      if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      // A tab that is not offered (hidden, or not there in the web variant) takes no focus: the arrows pass it.
      const shown = tabs.filter((t) => (t.checkVisibility ? t.checkVisibility() : !t.hidden));
      const to = nextTab(shown.length, shown.indexOf(tab), ev.key);
      if (to === null) return;
      ev.preventDefault();
      shown[to].focus();
      how.follow?.(shown[to]);
    });
  }
}
