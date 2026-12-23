-- The window's own page (src/index.html, served by scripts/e2e/serve-src.mjs under the app's CSP) on a touch screen:
-- Chromium with `touch = true` answers `(pointer: coarse)`. What a person would otherwise look at on the phone is
-- measured here: the size of every field's text (16 px: iOS Safari zooms into a smaller one), `translate="no"` on code
-- and names, and the smallest visible control. Only the feel of a thumb and iOS itself stay with a person.
return {
  id = "docmap-desktop.web-touch",
  title = "docmap-desktop page on a touch screen: fields 16 px, code not translated, controls big enough",
  task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
  engine = "browser",
  app = "page",
  touch = true,
  sizes = { { cols = 390, rows = 800 } },
  steps = {
    { open = "${link}" },
    {
      wait = "document.querySelector('#placeholder h2')?.textContent",
      timeout = 15000,
      note = "the page is up",
    },
    { expect = "matchMedia('(pointer: coarse)').matches", note = "the page runs on a touch screen" },
    {
      measure = "Math.min(...[...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]):not([type=hidden]),"
        .. " textarea, select')].map((e) => parseFloat(getComputedStyle(e).fontSize)))",
      name = "smallest field text (all dialogs)",
      unit = "px",
      min = 16,
    },
    {
      expect = "[...document.querySelectorAll('code')].every((c) => c.getAttribute('translate') === 'no')"
        .. " && document.getElementById('brand').translate === false",
      note = "code and the brand name are not translated",
    },
    {
      measure = "Math.min(...[...document.querySelectorAll('button, [role=button]')].filter((b) => b.offsetParent !== null)"
        .. ".map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); }))",
      name = "smallest visible button side",
      unit = "px",
      min = 24,
    },
  },
  judge = { "the controls read as controls and the page is usable at 390 px wide" },
  manual = { "on a real phone (iOS Safari too) the fields do not zoom and a thumb hits the controls" },
}
