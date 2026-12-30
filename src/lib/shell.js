// The frame of the window: which of its surfaces are open, where the focus goes, and what of it is remembered.
//
// How the frame looks is the kit's stylesheet (`appkit-shell.css`, a pinned copy): it takes one of three forms by its
// own width and says which in `--shell-form`. The kit wires that up in a Svelte component, which this window cannot
// use, so the behaviour is written again here after the same description: in the wide form the sidebar stands beside
// the content and its state is kept; in the other two it is a drawer over the content, for now only. An open drawer
// takes the focus, makes what it covers inert, and gives the focus back. F6 goes from surface to surface.
//
// The panel on the right shows one thing of the content (an agent run) and is there while that is open: the page says so
// with `setAside`, and closing the panel closes the thing. Over the content there is room for one drawer: the sidebar
// goes over the panel, which is seen again after it.

/**
 * The surface that gets the focus next (F6, back with Shift): the one after `current`, going round. With none focused
 * it is the first, going back the last; an empty order has none.
 *
 * @template T
 * @param {readonly T[]} order
 * @param {T | null | undefined} current
 * @param {boolean} back
 * @returns {T | undefined}
 */
export function nextSurface(order, current, back) {
  const at = current === null || current === undefined ? -1 : order.indexOf(current);
  if (at < 0) return back ? order.at(-1) : order[0];
  return order[(at + (back ? -1 : 1) + order.length) % order.length];
}

/** The form a stylesheet reports; anything else (no stylesheet yet) is the wide one. @param {string} text */
export function formOf(text) {
  const form = text.trim();
  return form === "medium" || form === "narrow" ? form : "wide";
}

/** The folded sections as they were kept; what is not a yes or no is left out. @param {string | null} text */
export function parseSections(text) {
  try {
    const raw = JSON.parse(text ?? "null");
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return new Map();
    return new Map(Object.entries(raw).filter(([, open]) => typeof open === "boolean"));
  } catch {
    return new Map();
  }
}

/** A storage that may be switched off: reading gives nothing then, and writing does nothing. */
export function safeStore(/** @type {() => Storage} */ get) {
  return {
    /** @param {string} key */
    read(key) {
      try {
        return get().getItem(key);
      } catch {
        return null;
      }
    },
    /** @param {string} key @param {string} value */
    write(key, value) {
      try {
        get().setItem(key, value);
      } catch {
        // A window that cannot remember still works.
      }
    },
  };
}

const CONTROLS =
  "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]";

/** @param {HTMLElement} el */
const usable = (el) =>
  el.tabIndex >= 0 && el.closest("[inert], [hidden]") === null && (el.checkVisibility?.({ visibilityProperty: true }) ?? true);

/**
 * @param {object} parts
 * @param {Document} parts.doc
 * @param {HTMLElement} parts.frame   the element that carries `--shell-form`
 * @param {HTMLElement} parts.side    the sidebar
 * @param {HTMLElement} parts.opener  the button that opens it, there while it is closed
 * @param {HTMLElement} parts.closer  the button inside it that closes it
 * @param {HTMLElement} parts.aside   the panel on the right
 * @param {HTMLElement} parts.asideCloser the button inside it that closes it
 * @param {() => void} parts.onAsideClose called when the person closes the drawer on the right: the page closes the thing
 * @param {HTMLElement} parts.shade   what lies over the content under an open drawer
 * @param {HTMLElement[]} parts.under what an open drawer covers
 * @param {HTMLElement} parts.main    the content, which takes a focus that has nowhere else to go
 * @param {() => string} parts.readForm
 * @param {boolean} parts.open        whether the sidebar of the wide form starts open
 * @param {(open: boolean) => void} parts.keep called with the state of the wide form when the person changes it
 * @param {() => void} parts.onchange called when the sidebar opened or closed, whatever the reason
 */
