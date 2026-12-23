-- The part of the installed-app walk-through that does not need the installed app: the page of the window
-- (src/index.html via scripts/e2e/serve-src.mjs) opens Settings, and the theme switch changes the page at once and
-- is remembered. Installing, About with the engine commit, Generate map and the matrix need the real app.
return {
	id = "docmap-desktop.web-settings-page",
	title = "docmap-desktop page: Settings opens, the theme switch takes effect and is remembered",
	task = "docmap-desktop/live-test-installed-app",
	engine = "browser",
	app = "page",
	sizes = { { cols = 1400, rows = 900 } },
	steps = {
		{ open = "${link}" },
		{ wait = "document.querySelector('#placeholder h2')?.textContent", timeout = 15000, note = "the page is up" },
		{
			expect = "(() => { window.__bg0 = getComputedStyle(document.body).backgroundColor;"
				.. " document.getElementById('prefsbox').showModal(); return document.getElementById('prefsbox').open; })()",
			note = "Settings opens",
		},
		{
			expect = "(() => { const s = document.getElementById('theme'); s.value = 'dark';"
				.. " s.dispatchEvent(new Event('change', { bubbles: true }));"
				.. " return document.documentElement.getAttribute('data-theme') === 'dark'; })()",
			note = "choosing Dark sets the theme at once",
		},
		{
			expect = "(() => { const s = document.getElementById('theme'); s.value = 'light';"
				.. " s.dispatchEvent(new Event('change', { bubbles: true }));"
				.. " const light = getComputedStyle(document.body).backgroundColor;"
				.. " s.value = 'dark'; s.dispatchEvent(new Event('change', { bubbles: true }));"
				.. " return getComputedStyle(document.body).backgroundColor !== light; })()",
			note = "Dark and Light paint the page differently",
		},
		{
			expect = "localStorage.getItem('docmap.theme') === 'dark'",
			note = "the choice is remembered on this machine",
		},
		{ open = "${link}" },
		{
			wait = "document.documentElement.getAttribute('data-theme') === 'dark'",
			timeout = 8000,
			note = "after a reload the page is still dark",
		},
	},
	judge = { "both themes read well in Settings" },
	manual = {
		"install the rolling build and read the build and engine commit in Help -> About (needs the installer)",
		"a project's map loads and Generate map reports in the status line (needs the engine sidecar)",
		"the matrix, the workspace overview and Add from a parent folder on real projects",
	},
}
