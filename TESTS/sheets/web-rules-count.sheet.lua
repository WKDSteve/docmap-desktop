-- The rules figure of the sidebar, in the window's own page with the stub of tools/preview (a seeded ruleset whose
-- trust lives in the page). A project whose rules are not trusted shows no figure until the Rules tab is opened; one
-- whose rules were trusted when last read shows it by itself after it is selected (the read-ahead of main.js).
-- The stub forgets the trust on a reload, the page's storage does not: that is what makes the second half possible.
-- The real window and a real engine are not covered here.
-- (A sheet is loaded without the `table` library.)
local COUNT = "document.getElementById('proj-rules')"

-- Select the first project of the stub, as a person does in the picker. The stub starts with a dialog open.
local SELECT = "(() => { const d = document.getElementById('wsbox'); if (d.open) d.close();"
	.. " const s = document.getElementById('projects'); s.value = 'p1';"
	.. " s.dispatchEvent(new Event('change')); return true; })()"

local LOADED = "document.querySelector('#projects option[value=p1]') !== null"

-- Longer than the settle time of the read-ahead: a figure that would come by itself has come by now.
local PAUSE = "(window.__pause ||= Date.now()) && Date.now() - window.__pause > 2500"

return {
	id = "docmap-desktop.web-rules-count",
	title = "docmap-desktop page: the sidebar's rules figure comes by itself only for a trusted ruleset",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "browser",
	app = "preview",
	sizes = { { cols = 1400, rows = 900 } },
	steps = {
		{ open = "${link}" },
		{ wait = LOADED, timeout = 15000, note = "the page is up, the projects of the stub are listed" },
		{ expect = SELECT, note = "select a project with rules that are not trusted" },
		{ wait = "!document.getElementById('projbar').hidden", timeout = 5000 },
		{ wait = PAUSE, timeout = 8000, note = "well past the settle time of the read-ahead" },
		{
			expect = COUNT .. ".hidden && document.getElementById('tab-rules').getAttribute('aria-selected') === 'false'",
			note = "untrusted: no figure without the Rules tab",
		},
		{ click = ".viewtabs [data-pane='rules']" },
		{
			wait = "!" .. COUNT .. ".hidden && /\\d/.test(" .. COUNT .. ".textContent)",
			timeout = 5000,
			note = "opening the Rules tab reads the rules, the figure is there",
		},
		-- trust the ruleset the way a person does
		{ click = ".rules-trust-row button" },
		{ wait = "document.querySelector('#trust-predicates li') !== null", timeout = 5000 },
		{ click = "#trust-seen" },
		{ click = "#trust-go" },
		{ wait = "document.querySelector('.rules-trust-row.trusted') !== null", timeout = 5000, note = "trusted now" },
		{ click = ".viewtabs [data-pane='map']", note = "leave the Rules tab before the reload" },
		{ open = "${link}", note = "start again: the page remembers that these rules were trusted" },
		{ wait = LOADED, timeout = 15000 },
		{ expect = SELECT },
		{
			wait = "!" .. COUNT .. ".hidden && /\\d/.test(" .. COUNT .. ".textContent)",
			timeout = 8000,
			note = "trusted: the figure comes by itself",
		},
		{
			expect = "document.getElementById('tab-rules').getAttribute('aria-selected') === 'false'",
			note = "and the Rules tab was never opened",
		},
	},
	manual = { "the same with a real ruleset and engine in the window" },
}
