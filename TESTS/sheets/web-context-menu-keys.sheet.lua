-- The project's context menu by keyboard, in the window's own page with the stub of tools/preview: a button of the
-- detail block has the focus, Shift+F10 (or the Menu key) opens the menu, the arrows, Home, End and a first letter
-- move in it, Escape gives the focus back, Tab closes it. The key is pressed in Chrome (the browser makes the
-- `contextmenu` event of it); the WebView2 of the real window is not covered here.
local ITEMS = "[...document.querySelectorAll('#projmenu button[role=menuitem]:not(:disabled)')]"
local AT = ITEMS .. ".indexOf(document.activeElement)"
local OPEN = "!document.getElementById('projmenu').hidden"
local CLOSED = "document.getElementById('projmenu').hidden"
local OPENER = "document.activeElement.id === 'proj-rules'"

local SELECT = "(() => { const d = document.getElementById('wsbox'); if (d.open) d.close();"
	.. " const s = document.getElementById('projects'); s.value = 'p1';"
	.. " s.dispatchEvent(new Event('change')); return true; })()"

local FOCUS = "(() => { const b = document.getElementById('proj-rules'); b.focus(); return document.activeElement === b; })()"

return {
	id = "docmap-desktop.web-context-menu-keys",
	title = "docmap-desktop page: the project menu opens by Shift+F10 or the Menu key and is worked by keyboard",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "browser",
	app = "preview",
	sizes = { { cols = 1400, rows = 900 } },
	steps = {
		{ open = "${link}" },
		{ wait = "document.querySelector('#projects option[value=p1]') !== null", timeout = 15000 },
		{ expect = SELECT },
		-- a button in the detail block: the rules figure, there once the Rules tab was opened
		{ wait = "!document.getElementById('projbar').hidden", timeout = 5000 },
		{ click = ".viewtabs [data-pane='rules']" },
		{ wait = "!document.getElementById('proj-rules').hidden", timeout = 5000 },
		{ expect = FOCUS, note = "the focus is on a button of the detail block" },

		{ press = "Shift+F10" },
		{ wait = OPEN, timeout = 3000, note = "Shift+F10 opens the menu" },
		{ expect = ITEMS .. ".length > 3 && " .. AT .. " === 0", note = "the focus is on the first command" },
		{ press = "ArrowDown" },
		{ expect = AT .. " === 1" },
		{ press = "ArrowUp" },
		{ press = "ArrowUp" },
		{ expect = AT .. " === " .. ITEMS .. ".length - 1", note = "the arrows wrap" },
		{ press = "Home" },
		{ expect = AT .. " === 0" },
		{ press = "End" },
		{ expect = AT .. " === " .. ITEMS .. ".length - 1" },
		{ press = "Home" },
		{ press = "c", note = "a first letter" },
		{
			expect = "document.activeElement.textContent.trim().toLowerCase().startsWith('c') && " .. AT .. " > 0",
			note = "c goes to a command that starts with it",
		},
		{ press = "Escape" },
		{ expect = CLOSED .. " && " .. OPENER, note = "Escape closes and gives the focus back" },

		{ press = "ContextMenu" },
		{ wait = OPEN, timeout = 3000, note = "the Menu key opens it too" },
		{ press = "Tab" },
		{ expect = CLOSED, note = "Tab closes it" },
		{ expect = "!document.getElementById('projmenu').contains(document.activeElement)" },
	},
	manual = { "the Menu key and Shift+F10 in the real window (WebView2, Tauri)" },
}
