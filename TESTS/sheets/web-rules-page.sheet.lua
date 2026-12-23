-- The window's own page (src/index.html, served by scripts/e2e/serve-src.mjs under the app's CSP) on a desktop
-- screen: what the acceptance round "docmap-desktop in the real app in the browser" asked a person to try in the
-- dialogs is done here. A missing field marks the field and takes the focus, Escape closes a clean dialog at once and
-- asks before it drops typed text, figures are tabular, the bundled font loads, the fields do not spell-check.
-- Backdrop clicks, reduced motion and the busy hint stay with scripts/e2e/web-rules.mjs (job `web`).
local function dirty(dialog, field)
	-- Open the dialog, type into the field, press Escape: it must ask, and a "no" keeps the dialog open.
	return {
		{
			expect = "(() => { window.__asked = 0; window.confirm = () => { window.__asked++; return false; };"
				.. " document.getElementById('"
				.. dialog
				.. "').showModal(); return true; })()",
			note = dialog .. " is open",
		},
		{ fill = "#" .. field, value = "x", note = "somebody types into " .. field },
		{ press = "Escape" },
		{
			expect = "window.__asked === 1 && document.getElementById('" .. dialog .. "').open",
			note = dialog .. ": Escape with typed text asks once and a no keeps it open",
		},
		{
			expect = "(() => { const d = document.getElementById('"
				.. dialog
				.. "');"
				.. " document.getElementById('"
				.. field
				.. "').value = ''; d.close(); return !d.open; })()",
			note = dialog .. " is closed again",
		},
	}
end

local function clean(dialog)
	return {
		{
			expect = "(() => { window.__asked = 0; window.confirm = () => { window.__asked++; return false; };"
				.. " document.getElementById('"
				.. dialog
				.. "').showModal(); return true; })()",
			note = dialog .. " is open and clean",
		},
		{ press = "Escape" },
		{
			expect = "window.__asked === 0 && !document.getElementById('" .. dialog .. "').open",
			note = dialog .. ": Escape on a clean dialog closes it without a question",
		},
	}
end

local steps = {
	{ open = "${link}" },
	{ wait = "document.querySelector('#placeholder h2')?.textContent", timeout = 15000, note = "the page is up" },
	{
		expect = "document.fonts.check('12px \"JetBrains Mono\"')",
		note = "the bundled font is declared",
	},
	{
		wait = "[...document.fonts].some((f) => f.family.includes('JetBrains Mono') && f.status === 'loaded')",
		timeout = 8000,
		note = "the bundled font file loads (WOFF2, CSP lets it through)",
	},
	{
		expect = "getComputedStyle(document.getElementById('rules-chat-egress')).fontVariantNumeric.includes('tabular-nums')",
		note = "the egress figures are tabular",
	},
	{
		expect = "['url-input', 'ws-new', 'run-title', 'scope-source', 'editor-cmd', 'repo-filter']"
			.. ".every((id) => document.getElementById(id).spellcheck === false)",
		note = "the name, path and command fields do not spell-check",
	},
	-- A missing field marks the field and takes the focus (feedback dialog, then workspace dialog).
	{
		expect = "(() => { document.getElementById('fbbox').showModal(); document.getElementById('fb-go').click();"
			.. " const f = document.getElementById('fb-subject');"
			.. " return f.getAttribute('aria-invalid') === 'true' && document.activeElement === f"
			.. " && f.getAttribute('aria-describedby') === 'fb-problem'"
			.. " && !document.getElementById('fb-problem').hidden"
			.. " && document.getElementById('fb-problem').textContent.trim() !== ''; })()",
		note = "feedback without a subject marks the field, shows the reason and focuses it",
	},
	{
		expect = "(() => { const f = document.getElementById('fb-subject'); f.value = 'x';"
			.. " f.dispatchEvent(new Event('input', { bubbles: true }));"
			.. " return !f.hasAttribute('aria-invalid') && document.getElementById('fb-problem').hidden; })()",
		note = "typing takes the mark off again",
	},
	{
		expect = "(() => { document.getElementById('fb-subject').value = '';"
			.. " document.getElementById('fbbox').close(); return true; })()",
	},
	{
		expect = "(() => { document.getElementById('wsbox').showModal(); document.getElementById('ws-create').click();"
			.. " const f = document.getElementById('ws-new');"
			.. " return f.getAttribute('aria-invalid') === 'true' && document.activeElement === f"
			.. " && !document.getElementById('ws-problem').hidden; })()",
		note = "a workspace without a name marks the field and focuses it",
	},
	{ expect = "(() => { document.getElementById('wsbox').close(); return true; })()" },
}

local dialogs = { "fbbox", "wsbox", "runbox", "scopebox", "prefsbox" }
for i = 1, #dialogs do
	local list = clean(dialogs[i])
	for j = 1, #list do
		steps[#steps + 1] = list[j]
	end
end
local fields =
	{ fbbox = "fb-subject", wsbox = "ws-new", runbox = "run-title", scopebox = "scope-source", prefsbox = "editor-cmd" }
for i = 1, #dialogs do
	local list = dirty(dialogs[i], fields[dialogs[i]])
	for j = 1, #list do
		steps[#steps + 1] = list[j]
	end
end

return {
	id = "docmap-desktop.web-rules-page",
	title = "docmap-desktop page: field errors, Escape asks before dropping text, tabular figures, bundled font",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "browser",
	app = "page",
	sizes = { { cols = 1400, rows = 900 } },
	steps = steps,
	judge = { "the dialogs and their error messages read well and the focus ring is visible on the marked field" },
	manual = {
		"a click on the backdrop closes a clean dialog and asks on a dirty one (scripts/e2e/web-rules.mjs covers it in CI)",
		"the busy hint on the feedback button shows while the report opens (the stub answers too fast to see it)",
	},
}
