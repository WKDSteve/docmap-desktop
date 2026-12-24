-- The map in the window, as far as a person has to look: the projects of this machine instead of a fixture, and what
-- only an eye says. What the sheets of the real window measure is not asked again: the counts and marks of a
-- comparison (map-compare), the views in light and dark (map-views), the numbers, "measured, never called" and "not
-- measured" of a function (runtime-detail), --open-at at a module, an unknown project and a path with .. (open-at,
-- open-at-unknown, open-at-escape), the node after a change of theme (open-at, open-at-chosen-node).
--   testing sheets step handtest-map
return {
	id = "docmap-desktop.handtest-map",
	title = "docmap-desktop: the map of real projects in the window, runtime data and --open-at at a function",
	task = "docmap-desktop/abnahme-runde-docmap-desktop-in-der-echten-app-im-browser",
	engine = "manual",
	steps = {
		{
			ask = "A project with its map: coupling, rings, layers, types and the comparison with an older commit read"
				.. " well in light and dark, nothing is cut off and nothing jumps?",
		},
		{ ask = "In the map, the way back from Features and one Lookup, by mouse: both land where they say?" },
		{
			ask = "A project whose functions ran with runtime-analysis on: the detail of such a function shows calls"
				.. " (all, 7 days), duration, errors, callers and the fingerprints of its arguments?",
		},
		{
			ask = "Change the theme there: the map is loaded again, the same function stays chosen and its runtime"
				.. " lines read well in light and dark?",
		},
		{ ask = "A function of a project without telemetry: no error and no empty block?" },
		{
			ask = "docmap-desktop --open-at <project> <file>:<line inside a function>: the window shows the tree at"
				.. " that function, its block and its row are marked?",
		},
		{
			ask = "The same with <first>-<last>, and with a line outside every function: the second one opens the node"
				.. " of the module?",
		},
		{
			ask = "--open-at with the file C:\\x, with ~ and with a file the map does not have: each time a message in"
				.. " the status line, no crash?",
		},
		{
			ask = "The console of the map's frame (DevTools) names no violation of the Content Security Policy, and"
				.. " pictures and /api/ reads arrive?",
		},
		{
			ask = "The web version, docmap.html opened from the disk: choose a folder, the map appears, and its console"
				.. " names no violation either?",
		},
	},
}
