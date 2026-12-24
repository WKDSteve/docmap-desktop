-- `docmap-desktop report` in a real terminal with the installed app and the projects of the workspace. A person does it
-- because the installed app and a new PowerShell window are the point; a Claude session sees neither (it has a
-- redirected AppData).
--   testing sheets step handtest-report
return {
	id = "docmap-desktop.handtest-report",
	title = "docmap-desktop: the command report of the installed app in a new PowerShell window",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "manual",
	steps = {
		{
			ask = 'docmap-desktop report: the lines "<repo>: N functions above the floor" come while it runs, the'
				.. " report after them?",
		},
		{ ask = "$LASTEXITCODE is 0, or 1 and the report names the project that could not be read?" },
		{ ask = 'A private project of the workspace is named with "left out" and is not in the report?' },
		{
			ask = "Ctrl+C in the middle ends the command, and Task Manager shows no docmap.exe from the app's folder"
				.. " after it?",
		},
		{ ask = "docmap-desktop report | Select-Object -First 5 ends after five lines without a Rust panic?" },
		{
			ask = "docmap-desktop report --json > fleet.json, then Get-Content -Raw fleet.json | ConvertFrom-Json:"
				.. " one object, no error?",
		},
		{ ask = "The whole workspace took about two minutes for sixty projects (note the time if not)?" },
	},
}