export function createShell({ doc, frame, side, opener, closer, aside, asideCloser, onAsideClose, shade, under, main, readForm, open, keep, onchange }) {
  let form = formOf(readForm());
  let wideOpen = open;
  let drawer = false;
  let beside = false;
  /** What had the focus when the drawer opened. @type {Element | null} */
  let before = null;

  const isOpen = () => (form === "wide" ? wideOpen : drawer);

  function draw() {
    const shown = isOpen();
    const covering = (shown || beside) && form !== "wide";
    side.hidden = !shown;
    opener.hidden = shown;
    shade.hidden = !covering;
    aside.hidden = !beside || (shown && form !== "wide");
    for (const el of under) el.inert = covering;
  }

  /** @param {boolean} next */
  function set(next) {
    if (next === isOpen()) return;
    const at = doc.activeElement;
    const held = side.contains(at) || at === opener || at === null || at === doc.body;
    if (form === "wide") {
      wideOpen = next;
      keep(next);
      draw();
      if (held && at !== null && at !== doc.body) (next ? closer : opener).focus();
    } else {
      if (next) before = at;
      drawer = next;
      draw();
      if (next) closer.focus();
      else {
        if (held) {
          const back = before !== null && before !== doc.body && before.isConnected && before !== opener ? before : null;
          /** @type {HTMLElement} */ (back)?.focus?.();
          if (back === null || doc.activeElement !== back) (aside.hidden || form === "wide" ? opener : asideCloser).focus();
        }
        before = null;
      }
    }
    onchange();
  }

  /**
   * The thing the panel on the right shows is open, or not. A focus inside the panel goes to the content when it closes.
   * @param {boolean} next
   */
  function setAside(next) {
    if (next === beside) return;
    const inside = aside.contains(doc.activeElement);
    beside = next;
    draw();
    if (next && form !== "wide" && !aside.hidden) asideCloser.focus();
    else if (inside && !next) main.focus({ preventScroll: true });
  }

  /** The frame has another width: another form starts without a drawer. */
  function measure() {
    const next = formOf(readForm());
    if (next === form) return;
    const was = isOpen();
    const inside = side.contains(doc.activeElement) || doc.activeElement === opener;
    const covered = under.some((el) => el.contains(doc.activeElement));
    form = next;
    drawer = false;
    before = null;
    draw();
    // The control that had the focus is gone with the change: the content gets it, not the start of the page.
    if (beside && form !== "wide" && (covered || (inside && was !== isOpen()))) asideCloser.focus();
    else if (inside && was !== isOpen()) main.focus({ preventScroll: true });
    if (was !== isOpen()) onchange();
  }

  /** Where the focus was last in each surface. @type {Map<Element, HTMLElement>} */
  const last = new Map();
  /** @param {Element | null} el */
  const surfaceOf = (el) => /** @type {HTMLElement | null} */ (el?.closest?.("[data-surface]") ?? null);

  /** @param {HTMLElement} surface */
  function enter(surface) {
    const was = last.get(surface);
    if (was && surface.contains(was) && usable(was)) return was.focus();
    // The content itself, not its first control: a reader starts at its beginning.
    const first = surface === main ? undefined : [...surface.querySelectorAll(CONTROLS)].find((el) => usable(/** @type {HTMLElement} */ (el)));
    /** @type {HTMLElement} */ (first ?? surface).focus();
  }

  closer.addEventListener("click", () => set(false));
  opener.addEventListener("click", () => set(true));
  /** Close the drawer that is seen: the sidebar, or the panel under it. */
  const closeSeen = () => (drawer ? set(false) : onAsideClose());
  shade.addEventListener("click", closeSeen);
  frame.addEventListener("focusin", (ev) => {
    const surface = surfaceOf(/** @type {Element} */ (ev.target));
    if (surface && ev.target !== surface) last.set(surface, /** @type {HTMLElement} */ (ev.target));
  });
  frame.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape" || ev.defaultPrevented || form === "wide" || !(drawer || beside)) return;
    ev.preventDefault();
    closeSeen();
  });
  doc.addEventListener("keydown", (ev) => {
    if (ev.key !== "F6" || ev.defaultPrevented || ev.ctrlKey || ev.altKey || ev.metaKey) return;
    // A dialog over the window keeps the focus.
    if (doc.querySelector("dialog[open]")) return;
    const surfaces = [.../** @type {HTMLElement[]} */ ([...frame.children])].filter(
      (el) => el.dataset.surface !== undefined && !el.hidden && !el.inert,
    );
    const next = nextSurface(surfaces, surfaceOf(doc.activeElement), ev.shiftKey);
    if (!next) return;
    ev.preventDefault();
    enter(next);
  });

  draw();
  return {
    isOpen,
    set,
    setAside,
    measure,
    toggle: () => set(!isOpen()),
    /** Another view is shown: a drawer that lies over it goes. The sidebar of the wide form stays. */
    closeDrawer: () => {
      if (form !== "wide") set(false);
    },
  };
}
