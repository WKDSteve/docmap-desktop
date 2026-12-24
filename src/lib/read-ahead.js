// Reading something for the project on screen without being asked, where the
// reading costs seconds of a program: the rules catalog, which starts the
// engine.
//
// Three things keep that cheap. A project has to stay selected for a moment,
// so walking through the list starts nothing. One reading runs at a time: a
// project chosen meanwhile waits its turn, and only the one that is on screen
// then is read. And a project is read once by itself, also when the reading
// failed: the page is drawn again after many things, and each drawing would
// start the engine again. Asking for it by hand (the tab) is not limited.

/**
 * @param {object} o
 * @param {() => string|null} o.current the project on screen
 * @param {(id: string) => boolean} o.wanted whether there is anything left to read for it
 * @param {(id: string) => Promise<unknown>} o.read the reading; a failure is not reported here
 * @param {number} o.settleMs how long a project stays selected before it is read
 * @param {{set: (run: () => void, ms: number) => unknown, clear: (handle: any) => void}} [o.timer]
 * @returns {() => void} to call whenever the project on screen may have changed
 */
export function readAhead({ current, wanted, read, settleMs, timer = TIMER }) {
  const asked = new Set();
  let waiting = null; // { id, handle }
  let reading = false;

  const open = (id) => Boolean(id) && !asked.has(id) && wanted(id);

  function look() {
    const id = current();
    if (waiting && waiting.id === id) return;
    if (waiting) timer.clear(waiting.handle);
    waiting = null;
    if (reading || !open(id)) return;
    waiting = { id, handle: timer.set(() => start(id), settleMs) };
  }

  async function start(id) {
    waiting = null;
    if (current() !== id || !open(id)) return look();
    asked.add(id);
    reading = true;
    try {
      await read(id);
    } catch {
      // Nothing is known then, and nothing is shown: opening the tab asks again and says why.
    } finally {
      reading = false;
    }
    look();
  }

  return look;
}

const TIMER = { set: (run, ms) => setTimeout(run, ms), clear: (handle) => clearTimeout(handle) };
