-- The walk through the installed app before a release: the setup of the rolling release `latest`, real projects, the
-- traffic numbers of a real GitHub account. A Claude session may not install (it sees a redirected AppData and HKCU).
-- What is measured elsewhere is not asked again: installing on a fresh machine, start menu, autostart and uninstalling
-- (CI job `published`), About, the overview, the matrix of one project, Generate map and Settings in a release build of
-- the checkout (a1-window), the engine panel (engine-panel).
--   testing sheets step handtest-installed-app
return {
	id = "docmap-desktop.handtest-installed-app",
	title = "docmap-desktop: the installed rolling build with real projects and real traffic numbers",
	task = "docmap-desktop/live-test-installed-app",
	engine = "manual",
	steps = {
		{
			ask = "The setup of the release latest is installed, and Help -> About names its build and the engine"
				.. " commit that engine.lock has?",
		},
		{
			ask = "The first page of the setup has a ticked box for the command on the PATH, readable and not over the"
				.. " text; unticked, the command is not found by its name in a new terminal (on a PATH without the entry)?",
		},
		{
			ask = "A project's map loads, Generate map reports in the status line, and the theme switch in"
				.. " File -> Settings... takes effect?",
		},
		{
			ask = "Add from a parent folder (the folder of your repositories): the checklist appears, the import runs,"
				.. " projects already there are reported, not added twice?",
		},
		{ ask = "View as matrix...: a cell is the count of call sites, its tooltip names the modules?" },
		{
			ask = "All projects: the rows, the panel of dependencies and Generate the out-of-date ones work with your"
				.. " projects?",
		},
		{ ask = "The map's view of module calls: the pointer on a weighted edge shows its card, and it goes again?" },
		{
			ask = "After :GithubStats fetch: the Traffic line of a project with a GitHub remote has real numbers, the"
				.. " overview its 30 days and sorts by them, a project without a remote shows nothing?",
		},
		{
			ask = "A click on the Traffic line: a sparkline per series, referrers, top ten pages, and nothing cut off"
				.. " at the smallest width of the window?",
		},
		{
			ask = "A top page that is a file of the project opens in the editor at the right place, one that is not"
				.. " stays text?",
		},
		{
			ask = "Look again reads the numbers of a new fetch, and the opt-out of one project removes line and dialog"
				.. " at once?",
		},
		{
			ask = 'Settings, Ask Neovim: finds the folder; with vim.fn.input("x") in init.lua it gives up after about'
				.. " 30 s and says so; with the line taken out it works again?",
		},
		{
			ask = "A relative digest_dir in root.json is ignored (<folder>/digest is used), and of two repositories"
				.. " with the same file stem the other one's numbers never appear (not tracked)?",
		},
		{ ask = ":DocBrowse traffic in Neovim shows the same figures as the app after one fetch?" },
		{
			ask = ":Rules stats on the Lua ruleset loads every rule without an error, and a project folder with a % in"
				.. " its path is refused in words (no such folder: say so in the note)?",
		},
	},
}
