-- The node the reader chooses in the map outlives a reload of the frame: the window was started at one node
-- (`--open-at project lua/app/core/init.lua:3`, the app `window-open-at`, as open-at.sheet.lua), the reader picks
-- another one in the tree, and a theme change (which reloads the frame) comes back at the chosen node, not at the one
-- the start argument named. The page reports the node in its "where the reader is" message (`id`, `fn`; docmap.nvim
-- 41addfa); the window keeps it (`reportedNode`, src/lib/open-at.js). Run with
--   testing sheets step open-at-chosen-node --headed
-- Needs tauri-driver, msedgedriver and a real engine of that docmap.nvim or later in src-tauri/binaries; not part of
-- the CI. (A sheet is loaded without the `table` library and without `ipairs`.)
local OPENED = "lua%2Fapp%2Fcore"
local CHOSEN_ID = "lua/app/core/store.lua"
local CHOSEN = "lua%2Fapp%2Fcore%2Fstore.lua"

return {
	id = "docmap-desktop.open-at-chosen-node",
	title = "docmap-desktop: the node chosen in the map, not the one --open-at named, survives a reload",
	task = "docmap-desktop/karte-gewaehlten-knoten-aus-der-seitennachricht-in",
	engine = "webview",
	app = "window-open-at",
	sizes = { { cols = 1280, rows = 800 } },
	steps = {
		{
			wait = "!document.getElementById('map').hidden"
				.. " && document.getElementById('map').src.endsWith('#tab=tree&id="
				.. OPENED
				.. "')",
			timeout = 90000,
			note = "the map is in the frame at the node the start argument named",
		},
		{ frame = "#map", note = "into the page" },
		{
			wait = "location.hash === '#tab=tree&id="
				.. OPENED
				.. "'"
				.. " && !!document.querySelector('.row[data-id=\""
				.. CHOSEN_ID
				.. "\"]')",
			timeout = 30000,
			note = "the page is at that node, and the tree has the other one",
		},
		{ click = '.row[data-id="' .. CHOSEN_ID .. '"]', note = "the reader chooses lua/app/core/store.lua" },
		{
			wait = "/[#&]id=" .. CHOSEN .. "(&|$)/.test(location.hash)",
			timeout = 15000,
			note = "the page is at the chosen node",
		},
		{ frame = false },
		{
			expect = "(s => (s.value = 'dark', s.dispatchEvent(new Event('change')), true))(document.getElementById('theme'))",
			note = "the theme is dark, which reloads the frame",
		},
		{
			wait = "/[?&]theme=dark/.test(document.getElementById('map').src)",
			timeout = 15000,
			note = "the frame is reloaded with the theme",
		},
		{
			expect = "/#tab=tree&id=" .. CHOSEN .. "(&|$)/.test(document.getElementById('map').src)",
			note = "at the chosen node, not at the one the start argument named",
		},
		{ frame = "#map" },
		{
			wait = "document.documentElement.getAttribute('data-theme') === 'dark'"
				.. " && /[#&]id="
				.. CHOSEN
				.. "(&|$)/.test(location.hash)",
			timeout = 30000,
			note = "the page is dark, at the chosen node",
		},
		{ shot = "chosen-dark" },
		{ frame = false },
		{
			expect = "(s => (s.value = 'system', s.dispatchEvent(new Event('change')), true))(document.getElementById('theme'))",
			note = "the theme back to the system's",
		},
	},
}
