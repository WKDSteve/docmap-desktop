-- A run of the project beside the rules, and the project's settings, in the window's own page with the stub of
-- tools/preview (one finished run). The settings are asked for the way the native menu does it: the stub emits the
-- menu event `menu.project.scope`. The native menu itself (View and Project) is not covered here.
local PANEL = "document.getElementById('rules-run')"

local SELECT = "(() => { const d = document.getElementById('wsbox'); if (d.open) d.close();"
	.. " const s = document.getElementById('projects'); s.value = 'p1';"
	.. " s.dispatchEvent(new Event('change')); return true; })()"

return {
	id = "docmap-desktop.web-run-and-settings",
	title = "docmap-desktop page: a run opens beside the rules and closes, Project settings saves and closes",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "browser",
	app = "preview",
	sizes = { { cols = 1400, rows = 900 } },
	steps = {
		{ open = "${link}" },
		{ wait = "document.querySelector('#projects option[value=p1]') !== null", timeout = 15000 },
		{ expect = SELECT },
		{ wait = "!document.getElementById('projbar').hidden", timeout = 5000 },
		{ click = ".viewtabs [data-pane='rules']" },
		{ wait = "document.querySelector('.rules-runs-row button') !== null", timeout = 5000, note = "the run is listed" },
		{ expect = PANEL .. ".hidden", note = "no run open yet" },

		{ click = ".rules-runs-row button" },
		{ wait = "!" .. PANEL .. ".hidden && document.getElementById('rules-run-title').textContent !== ''", timeout = 5000 },
		{
			expect = PANEL .. ".getBoundingClientRect().left >= document.getElementById('rules-list').getBoundingClientRect().right",
			note = "the run stands to the right of the rules, not over them",
		},
		{ shot = "run-beside-rules" },
		{ click = "#rules-run-back", note = "the x of the run" },
		{ wait = PANEL .. ".hidden", timeout = 5000, note = "the run is closed" },

		{ expect = "(window.__stubEmit('menu', 'menu.project.scope'), true)", note = "Project -> Project settings..." },
		{ wait = "document.getElementById('prefsbox').open", timeout = 5000 },
		{
			expect = "document.getElementById('tab-prefs-project').getAttribute('aria-selected') === 'true'"
				.. " && document.getElementById('prefs-project').classList.contains('on')",
			note = "the group This project is the one shown",
		},
		{ shot = "project-settings" },
		{ click = "#scope-save" },
		{
			wait = "!document.getElementById('prefsbox').open && document.getElementById('scope-problem').hidden",
			timeout = 5000,
			note = "Save stores and closes",
		},
	},
	judge = { "the run beside the rules and the project's settings read well" },
	manual = { "the native menu View and Project in the real window" },
}
