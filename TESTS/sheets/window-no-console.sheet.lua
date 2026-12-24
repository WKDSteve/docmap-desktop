-- No console and no shell next to the real window (WebView2) while it starts, looks for its engine and opens the engine
-- panel: `procs = "clean"` asks app-proc-watch about every process below the driver.
--   testing sheets step window-no-console --headed
-- A sheet of its own: without app-proc-watch ($TESTING_PROC_WATCH) and PowerShell 7 the whole sheet is a skip, and
-- engine-panel should not be one for that. Needs node, tauri-driver and msedgedriver; not part of the CI (a desktop).
-- NOT YET RUN: written while the desktop was in use. The first run has to show it green, and red without
-- `excludeSwitches` in testing.nvim's webview_runner.mjs (WebView2 then opens a console of its own).
return {
	id = "docmap-desktop.window-no-console",
	title = "docmap-desktop: no console window and no shell while the window starts",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "webview",
	app = "window",
	sizes = { { cols = 1400, rows = 900 } },
	steps = {
		{
			wait = "document.querySelector('#engine-summary').textContent.trim() !== ''",
			timeout = 30000,
			note = "the window is up and the engine was looked for",
		},
		{ procs = "clean", note = "no console and no shell came with the start" },
		{ click = "#engine summary", note = "the engine panel" },
		{ wait = "document.querySelector('#engine-state').children.length > 0", note = "its facts are there" },
		{ procs = "clean", note = "nor with the panel" },
	},
}
