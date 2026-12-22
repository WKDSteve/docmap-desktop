-- The checklist items as a selection for an agent run, in the real window (WebView2) with the bundled engine, at the
-- window's minimum size (900x600):
--   testing sheets step checklist-items --headed
-- The project is the copy the sheet of the run view's decisions uses (app "window-decide":
-- scripts/e2e/rules-run-fixture.mjs), a git repository with a checklist of three items: one stale, one stale that cites
-- a committed `.env`, one nobody verified. The sheet finds the stale ones, selects both and looks at what the engine
-- would send: the source file goes into a request, `.env` is named as not sent. **No run is started and no model is asked**: ai-desktop is
-- pointed at a port nobody listens on.
--
-- Needs a real engine with `checklist/items` in src-tauri/binaries, node, git, tauri-driver and msedgedriver; without
-- them it is a skip. Not part of the CI. The waits are long because an engine call takes seconds on Windows.
-- (A sheet is loaded without the `table` library, so the lines are joined by hand.)
local ADD = "(window.__rulesSeed ||= (async () => {"
	.. "  const invoke = window.__TAURI__.core.invoke;"
	.. "  const info = await invoke('engine_info');"
	.. "  const at = String(info.path || '').replace(/\\\\/g, '/');"
	.. "  const cut = at.indexOf('/src-tauri/');"
	.. "  if (cut < 0) throw new Error('the engine is not the one of this checkout: ' + at);"
	.. "  await invoke('agent_url', { set: 'http://127.0.0.1:9' });"
	.. "  const project = at.slice(0, cut) + '/src-tauri/target/sheet-fixtures/rules-decide/project';"
	.. "  await invoke('add_project', { root: project });"
	.. "  location.reload();"
	.. "  return true;"
	.. "})())"

return {
	id = "docmap-desktop.checklist-items",
	title = "docmap-desktop: the stale checklist items are found on request and go to the run dialog, one file each",
	task = "docmap-desktop/checklist-items-as-agent-input",
	engine = "webview",
	app = "window-decide",
	sizes = { { cols = 900, rows = 600 } },
	steps = {
		{
			wait = "document.querySelector('#engine-summary').textContent.trim() !== ''",
			timeout = 30000,
			note = "the window is up and the engine was looked for",
		},
		{ wait = ADD, timeout = 30000, note = "the copy with the finished run is added, ai-desktop points nowhere" },
		{
			wait = "[...document.querySelectorAll('#projects option')].some((o) => o.textContent.startsWith('project'))",
			timeout = 30000,
		},
		{
			expect = "(() => { const s = document.querySelector('#projects');"
				.. " s.value = [...s.options].find((o) => o.textContent.startsWith('project')).value;"
				.. " s.dispatchEvent(new Event('change')); return true; })()",
			note = "select the project",
		},
		{ wait = "!document.querySelector('#projbar').hidden", timeout = 15000 },
		{ click = ".viewtabs [data-pane='rules']" },
		{ wait = "document.querySelectorAll('.rules-row').length === 7", timeout = 240000, note = "the list is there" },
		{
			expect = "!document.querySelector('#rules-items').hidden && !document.querySelector('.checklist-row')",
			note = "the section is there and nothing was read yet",
		},
		{ click = "#rules-items-find" },
		{
			wait = "document.querySelectorAll('.checklist-row').length === 2",
			timeout = 240000,
			note = "the two stale items; the one nobody verified is only counted",
		},
		{
			expect = "(() => { const [a, b] = document.querySelectorAll('.checklist-row input');"
				.. " return !a.checked && !b.checked && document.querySelector('#rules-items-ask').disabled; })()",
			note = "nothing is selected by itself, and there is nothing to ask",
		},
		{ shot = "items-light" },
		{ click = "#rules-items-all" },
		{
			expect = "!document.querySelector('#rules-items-ask').disabled"
				.. " && / 2 /.test(document.querySelector('#rules-items-ask').textContent)",
			note = "both are selected",
		},
		{ click = "#rules-items-ask" },
		{ wait = "document.querySelector('#runbox').open", timeout = 5000 },
		{
			expect = "/^CHECKLIST\\.md:5, CHECKLIST\\.md:8 /.test(document.querySelector('#run-title').value)",
			note = "the title names the items by their place",
		},
		{
			wait = "document.querySelector('#run-preview-state').textContent === ''"
				.. " && document.querySelectorAll('#run-batch-rows tr').length === 1",
			timeout = 240000,
			note = "the engine planned one request (nothing was sent for that)",
		},
		{
			expect = "document.querySelector('#run-batch-rows tr').title === 'lua/a.lua'"
				.. " && document.querySelector('#run-go').disabled",
			note = "it carries the one cited source file, and Start is off",
		},
		{
			expect = "document.querySelector('#run-skipped').textContent.includes('CHECKLIST.md:8')"
				.. " && !document.querySelector('#run-batch-rows').textContent.includes('CHECKLIST.md:8')",
			note = "the item that cites .env is not sent, and the dialog says so",
		},
		{ expect = "(document.documentElement.setAttribute('data-theme', 'dark'), true)" },
		{ shot = "dialog-dark" },
		{ click = "#run-cancel" },
		{ expect = "!document.querySelector('#runbox').open", note = "closed, and no run was started" },
		{ shot = "items-dark" },
	},
	judge = {
		"An item's text, its place and why it is stale are readable at 900x600",
		"The dialog says in words why the item that cites .env is not sent",
		"Light and dark both read well",
	},
}
