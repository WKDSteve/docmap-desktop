-- Section A1 of docmap-desktop/live-test-installed-app in the real window (WebView2), as far as no installer, no file
-- dialog and no GitHub account are needed: the release build of this checkout, the project of
-- scripts/e2e/map-history-fixture.mjs (app `window-maps`), everything the app writes in a folder of the run.
--   testing sheets step a1-window --headed
-- The native menu is not in the page: its items reach the page as the event `menu` (src-tauri/src/menu.rs), and the
-- sheet sends that same event, so a step runs what the menu item runs (MENU_ACTIONS in src/main.js).
-- Checked here:
-- * Help -> About names the app, the engine and the engine's build commit
-- * with a project and none selected, the workspace overview lists it; "View as matrix…" opens the grid (one project
--   has no dependency between projects: the dialog says so)
-- * Project -> Generate map runs the engine and the status line reports it
-- * Options -> Settings... opens; the theme switch takes effect in the window at once
-- Stays by hand: the installer, "Add from a parent folder" (a native folder dialog), a matrix cell's count over real
-- projects, and the looks (pictures). Needs tauri-driver and msedgedriver; not part of the CI (a desktop).
-- (A sheet is loaded without globals: lines are joined by hand.)
local function menu(id)
	return "(window.__TAURI__.event.emit('menu', '" .. id .. "'), true)"
end

local ADD = "(window.__a1Seed ||= (async () => {"
	.. "  const invoke = window.__TAURI__.core.invoke;"
	.. "  const info = await invoke('engine_info');"
	.. "  const at = String(info.path || '').replace(/\\\\/g, '/');"
	.. "  const cut = at.indexOf('/src-tauri/');"
	.. "  if (cut < 0) throw new Error('the engine is not the one of this checkout: ' + at);"
	.. "  const root = at.slice(0, cut) + '/src-tauri/target/sheet-fixtures/map-history/project';"
	.. "  await invoke('add_project', { root });"
	.. "  location.reload();"
	.. "  return true;"
	.. "})())"

local STATUS = "document.getElementById('status').textContent"

return {
	id = "docmap-desktop.a1-window",
	title = "docmap-desktop: About, the workspace overview, the matrix, Generate map and Settings in the real window",
	task = "docmap-desktop/live-test-installed-app",
	engine = "webview",
	app = "window-maps",
	sizes = { { cols = 1280, rows = 800 } },
	steps = {
		{
			wait = "document.querySelector('#engine-summary').textContent.trim() !== ''",
			timeout = 30000,
			note = "the window is up and the engine was looked for",
		},

		-- Help -> About
		{ expect = menu("menu.help.about"), note = "Help -> About" },
		{
			wait = "document.getElementById('aboutbox').open"
				.. " && /^docmap-desktop \\d+\\.\\d+/m.test(document.getElementById('about-facts').textContent)",
			timeout = 10000,
			note = "the dialog names the app and its version",
		},
		{
			expect = "/^engine: \\S/m.test(document.getElementById('about-facts').textContent)"
				.. " && /^build: [0-9a-f]{7,40}/m.test(document.getElementById('about-facts').textContent)",
			note = "the engine and the commit it was built from",
		},
		{ shot = "about" },
		{ expect = "(document.getElementById('aboutbox').close(), true)" },

		-- the workspace overview
		{ wait = ADD, timeout = 30000, note = "the fixture project is added, the page reloads" },
		{
			wait = "!document.getElementById('overview').hidden"
				.. " && document.querySelectorAll('#ov-list > li').length > 0",
			timeout = 30000,
			note = "nothing selected: the overview lists the project",
		},
		{
			expect = "document.getElementById('ov-headline').textContent.trim() !== ''",
			note = "and says in its headline what needs doing",
		},
		{ shot = "overview" },
		{ expect = "(document.getElementById('ov-deps-matrix').click(), true)", note = "View as matrix…" },
		{
			wait = "document.getElementById('matrixbox').open"
				.. " && (!document.getElementById('matrix-empty').hidden"
				.. " || document.querySelectorAll('#matrix-table td').length > 0)",
			timeout = 10000,
			note = "the dialog opens: a grid, or the note that no project depends on another",
		},
		{ shot = "matrix" },
		{ expect = "(document.getElementById('matrixbox').close(), true)" },

		-- Project -> Generate map
		{
			expect = "(() => { const s = document.querySelector('#projects');"
				.. " s.value = [...s.options].find((o) => o.textContent.startsWith('project')).value;"
				.. " s.dispatchEvent(new Event('change')); return true; })()",
			note = "select the project",
		},
		{
			wait = "document.getElementById('overview').hidden",
			timeout = 15000,
			note = "a selected project replaces the overview",
		},
		{ expect = menu("menu.project.generate"), note = "Project -> Generate map" },
		{
			wait = "/Generating project/.test(" .. STATUS .. ")",
			timeout = 10000,
			note = "the status line says it runs",
		},
		{
			wait = "!/Generating/.test(" .. STATUS .. ") && " .. STATUS .. ".trim() !== ''",
			timeout = 120000,
			note = "and then what came of it",
		},
		{ expect = "!/^Failed/.test(" .. STATUS .. ")", note = "not a failure" },
		{ shot = "generated" },

		-- Options -> Settings...
		{ expect = menu("menu.file.settings"), note = "Options -> Settings..." },
		{ wait = "document.getElementById('prefsbox').open", timeout = 10000, note = "the dialog opens" },
		{ shot = "settings" },
		{
			expect = "(s => (s.value = 'dark', s.dispatchEvent(new Event('change')), true))(document.getElementById('theme'))",
			note = "the theme switch to dark",
		},
		{
			wait = "document.documentElement.getAttribute('data-theme') === 'dark'",
			timeout = 5000,
			note = "the window is dark at once",
		},
		{ shot = "settings-dark" },
		{
			expect = "(s => (s.value = 'light', s.dispatchEvent(new Event('change')), true))(document.getElementById('theme'))",
		},
		{
			wait = "document.documentElement.getAttribute('data-theme') === 'light'",
			timeout = 5000,
			note = "and light",
		},
		{
			expect = "(s => (s.value = 'system', s.dispatchEvent(new Event('change')), true))(document.getElementById('theme'))",
			note = "back to the system's",
		},
		{
			wait = "!document.documentElement.hasAttribute('data-theme')",
			timeout = 5000,
			note = "system: no theme of its own",
		},
		{ expect = "(document.getElementById('prefsbox').close(), true)" },
	},
	judge = {
		"About reads as facts someone can paste into a bug report",
		"The overview, the matrix dialog and the settings read well, light and dark (pictures)",
	},
}
