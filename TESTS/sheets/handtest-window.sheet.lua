-- What is left to a person of the web platform rules and of Trusted Types in the real window: an input method, the
-- translator of the browser, a setting of Windows, and the looks. The rest is measured: web-rules-page and web-touch on
-- the page, web-rules and trusted-types in the window (both need a desktop, run them first), the click on the backdrop
-- and reduced motion in scripts/e2e/web-rules.mjs (CI job `web`).
--   testing sheets step handtest-window
return {
	id = "docmap-desktop.handtest-window",
	title = "docmap-desktop: input method, translator, reduced motion and the looks in the real window",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "manual",
	steps = {
		{
			ask = "testing sheets run --sheet web-rules, then --sheet trusted-types, at a desk nobody needs meanwhile:"
				.. " both green?",
		},
		{
			ask = "Open a project and generate its map: tabs and search work, the frame's address begins with"
				.. ' http://127.0.0.1, and no console names "requires TrustedHTML"?',
		},
		{
			ask = "Switch between German and English: the sentences with bold words or code (telemetry, scope dialog)"
				.. " look as before, sizes in German read 3,0 MB?",
		},
		{
			ask = "File tree, workspaces, project menu, overview, folder scan and GitHub list fill and empty without"
				.. " leaving anything behind?",
		},
		{
			ask = "With a Japanese or Chinese input method, in the docs search, the finder and the clone address: Enter"
				.. " during the conversion sends nothing, the next Enter does?",
		},
		{ ask = "While feedback is being sent, its button is locked and says so?" },
		{ ask = "Windows with animations switched off: nothing in the window moves any more?" },
		{ ask = "Edge translates the web version: code and the name docmap stay as they are?" },
		{
			ask = "With the installed app: start it, minimize it and start it again (Start menu, a tile of hub-desktop)."
				.. " The same window comes to the front and there is no second one?",
		},
		{
			ask = "The window shows the Rules tab of another project. In a terminal: docmap-desktop --open-at <project>"
				.. " <file>:<line>. The open window comes to the front with the map at that place?",
		},
		{
			ask = "Fields and error messages in the dialogs read comfortably, the focus ring on the marked field is"
				.. " visible, the font looks as before?",
		},
	},
}
