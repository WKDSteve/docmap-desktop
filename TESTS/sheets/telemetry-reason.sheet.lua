-- The engine says why it has no telemetry, and the window says it over the panel: with an engine whose
-- runtime-analysis.nvim throws while loading (the app `window-telemetry-reason`,
-- scripts/e2e/telemetry-reason-config.mjs),
-- Analysis -> Telemetry in the map gets the note "cannot read telemetry ... does not load" with the engine's one-line
-- error, instead of the general note that leaves the page's "no data" standing. Run with
--   testing sheets step telemetry-reason --headed
-- Needs tauri-driver, msedgedriver and a real engine in src-tauri/binaries (for the fixture's map); not part of the CI.
-- (A sheet is loaded without the `table` library and without `ipairs`.)

return {
	id = "docmap-desktop.telemetry-reason",
	title = "docmap-desktop: the note over Analysis -> Telemetry names why the engine cannot read telemetry",
	task = "docmap-desktop/engine-antwort-lesen-reason-code-und-capability-telemetry",
	engine = "webview",
	app = "window-telemetry-reason",
	sizes = { { cols = 1280, rows = 800 } },
	steps = {
		{
			wait = "!document.getElementById('map').hidden"
				.. " && /^http:\\/\\/127\\.0\\.0\\.1:\\d+\\//.test(document.getElementById('map').src)",
			timeout = 90000,
			note = "the map is in the frame, served by the app",
		},
		{ frame = "#map", note = "into the page" },
		{ wait = "!!document.querySelector(\"button[data-tab='analysis']\")", timeout = 30000 },
		{ click = "button[data-tab='analysis']", note = "the Analysis tab" },
		{ wait = "!!document.querySelector(\"button[data-atool='telemetry']\")", timeout = 15000 },
		-- Clicked from script: the explanation popover of the tab (`#explainpop`) can lie over the button.
		{
			expect = "(document.querySelector(\"button[data-atool='telemetry']\").click(), true)",
			note = "its Telemetry tool, which asks /api/telemetry",
		},
		{ wait = "/atool=telemetry/.test(location.hash)", timeout = 15000 },
		{ frame = false },
		{
			wait = "!document.getElementById('context-note').hidden"
				.. " && /does not load|lädt aber nicht/.test(document.getElementById('context-note').textContent)",
			timeout = 30000,
			note = "the note says the engine has runtime-analysis.nvim but it does not load",
		},
		{
			expect = "document.getElementById('context-note').textContent.includes('boom from the sheet')",
			note = "with the engine's one-line error",
		},
		{
			expect = "!document.getElementById('context-note').textContent.includes('Settings')"
				.. " && !document.getElementById('context-note').textContent.includes('Einstellungen')",
			note = "not the general note",
		},
		{ shot = "telemetry-reason" },
	},
}
