# Viewing

The window: what it shows before you pick anything, what it shows after, and
the two panes that read the disk rather than the map.

## The workspace overview

The **Workspace** tab lists every project in the workspace at once, ranked by
what wants doing. It is where the app opens. Looked at over a selected project
it keeps the selection, and **Map** goes back to it; the picker's first row —
**All projects** — drops the selection.

Each row says one sentence about that project's map: *no map yet*, *made by
an older engine*, *changed since it was made*, *up to date*, or *nothing
found, though not everything was checked* — the version of "up to
date" when the freshness walk hit its file limit.

**Why that order, and not newest-changes-first.** Because the obvious order
was measured and it lost. Over 54 repositories, 30 with a generated map, 28
were "changed since made" and 27 "made by an older engine" — both fire on
nearly everything, so neither is useful as a count. What separates them is
what they point at: for 17 of those 28 the newest file was a `.gitignore`
touched in one sweep, and excluding generated files changed the number by
exactly zero. A map written by an older engine is missing something concrete,
and regenerating it gets that back. So it leads.

- **Module:** `src/lib/overview.js`, `src-tauri/src/freshness.rs`
- **Usercmds:** the **Workspace** tab, the **All projects** row
- **Config:** Settings → Behaviour → Start with the workspace overview
- **Docs:** [USAGE.md](../USAGE.md#all-projects--the-first-screen)

## The map view

The generated page, embedded. It is the engine's artifact unchanged — this
app is a window in front of it, not a second renderer.

- **Module:** `src/main.js`, `src-tauri/src/server.rs`

## A local server per map

A small HTTP server so the embedded page's own `/api/*` calls resolve. The
page is the same document a browser would open; giving it a real origin is
what lets the parts of it that expect one keep working. That includes the
History tab (`commits`, `commit/<sha>`) and the Hierarchy tab's **Compare
maps** (`shape/<sha>` against the map on disk, `shape/<sha>/<sha>` between
two commits); every sha is checked before it reaches the engine. A click on a snippet line asks
`blame/<line>?select=<path>` (the commit that last touched the line): the line must be a whole number
below ten million, the path is decoded and held to plain text, and the engine then accepts only a source
file of the map.

- **Module:** `src-tauri/src/server.rs`

## The tabs and the project bar

The row above the content: the **Workspace** tab, which is always there, and
for a selected project **Map / Files / Statistics / Rules**, the search box and
**Generate map**. It is the app's own because the page's header belongs to the
generated document, which this window cannot touch.

One view is shown at a time. Another project chosen while **Files** is open
keeps **Files**; its map, or the message why there is none, waits under **Map**.

- **Module:** `src/main.js`, `src/index.html`
- **Usercmds:** View → Files on disk, View → Statistics
- **Docs:** [USAGE.md](../USAGE.md#the-project-bar-search-and-statistics)

## Search — text, file names, and what the map shows

One box with a *scope*: a folder of the project (a `grep` for text, or a `find`
for file names) or the **View**, which searches what the map shows by reading
`module_map.json` — the page itself is a separate document this window cannot
read into. Plain substring, no regular expressions; bounded by results, files
and time, and it says which stopped it. The folder cannot leave the project.
A text or file hit opens in the editor at its line; a map hit sends the map
there.

- **Module:** `src-tauri/src/search.rs`, `src/lib/finder.js`, `src/main.js`
- **Usercmds:** `Ctrl+K`
- **Docs:** [USAGE.md](../USAGE.md#the-project-bar-search-and-statistics)

## Project statistics

Files and lines per language, split into code, comments, documentation, data
and blank — counted from the disk when asked, not from the map. A comment-only
line is a comment; code with a trailing comment is code. Generated and vendored
folders are skipped, binaries and very large files counted but not read.

- **Module:** `src-tauri/src/stats.rs`, `src/lib/stats.js`
- **Usercmds:** View → Statistics
- **Docs:** [USAGE.md](../USAGE.md#the-project-bar-search-and-statistics)

## The Rules tab

Every rule of the project's rulesets (`.rules.json`, else the vault), grouped by
file and section or by family, with the automated rules (those with a check) and
the manual ones kept apart everywhere: a shape and a word on every row, filter
chips with counts, counts in every group header, two counts in the selection
bar. **Start** runs the automated rules of the selection in the engine on this
machine and sends nothing; the manual ones are left for an agent run and say why
when one of them could not be sent. A mechanical result and an agent's proposal
have a column each and never share one.

- **Module:** `src-tauri/src/rules/`, `src/lib/rules.js`
- **Usercmds:** the **Rules** tab of the project bar
- **Docs:** [USAGE.md](../USAGE.md#rules)

## An agent run over manual rules

A model reads the files in scope of the selected manual rules and proposes an answer for each; a proposal is never
a verdict. The run dialog says what would be sent and where before anything is, and its Start button names the
destination. The run view lists a run's rules with their state, the proposal and the outcome of the evidence check
one under the other, and a model's "compliant" as "no violation found". It stands to the right of the list of rules, and over
it in a narrow window. Runs outlive the view: pause, resume, cancel.

A person decides about each proposal on its own: **Accept** (the verdict goes into `.rules-verdicts.json`),
**Waive…** (a waiver into `.rules-waivers.json`) or **Reject** (nothing is written; the run remembers). The engine
writes both files through `rules.nvim`'s own writers; an outdated proposal (its rule or files changed) is marked and
cannot be accepted. The Rules tab shows the verdict or the waiver in the Agent column, as the engine reads them
(`rules/judged`), and the sidebar counts only the manual rules without one.

A chat in the run view talks with the run's model about one rule or the whole run. Nothing is sent until **Send**;
the lines above the input say where the text goes and what goes with it, with an estimated token count, and a
trimmed conversation says so. It cannot open files (**Add file to context…** attaches one, through the engine's deny
list) and cannot decide: **Make this a proposal** turns an answer into a normal proposal through the evidence check.

- **Module:** `src-tauri/src/agent/` (`decide.rs`, `chat.rs`), `src/lib/rules-chat.js`, `src-tauri/src/rules/judged.rs`, `src/lib/rules-run.js`
- **Usercmds:** **Agent run for N manual rules…** in the Rules tab; **Chat about <rule>…** and **Chat about this run…** in the run view
- **Docs:** [USAGE.md](../USAGE.md#an-agent-run-over-manual-rules)

## Checklist items as the selection of a run

The items of the project's checklist whose cited file moved since a person verified them, listed on request in the
Rules tab and handed to the same agent run: one file per item, the same deny list, dialog, check of the evidence and
decision. An accepted answer is kept beside the item with the model and the day; it is never `@verified`, the item
stays stale and the checklist file is not written.

- **Module:** `src/lib/checklist-items.js`, `src-tauri/src/rules/` (`checklist/items` of the engine), `src-tauri/src/agent/`
- **Usercmds:** **Find stale items** and **Agent run for N checklist items…** in the Rules tab
- **Docs:** [USAGE.md](../USAGE.md#checklist-items-as-the-selection-of-a-run)

## Trusting a ruleset

A ruleset can bring Lua code (`lua_predicate` checks). That code runs only for a
ruleset this machine trusts, by its real folder and the SHA-256 of its content;
a file that changes makes it untrusted again. Until then such a rule reports
`predicate not trusted` instead of running. The engine process of a run has a
time limit and, on Windows and Linux, a memory limit.

- **Module:** `src-tauri/src/rules/trust.rs`, `src-tauri/src/proc.rs`
- **Usercmds:** **Trust…** in the Rules tab
- **Docs:** [USAGE.md](../USAGE.md#trusting-a-ruleset)

## Files on disk

A pane in the app rather than a tab in the map, and that fork was decided by
what the data is: a file tree baked into the artifact would be a snapshot,
wrong the moment somebody adds a file, inside a document whose whole claim is
that it is byte-deterministic. Read live it is always right — and the program
that can read it live is the same one that can open a file for you.

It reads **one directory per call**. A monorepo is tens of thousands of files
and a reader opens a dozen folders; walking everything to draw one level is
work nobody asked for and a window that stalls.

- **Module:** `src-tauri/src/filetree.rs`
- **Usercmds:** View → Files on disk (`Ctrl+Shift+F`)
- **Docs:** [USAGE.md](../USAGE.md#files-on-disk)

## Skipped directories are listed, not hidden

`node_modules` is genuinely on the disk, and a tree that omits it is lying
about the disk to make the map look consistent. So four notes appear, and
they answer two opposite surprises:

| Note | Means |
| --- | --- |
| *its own repository — not scanned* | A nested checkout; the scan stops here |
| *not scanned* | Skipped by name in every repository — `node_modules`, `target`, `dist` and a dozen more |
| *ignored by git — but still mapped* | Your `.gitignore` covers it, and the map walked it anyway |
| *not in git* | On disk, never committed — and therefore in the map like anything else |

The first two explain a folder that is on screen and **not** in the map; the
last two explain the reverse. *ignored by git* is the one nothing else in the
window could tell you: the scan does not read `.gitignore`, because a
repository can reasonably ignore a directory the map should still describe.

The two git notes are read from the repository's index and ignore rules (no
`git` is started), once per directory listed, not once per file. **A project
that is not a git repository shows neither** —
absence of git is not evidence about a file, and calling every file in a
non-repository "not in git" would be confidently wrong about all of them.

- **Module:** `src-tauri/src/filetree.rs`
- **Docs:** [USAGE.md](../USAGE.md#files-on-disk)

## Open a file where an entity lives

The map's own right-click menu carries **Open in editor** beside *Open
source*, with the path and — on a function — its line. Offered only when the
map is embedded here, because a browser cannot start an editor and a menu
item that does nothing is worse than an absent one.

**The path is resolved and bounds-checked before anything opens.** It arrives
repo-relative, and the message comes from a document this app embeds but did
not author — a map from an older engine, or one somebody else produced.
`../../` in a path is the difference between opening a file and opening any
file, so a resolved path that does not start with the project root is
refused.

- **Module:** `src/main.js`
- **Config:** Settings → Editor — a command template with `{file}` and `{line}`, split into arguments *before* substitution so a path with a space stays one argument. Empty is a real answer: it hands the file to the desktop.
- **Docs:** [USAGE.md](../USAGE.md#opening-a-file-where-an-entity-lives)

## Notes over panels that cannot have data

Three panels of the generated page can be empty for a reason that is not the
project's. A note explains which, instead of leaving a blank pane to be read
as a verdict — two of them permanently, because this app's engine cannot ever
produce that data no matter how it is configured.

- **Module:** `src/main.js`
- **Docs:** [USAGE.md](../USAGE.md#the-note-that-appears-over-some-panels)

## Telemetry and Loaded panels

The live half, whenever a Neovim session collected it: call-count telemetry
read out of `runtime-analysis.nvim`'s store, with its snapshots switchable.
Static map always; live panels when the data exists.

- **Module:** `src-tauri/src/telemetry.rs`
- **Config:** Settings → Telemetry
